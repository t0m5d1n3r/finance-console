// ============================================================
// Finance Console – Server (Node.js >= 22, keine Abhaengigkeiten)
// ============================================================
import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { vaultExists, readVault, writeVault } from './vault.mjs';
import { newDataKey, readStore, writeStore } from './store.mjs';
import { FetchError, fetchAccountTx, fetchDepotTx, fetchDocumentList, fetchDocument } from './fetchers.mjs';
import { buildExport } from './report.mjs';
import { zip } from './zip.mjs';
import { DEFAULT_RULES, sanitizeRules, isIsoDate, docFileName } from './public/shared.mjs';
import { buildMonthlyReport, buildTaxPack, syncPaperless, markAllSynced, today } from './automation.mjs';
import { testPaperless } from './paperless.mjs';
import { sendMail } from './mailer.mjs';
import { addMonths } from './public/insights.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(__dirname, 'public');
const env = process.env;
const truthy = (v) => /^(1|true|yes|ja|on)$/i.test(String(v || ''));
// DEMO_MODE=true: synthetische Bankdaten statt echter comdirect-API (zum Ausprobieren und fuer Screenshots)
const DEMO = truthy(env.DEMO_MODE);
const { Comdirect, ComdirectError } = await import(DEMO ? './demo/bank.mjs' : './comdirect.mjs');

const CFG = {
  port: Number(env.PORT) || 8443,
  dataDir: env.DATA_DIR || '/data',
  tls: env.TLS !== 'off',
  autoLockMin: Math.max(1, Number(env.AUTO_LOCK_MINUTES) || 15),
  trading: truthy(env.TRADING_ENABLED) && !DEMO,
  allowed: (env.ALLOWED_NETWORKS || '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8')
    .split(',').map((s) => s.trim()).filter(Boolean),
  trustProxy: truthy(env.TRUST_PROXY),
};
const VAULT = path.join(CFG.dataDir, 'vault.json');
const SETUP_TOKEN_FILE = path.join(CFG.dataDir, 'setup-token');
const AUDIT = path.join(CFG.dataDir, 'audit.log');
const STORE = path.join(CFG.dataDir, 'store.enc');
// Mehrbenutzer: Zugangsdaten zusaetzlich mit dem Datenschluessel verschluesselt (secret.enc);
// jeder weitere Benutzer hat einen eigenen Mini-Tresor, der nur den Datenschluessel enthaelt.
const SECRET = path.join(CFG.dataDir, 'secret.enc');
const USERS = path.join(CFG.dataDir, 'users.json');
const USER_DIR = path.join(CFG.dataDir, 'users');
const ROLES = { owner: 'Besitzer', member: 'Mitglied', viewer: 'Nur lesen' };
const INVITE_DAYS = 7;
const REPORT_DIR = path.join(CFG.dataDir, 'reports');

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------- Audit-Log (ohne Geheimnisse) ----------------
function audit(event, details = {}, ip) {
  const line = JSON.stringify({ t: new Date().toISOString(), event, ip, ...details }) + '\n';
  try {
    if (fs.existsSync(AUDIT) && fs.statSync(AUDIT).size > 5 * 1024 * 1024) fs.renameSync(AUDIT, AUDIT + '.1');
    fs.appendFileSync(AUDIT, line, { mode: 0o600 });
  } catch (e) { log('Audit-Log-Fehler', e.message); }
}

// ---------------- IP-Filter ----------------
function ipToInt(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
const NETS = CFG.allowed.map((c) => {
  if (c === '0.0.0.0/0' || c === 'any') return { any: true };
  const [ip, bits = '32'] = c.split('/');
  const base = ipToInt(ip); const b = Number(bits);
  if (base === null || !(b >= 0 && b <= 32)) { log('Ungueltiges Netz in ALLOWED_NETWORKS ignoriert:', c); return null; }
  const mask = b === 0 ? 0 : (0xffffffff << (32 - b)) >>> 0;
  return { base: (base & mask) >>> 0, mask };
}).filter(Boolean);

function clientIp(req) {
  let ip = req.socket.remoteAddress || '';
  if (CFG.trustProxy && req.headers['x-forwarded-for']) ip = String(req.headers['x-forwarded-for']).split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return ip;
}
function ipAllowed(ip) {
  const n = ipToInt(ip);
  return NETS.some((net) => net.any || (n !== null && ((n & net.mask) >>> 0) === net.base));
}

// ---------------- Zustand ----------------
let creds = null;              // entschluesselte Zugangsdaten (nur im RAM)
let cd = null;                 // Comdirect-Client
let lastActivity = 0;
const sessions = new Map();    // sid -> { csrf, created, ip, user, role, lastSeen, ua, id }
const failures = new Map();    // ip -> { count, until }
let setupToken = null;
let bankLoginAttempts = [];    // Zeitstempel der Bank-Logins (Schutz vor Sperre)
let store = null;              // entschluesselte Einstellungen + Verlauf (nur im RAM)
let exportRunning = false;

function saveStore() { if (store && creds?.dataKey) writeStore(STORE, creds.dataKey, store); }

// ---------------- Benutzer ----------------
const OWNER = 'admin';
function loadUsers() {
  try { const u = JSON.parse(fs.readFileSync(USERS, 'utf8')); return Array.isArray(u.users) ? u.users : []; } catch { return []; }
}
function saveUsers(list) {
  const tmp = USERS + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ users: list }, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS);
}
const userFile = (id) => path.join(USER_DIR, id + '.json');
// Letzte Anmeldung/Aktivitaet je Benutzer (auch fuer den Besitzer). Nur Metadaten, keine Geheimnisse.
const LOGINS = path.join(CFG.dataDir, 'logins.json');
function loadLogins() { try { const j = JSON.parse(fs.readFileSync(LOGINS, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } }
function noteLogin(name, patch) {
  const all = loadLogins(); const k = String(name).toLowerCase();
  all[k] = { ...(all[k] || {}), ...patch };
  const tmp = LOGINS + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 }); fs.renameSync(tmp, LOGINS);
}
// Kurzbeschreibung des Geraets aus dem User-Agent (Browser + System)
function deviceOf(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return o ? `${b} · ${o}` : b;
}
// Sitzungen beenden und dabei die letzte Aktivitaet festhalten
function endSessions(pred) {
  for (const [sid, s] of sessions) if (pred(s)) { try { noteLogin(s.user, { lastSeen: new Date(s.lastSeen || s.created).toISOString() }); } catch {} sessions.delete(sid); }
}
const findUser = (name) => loadUsers().find((u) => u.name.toLowerCase() === String(name || '').trim().toLowerCase());
function writeSecret(c) {
  const { dataKey, ...rest } = c;
  writeStore(SECRET, dataKey, rest);
}
function removeAllUsers() {
  fs.rmSync(USERS, { force: true }); fs.rmSync(USER_DIR, { recursive: true, force: true }); fs.rmSync(SECRET, { force: true });
  fs.rmSync(REPORT_DIR, { recursive: true, force: true }); fs.rmSync(LOGINS, { force: true });
}
function dropSessions(pred) { endSessions(pred); }
const newInvite = () => crypto.randomBytes(12).toString('base64url');
function validateUserName(n) {
  n = String(n || '').trim();
  if (!/^[A-Za-z0-9ÄÖÜäöüß._-]{2,32}$/.test(n)) return 'Benutzername: 2–32 Zeichen, Buchstaben, Ziffern, . _ -';
  if (n.toLowerCase() === OWNER) return 'Dieser Name ist für den Besitzer reserviert.';
  if (findUser(n)) return 'Benutzer existiert bereits.';
  return null;
}
// Rechte: owner = alles, member = alles ausser Verwaltung/Zugangsdaten/Handel, viewer = nur lesen + Export
function can(role, what) {
  if (role === 'owner') return true;
  if (what === 'read' || what === 'bank' || what === 'export') return true;
  if (what === 'rules') return role === 'member';
  return false;
}

// ---------------- Planung: Einstellungen pruefen ----------------
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const numIn = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SAN = {
  budgets: (b) => Object.fromEntries(Object.entries(b && typeof b === 'object' ? b : {}).slice(0, 100).map(([k, v]) => [str(k, 60), numIn(v, 0, 1e7)]).filter(([k, v]) => k && v > 0)),
  goals: (g) => (Array.isArray(g) ? g : []).slice(0, 30).map((x) => ({ id: str(x?.id, 20) || crypto.randomBytes(4).toString('hex'), name: str(x?.name, 60), target: numIn(x?.target, 0, 1e9) || 0, saved: numIn(x?.saved, -1e9, 1e9) || 0, accountId: SAFE_ID.test(x?.accountId || '') ? x.accountId : '', deadline: isIsoDate(x?.deadline || '') ? x.deadline : '' })).filter((x) => x.name && x.target > 0),
  posMeta: (m) => Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {}).slice(0, 300).map(([k, v]) => [str(k, 20), { region: str(v?.region, 40), sector: str(v?.sector, 40) }]).filter(([k, v]) => k && (v.region || v.sector))),
  targets: (t) => Object.fromEntries(Object.entries(t && typeof t === 'object' ? t : {}).slice(0, 20).map(([k, v]) => [str(k, 40), numIn(v, 0, 100)]).filter(([k, v]) => k && v > 0)),
  tax: (t) => ({
    fsa: numIn(t?.fsa, 0, 2000) ?? 1000,
    basiszins: Object.fromEntries(Object.entries(t?.basiszins || {}).filter(([y]) => /^20\d\d$/.test(y)).map(([y, v]) => [y, numIn(v, 0, 10)]).filter(([, v]) => v != null)),
    // Lebenssituation fuer die Beleg-Checkliste (nur bekannte Schluessel, nur true/false)
    profile: Object.fromEntries(['job', 'kids', 'owner', 'rent', 'pension', 'crypto', 'abroad', 'self'].filter((k) => t?.profile?.[k] !== undefined).map((k) => [k, t.profile[k] === true])),
    // Bearbeitungsstand je Jahr: { '2026': { lstb: 'done', krypto: 'na' } }
    check: Object.fromEntries(Object.entries(t?.check && typeof t.check === 'object' ? t.check : {}).filter(([y]) => /^20\d\d$/.test(y)).slice(-10)
      .map(([y, v]) => [y, Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([id, s]) => /^[a-z]{1,24}$/.test(id) && (s === 'done' || s === 'na')).slice(0, 100))])
      .filter(([, v]) => Object.keys(v).length)),
  }),
};
function sanitizeNote(n) {
  const note = str(n?.n, 500); const tags = [...new Set((Array.isArray(n?.t) ? n.t : String(n?.t || '').split(',')).map((x) => str(x, 30).toLowerCase()).filter(Boolean))].slice(0, 8);
  return note || tags.length ? { n: note, t: tags } : null;
}

// ---------------- Automatik ----------------
const AUTO_DEFAULT = { paperless: { enabled: false, url: '', token: '', ca: '', insecure: false, tags: 'comdirect', correspondent: 'comdirect', docTypes: true, noAds: true, since: '' }, report: { enabled: false, mail: false, paperless: false }, mail: { host: '', port: 587, security: 'starttls', user: '', pass: '', from: '', to: '', insecure: false }, synced: [], lastReport: '', log: [] };
function auto() {
  store.auto ||= {};
  for (const [k, v] of Object.entries(AUTO_DEFAULT)) store.auto[k] = Array.isArray(v) ? (store.auto[k] || []) : typeof v === 'object' ? { ...v, ...(store.auto[k] || {}) } : (store.auto[k] ?? v);
  return store.auto;
}
function autoLog(kind, text, ok = true) {
  const a = auto(); a.log.unshift({ t: new Date().toISOString(), kind, ok, text: String(text).slice(0, 400) }); a.log = a.log.slice(0, 60); saveStore();
}
function publicAuto() {
  const a = auto();
  return { paperless: { ...a.paperless, token: '', tokenSet: !!a.paperless.token, ca: a.paperless.ca ? '(hinterlegt)' : '' }, report: a.report, mail: { ...a.mail, pass: '', passSet: !!a.mail.pass }, synced: a.synced.length, lastReport: a.lastReport, log: a.log, running: autoRunning };
}
function saveReport(month, buf) {
  fs.mkdirSync(REPORT_DIR, { recursive: true, mode: 0o700 });
  writeStore(path.join(REPORT_DIR, month + '.enc'), creds.dataKey, { month, created: new Date().toISOString(), pdf: buf.toString('base64') });
}
function listReports() {
  try { return fs.readdirSync(REPORT_DIR).filter((f) => /^\d{4}-\d{2}\.enc$/.test(f)).map((f) => f.slice(0, 7)).sort().reverse(); } catch { return []; }
}
let autoRunning = false;
const ctx = () => ({ rules: store.settings.rules || DEFAULT_RULES, settings: store.settings, history: store.history, notes: store.notes || {} });
async function deliverReport(month, buf, { mail, paperless }) {
  const a = auto(); const name = `Monatsbericht_${month}.pdf`; const out = [];
  if (mail) { await sendMail(a.mail, { subject: `Monatsbericht ${month} – comdirect`, text: `Hallo,\n\nanbei der automatische Monatsbericht für ${month}.\n\nErstellt von der Finance Console.`, attachments: [{ name, type: 'application/pdf', data: buf }] }); out.push('per Mail verschickt'); }
  if (paperless) {
    const { uploadDocument, ensureNamed } = await import('./paperless.mjs');
    const c = new Map(); const tags = [];
    for (const t of String(a.paperless.tags || 'comdirect').split(',').map((x) => x.trim()).filter(Boolean)) tags.push(await ensureNamed(a.paperless, 'tags', t, c));
    await uploadDocument(a.paperless, { buf, filename: name, title: `Monatsbericht ${month}`, created: `${month}-01`, tags, documentType: await ensureNamed(a.paperless, 'document_types', 'Monatsbericht', c) });
    out.push('an Paperless übergeben');
  }
  return out;
}
/** Laeuft nach jedem erfolgreichen Bank-Login (einmal Push-TAN am Tag reicht). */
async function runAutomation(reason) {
  if (autoRunning || !cd?.loggedIn || !store) return;
  autoRunning = true;
  try {
    const a = auto();
    if (a.paperless.enabled && a.paperless.url && a.paperless.token) {
      try {
        const r = await syncPaperless(cd, a.paperless, a, { log });
        saveStore();
        if (r.uploaded || r.failed) autoLog('paperless', `${r.uploaded} Dokument(e) an Paperless übergeben${r.failed ? `, ${r.failed} fehlgeschlagen: ${r.errors.slice(0, 2).join('; ')}` : ''}${r.todo > r.uploaded + r.failed ? ` – ${r.todo - r.uploaded - r.failed} folgen beim nächsten Lauf` : ''}`, !r.failed);
        audit('auto.paperless', { reason, uploaded: r.uploaded, failed: r.failed });
      } catch (e) { autoLog('paperless', 'Fehler: ' + e.message, false); }
    }
    const prevMonth = addMonths(today().slice(0, 7), -1);
    if (a.report.enabled && a.lastReport < prevMonth && cd?.loggedIn) {
      try {
        const { pdf } = await buildMonthlyReport(cd, prevMonth, ctx());
        saveReport(prevMonth, pdf); a.lastReport = prevMonth; saveStore();
        let how = [];
        try { how = await deliverReport(prevMonth, pdf, { mail: a.report.mail, paperless: a.report.paperless && a.paperless.url && a.paperless.token }); } catch (e) { how.push('Zustellung fehlgeschlagen: ' + e.message); }
        autoLog('report', `Monatsbericht ${prevMonth} erstellt${how.length ? ' – ' + how.join(', ') : ''}`, !how.some((x) => x.includes('fehlgeschlagen')));
        audit('auto.report', { month: prevMonth });
      } catch (e) { autoLog('report', `Monatsbericht ${prevMonth}: ${e.message}`, false); }
    }
  } finally { autoRunning = false; }
}

function ensureSetupToken() {
  if (vaultExists(VAULT)) { setupToken = null; try { fs.rmSync(SETUP_TOKEN_FILE, { force: true }); } catch {} return; }
  if (fs.existsSync(SETUP_TOKEN_FILE)) setupToken = fs.readFileSync(SETUP_TOKEN_FILE, 'utf8').trim();
  if (!setupToken) {
    setupToken = crypto.randomBytes(9).toString('base64url');
    fs.writeFileSync(SETUP_TOKEN_FILE, setupToken + '\n', { mode: 0o600 });
  }
  log('==================================================================');
  log(' Ersteinrichtung offen. Einrichtungs-Code: ' + setupToken);
  log(' (steht auch in data/setup-token und verfaellt nach der Einrichtung)');
  log('==================================================================');
}

async function lock(reason, ip) {
  if (cd) { try { await cd.logout(); } catch {} }
  cd = null;
  creds = null;
  store = null;
  endSessions(() => true);
  audit('vault.locked', { reason }, ip);
  log('Gesperrt:', reason);
}

setInterval(() => {
  if (creds && Date.now() - lastActivity > CFG.autoLockMin * 60 * 1000) lock('auto-lock (Inaktivitaet)');
  else if (cd) cd.keepAlive();
}, 30 * 1000).unref();

// ---------------- HTTP-Helfer ----------------
const SEC_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};
if (CFG.tls) SEC_HEADERS['Strict-Transport-Security'] = 'max-age=31536000';

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SEC_HEADERS,
    'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(payload);
}
const fail = (res, status, error, extra = {}) => send(res, status, { error, ...extra });

async function readJson(req, limit = 64 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, 'Anfrage zu gross'); chunks.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Ungueltiges JSON'); }
}
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const COOKIE = CFG.tls ? '__Host-cdsid' : 'cdsid';
function sessionCookie(sid, maxAge) {
  return `${COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Strict${CFG.tls ? '; Secure' : ''}; Max-Age=${maxAge}`;
}
function getSession(req) {
  const sid = parseCookies(req)[COOKIE];
  if (!sid || !creds) return null;
  const s = sessions.get(sid);
  return s ? { sid, ...s } : null;
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------------- Statische Dateien ----------------
// Build-Kennung: aendert sich bei jedem Update der Oberflaeche -> offene Browser laden automatisch neu
const BUILD = (() => {
  const h = crypto.createHash('sha256');
  for (const f of fs.readdirSync(PUB).sort()) { const fp = path.join(PUB, f); if (fs.statSync(fp).isFile()) h.update(f).update(fs.readFileSync(fp)); }
  return h.digest('hex').slice(0, 12);
})();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, pathname, fallback = false) {
  let p = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    if (fallback) return fail(res, 404, 'Nicht gefunden');
    return serveStatic(req, res, '/index.html', true); // SPA-Fallback (einmalig)
  }
  const ext = path.extname(file);
  send(res, 200, fs.readFileSync(file), { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-store' : 'no-cache' });
}

// ---------------- comdirect-Proxy (Whitelist) ----------------
const ID = '([A-Za-z0-9_-]{1,64})';
const GET_ROUTES = [
  [new RegExp('^/api/cd/accounts$'), () => '/banking/clients/user/v2/accounts/balances'],
  [new RegExp(`^/api/cd/accounts/${ID}$`), (m) => `/banking/v2/accounts/${m[1]}/balances`],
  [new RegExp(`^/api/cd/accounts/${ID}/transactions$`), (m) => `/banking/v1/accounts/${m[1]}/transactions`],
  [new RegExp('^/api/cd/depots$'), () => '/brokerage/clients/user/v3/depots'],
  [new RegExp(`^/api/cd/depots/${ID}/positions$`), (m) => `/brokerage/v3/depots/${m[1]}/positions`],
  [new RegExp(`^/api/cd/depots/${ID}/positions/${ID}$`), (m) => `/brokerage/v3/depots/${m[1]}/positions/${m[2]}`],
  [new RegExp(`^/api/cd/depots/${ID}/transactions$`), (m) => `/brokerage/v3/depots/${m[1]}/transactions`],
  [new RegExp(`^/api/cd/depots/${ID}/orders$`), (m) => `/brokerage/depots/${m[1]}/v3/orders`],
  [new RegExp(`^/api/cd/instruments/${ID}$`), (m) => `/brokerage/v1/instruments/${m[1]}`],
  [new RegExp('^/api/cd/orders/dimensions$'), () => '/brokerage/v3/orders/dimensions'],
  [new RegExp(`^/api/cd/orders/${ID}$`), (m) => `/brokerage/v3/orders/${m[1]}`],
  [new RegExp('^/api/cd/documents$'), () => '/messages/clients/user/v2/documents'],
  [new RegExp('^/api/cd/reports/balances$'), () => '/reports/participants/user/v1/allbalances'],
  [new RegExp('^/api/cd/sessions$'), () => '/session/clients/user/v1/sessions'],
];
// Kostenausweis + Prevalidation: lesend, keine TAN, kein Handel
const POST_ROUTES = [
  [new RegExp('^/api/cd/orders/costindication$'), () => '/brokerage/v3/orders/costindicationexante'],
  [new RegExp('^/api/cd/orders/prevalidation$'), () => '/brokerage/v3/orders/prevalidation'],
  [new RegExp(`^/api/cd/orders/${ID}/costindication$`), (m) => `/brokerage/v3/orders/${m[1]}/costindicationexante`],
  [new RegExp(`^/api/cd/orders/${ID}/prevalidation$`), (m) => `/brokerage/v3/orders/${m[1]}/prevalidation`],
];
const ALLOWED_QUERY = new Set(['without-attr', 'with-attr', 'transactionState', 'transactionDirection', 'paging-first', 'paging-count',
  'instrumentId', 'isin', 'wkn', 'orderStatus', 'venueId', 'orderType', 'min-creationTimeStamp', 'max-creationTimeStamp', 'side',
  'min-bookingDate', 'max-bookingDate', 'custodyType', 'country', 'type', 'min-bookingdate', 'max-bookingdate']);

function pickQuery(url) {
  const q = {};
  for (const [k, v] of url.searchParams) if (ALLOWED_QUERY.has(k) && v.length < 200) q[k] = v;
  return q;
}

function cdError(res, e) {
  if (e instanceof ComdirectError) return fail(res, e.status === 401 ? 401 : (e.status && e.status < 600 ? (e.status >= 500 ? 502 : e.status) : 400), e.message, { messages: e.messages, details: e.body, reconnect: e.status === 401 || undefined });
  log('Fehler:', e.stack || e.message);
  return fail(res, 502, 'comdirect nicht erreichbar: ' + e.message);
}
function fetchErr(res, e) {
  if (e instanceof FetchError) return fail(res, e.status || 502, e.message, { reconnect: e.reconnect || undefined, messages: e.messages });
  return cdError(res, e);
}
function periodFrom(from, to) {
  from = from || null; to = to || null;
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) return { error: 'Datum im Format JJJJ-MM-TT angeben.' };
  if (from && to && from > to) return { error: '"Von" liegt nach "Bis".' };
  if (from && Date.now() - Date.parse(from) > 11 * 366 * 86400000) return { error: 'Zeitraum zu lang (max. 10 Jahre).' };
  return { from, to };
}
function relay(res, r) {
  if (r.status === 401) return fail(res, 401, 'Nicht (mehr) mit comdirect verbunden', { reconnect: true });
  if (!r.ok) return fail(res, r.status >= 500 ? 502 : r.status, 'comdirect meldet HTTP ' + r.status, { messages: r.messages, details: r.json });
  return send(res, 200, { data: r.json, messages: r.messages });
}

// ---------------- Bank-Login-Bremse ----------------
function bankLoginAllowed() {
  const now = Date.now();
  bankLoginAttempts = bankLoginAttempts.filter((t) => now - t < 30 * 60 * 1000);
  return bankLoginAttempts.length < 3;
}

// ---------------- Router ----------------
async function handle(req, res) {
  let ip = clientIp(req);
  if (!ipAllowed(ip)) { audit('ip.blocked', { path: req.url }, ip); return send(res, 403, 'Zugriff aus diesem Netz nicht erlaubt'); }
  const url = new URL(req.url, 'https://local');
  const p = url.pathname;
  const m = req.method;

  if (p === '/healthz') return send(res, 200, { ok: true });
  if (!p.startsWith('/api/')) return serveStatic(req, res, p);

  // Schutz gegen Cross-Site-Anfragen: Same-Origin pruefen
  const origin = req.headers.origin;
  if (m !== 'GET' && origin && origin !== `https://${req.headers.host}` && origin !== `http://${req.headers.host}`) {
    return fail(res, 403, 'Fremde Herkunft abgelehnt');
  }

  // --- oeffentliche Endpunkte ---
  if (p === '/api/state' && m === 'GET') {
    const s = getSession(req);
    return send(res, 200, {
      setup: vaultExists(VAULT),
      build: BUILD,
      demo: DEMO,
      unlocked: !!s,
      csrf: s?.csrf,
      user: s ? { name: s.user, role: s.role, roleText: ROLES[s.role] } : null,
      multiUser: loadUsers().length > 0,
      tradingEnabled: CFG.trading,
      autoLockMin: CFG.autoLockMin,
      lockAt: s ? lastActivity + CFG.autoLockMin * 60 * 1000 : null,
      bank: s && cd ? cd.status() : null,
      bankLoginsLeft: s ? 3 - bankLoginAttempts.filter((t) => Date.now() - t < 30 * 60 * 1000).length : null,
    });
  }

  if (p === '/api/setup' && m === 'POST') {
    if (vaultExists(VAULT)) return fail(res, 409, 'Bereits eingerichtet');
    const b = await readJson(req);
    if (!setupToken || !safeEqual(b.setupToken, setupToken)) { audit('setup.badtoken', {}, ip); return fail(res, 403, 'Einrichtungs-Code falsch'); }
    const creds = DEMO ? { client_id: 'demo', client_secret: 'demo', zugangsnummer: '00000000', pin: 'demo' } : b.credentials;
    const err = validateCreds(creds) || validatePass(b.passphrase);
    if (err) return fail(res, 400, err);
    const fresh = { ...normCreds(creds), dataKey: newDataKey() };
    await writeVault(VAULT, b.passphrase, fresh);
    fs.rmSync(STORE, { force: true });
    removeAllUsers(); writeSecret(fresh);
    fs.rmSync(SETUP_TOKEN_FILE, { force: true }); setupToken = null;
    audit('setup.done', {}, ip);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/unlock' && m === 'POST') {
    const f = failures.get(ip);
    if (f && f.until > Date.now()) return fail(res, 429, `Zu viele Fehlversuche. Erneut moeglich in ${Math.ceil((f.until - Date.now()) / 60000)} Min.`);
    const b = await readJson(req);
    const uname = String(b.user || '').trim();
    const isOwner = !uname || uname.toLowerCase() === OWNER;
    const u = isOwner ? null : findUser(uname);
    const bad = async () => {
      const cur = failures.get(ip) || { count: 0, until: 0 };
      cur.count++;
      if (cur.count >= 5) { cur.until = Date.now() + 15 * 60 * 1000 * Math.min(8, 2 ** (cur.count - 5)); }
      failures.set(ip, cur);
      audit('vault.unlock.failed', { count: cur.count, user: uname.slice(0, 32) || OWNER }, ip);
      await new Promise((r) => setTimeout(r, 800));
      return fail(res, 401, 'Benutzer oder Passphrase falsch');
    };
    try {
      let data, role, name;
      if (isOwner) {
        data = await readVault(VAULT, String(b.passphrase || ''));
        if (!data.dataKey) { data.dataKey = newDataKey(); await writeVault(VAULT, String(b.passphrase), data); } // Migration aelterer Tresore
        if (!fs.existsSync(SECRET)) writeSecret(data);
        role = 'owner'; name = OWNER;
      } else {
        if (!u || !fs.existsSync(userFile(u.id))) { await readVault(VAULT, 'x').catch(() => {}); return bad(); } // gleiche Laufzeit wie ein echter Versuch
        if (u.pending && u.inviteExpires < Date.now()) { audit('user.invite.expired', { user: u.name }, ip); return fail(res, 401, 'Der Einladungs-Code ist abgelaufen. Bitte beim Besitzer einen neuen anfordern.'); }
        const k = await readVault(userFile(u.id), String(b.passphrase || ''));
        const secret = readStore(SECRET, k.dataKey);
        if (!secret) return fail(res, 409, 'Zugangsdaten nicht verfügbar – der Besitzer muss sich einmal anmelden.');
        if (u.pending) {
          // Erstanmeldung mit Einladungs-Code: eigene Passphrase festlegen
          if (!b.newPassphrase) { failures.delete(ip); return fail(res, 428, 'Bitte eine eigene Passphrase festlegen.', { needPassphrase: true }); }
          const err = validatePass(b.newPassphrase); if (err) return fail(res, 400, err, { needPassphrase: true });
          await writeVault(userFile(u.id), b.newPassphrase, { dataKey: k.dataKey });
          saveUsers(loadUsers().map((x) => (x.id === u.id ? { ...x, pending: false, inviteExpires: undefined, activated: new Date().toISOString() } : x)));
          audit('user.activated', { user: u.name }, ip);
        }
        data = { ...secret, dataKey: k.dataKey };
        role = ROLES[u.role] ? u.role : 'viewer'; name = u.name;
        saveUsers(loadUsers().map((x) => (x.id === u.id ? { ...x, lastLogin: new Date().toISOString() } : x)));
      }
      failures.delete(ip);
      if (!creds) {
        creds = data; cd = new Comdirect(creds, { log, audit: (e, d) => audit(e, d), onLogin: () => runAutomation('bank-login').catch((e) => log('Automatik:', e.message)) });
        store = readStore(STORE, creds.dataKey) || { settings: {}, history: [] };
        store.settings ||= {}; store.history ||= []; store.notes ||= {};
      }
      const sid = crypto.randomBytes(32).toString('base64url');
      const csrf = crypto.randomBytes(24).toString('base64url');
      const ua = deviceOf(String(req.headers['user-agent'] || '').slice(0, 300));
      sessions.set(sid, { csrf, created: Date.now(), lastSeen: Date.now(), ip, user: name, role, ua, id: crypto.randomBytes(6).toString('hex') });
      try { const prev = loadLogins()[name.toLowerCase()]; noteLogin(name, { prevLogin: prev?.lastLogin, lastLogin: new Date().toISOString(), lastIp: ip, lastDevice: ua }); } catch (e) { log('Login-Protokoll:', e.message); }
      lastActivity = Date.now();
      audit('vault.unlocked', { user: name, role }, ip);
      return send(res, 200, { ok: true, csrf }, { 'Set-Cookie': sessionCookie(sid, 12 * 3600) });
    } catch (e) {
      if (e.message !== 'BAD_PASSPHRASE') { log(e); return fail(res, 500, 'Tresor nicht lesbar'); }
      return bad();
    }
  }

  // --- ab hier: entsperrte Sitzung + CSRF ---
  const s = getSession(req);
  if (!s) return fail(res, 401, 'Gesperrt', { locked: true });
  if (m !== 'GET' && !safeEqual(req.headers['x-csrf-token'], s.csrf)) return fail(res, 403, 'CSRF-Token ungueltig');
  if (p !== '/api/ping') { lastActivity = Date.now(); const live = sessions.get(s.sid); if (live) live.lastSeen = Date.now(); }
  ip = `${ip} · ${s.user}`;   // ab hier steht im Protokoll, wer es war
  const deny = () => fail(res, 403, `Keine Berechtigung (Rolle: ${ROLES[s.role]}).`);

  if (p === '/api/ping') return send(res, 200, { ok: true });

  // Sperren (Besitzer: alle abmelden + Tresor schliessen) bzw. Abmelden (nur diese Sitzung)
  if (p === '/api/lock' && m === 'POST') {
    if (s.role === 'owner' || sessions.size <= 1) await lock(s.role === 'owner' ? 'manuell' : 'letzter Benutzer abgemeldet', ip);
    else { endSessions((x) => x.id === s.id); audit('user.logout', {}, ip); }
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('x', 0) });
  }

  // eigene Passphrase aendern (weitere Benutzer)
  if (p === '/api/me/passphrase' && m === 'POST' && s.role !== 'owner') {
    const b = await readJson(req);
    const err = validatePass(b.newPassphrase); if (err) return fail(res, 400, err);
    const u = findUser(s.user); if (!u) return fail(res, 404, 'Benutzer nicht gefunden');
    let k; try { k = await readVault(userFile(u.id), String(b.passphrase || '')); } catch { audit('user.passchange.failed', {}, ip); return fail(res, 401, 'Aktuelle Passphrase falsch'); }
    await writeVault(userFile(u.id), b.newPassphrase, { dataKey: k.dataKey });
    audit('user.passphrase.changed', {}, ip);
    return send(res, 200, { ok: true });
  }

  // --- Angemeldete Sitzungen und letzte Anmeldungen (Besitzer: alle, sonst nur eigene) ---
  if (p === '/api/sessions' && m === 'GET') {
    const own = s.role === 'owner';
    const logins = loadLogins();
    const people = [{ name: OWNER, role: 'owner' }, ...loadUsers().map((u) => ({ name: u.name, role: u.role, pending: !!u.pending }))]
      .filter((u) => own || u.name.toLowerCase() === s.user.toLowerCase())
      .map((u) => { const l = logins[u.name.toLowerCase()] || {}; const act = [...sessions.values()].filter((x) => x.user.toLowerCase() === u.name.toLowerCase());
        return { name: u.name, role: u.role, roleText: ROLES[u.role], pending: u.pending, lastLogin: l.lastLogin, prevLogin: l.prevLogin, lastSeen: act.length ? new Date(Math.max(...act.map((x) => x.lastSeen || x.created))).toISOString() : l.lastSeen, lastIp: l.lastIp, lastDevice: l.lastDevice, online: act.length }; });
    const list = [...sessions.values()].filter((x) => own || x.user.toLowerCase() === s.user.toLowerCase())
      .map((x) => ({ id: x.id, user: x.user, role: x.role, roleText: ROLES[x.role], ip: x.ip, device: x.ua, created: new Date(x.created).toISOString(), lastSeen: new Date(x.lastSeen || x.created).toISOString(), current: x.id === s.id }))
      .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
    return send(res, 200, { data: { sessions: list, users: people } });
  }
  const endM = p.match(/^\/api\/sessions\/([a-f0-9]{12})\/end$/);
  if (endM && m === 'POST') {
    const target = [...sessions.values()].find((x) => x.id === endM[1]);
    if (!target) return fail(res, 404, 'Sitzung nicht gefunden');
    if (s.role !== 'owner' && target.user.toLowerCase() !== s.user.toLowerCase()) return deny();
    if (target.id === s.id) return fail(res, 400, 'Die eigene Sitzung bitte über „Abmelden“ bzw. „Sperren“ beenden.');
    endSessions((x) => x.id === target.id);
    audit('session.ended', { user: target.user }, ip);
    return send(res, 200, { ok: true });
  }

  // --- Benutzerverwaltung (nur Besitzer) ---
  if (p.startsWith('/api/users')) {
    if (s.role !== 'owner') return deny();
    const pub = (u) => ({ id: u.id, name: u.name, role: u.role, roleText: ROLES[u.role], created: u.created, pending: !!u.pending, inviteExpires: u.inviteExpires, lastLogin: u.lastLogin, online: [...sessions.values()].filter((x) => x.user === u.name).length });
    if (p === '/api/users' && m === 'GET') return send(res, 200, { data: loadUsers().map(pub), roles: ROLES });
    const confirmOwner = async (b) => { try { await readVault(VAULT, String(b.passphrase || '')); return true; } catch { return false; } };
    if (p === '/api/users' && m === 'POST') {
      const b = await readJson(req);
      const err = validateUserName(b.name); if (err) return fail(res, 400, err);
      if (!['member', 'viewer'].includes(b.role)) return fail(res, 400, 'Unbekannte Rolle');
      if (loadUsers().length >= 20) return fail(res, 400, 'Maximal 20 Benutzer.');
      if (!(await confirmOwner(b))) { audit('user.create.denied', {}, ip); return fail(res, 401, 'Passphrase des Besitzers falsch'); }
      const id = crypto.randomBytes(8).toString('hex'); const code = newInvite();
      fs.mkdirSync(USER_DIR, { recursive: true, mode: 0o700 });
      await writeVault(userFile(id), code, { dataKey: creds.dataKey });
      if (!fs.existsSync(SECRET)) writeSecret(creds);
      const u = { id, name: String(b.name).trim(), role: b.role, created: new Date().toISOString(), pending: true, inviteExpires: Date.now() + INVITE_DAYS * 86400000 };
      saveUsers([...loadUsers(), u]);
      audit('user.created', { name: u.name, role: u.role }, ip);
      return send(res, 200, { ok: true, data: pub(u), invite: code });
    }
    let um;
    if ((um = p.match(/^\/api\/users\/([a-f0-9]{16})(?:\/(role|reset))?$/))) {
      const list = loadUsers(); const u = list.find((x) => x.id === um[1]);
      if (!u) return fail(res, 404, 'Benutzer nicht gefunden');
      const b = m === 'DELETE' ? {} : await readJson(req);
      if (m === 'DELETE' && !um[2]) {
        fs.rmSync(userFile(u.id), { force: true });
        saveUsers(list.filter((x) => x.id !== u.id));
        dropSessions((x) => x.user === u.name);
        audit('user.deleted', { name: u.name }, ip);
        return send(res, 200, { ok: true });
      }
      if (m === 'POST' && um[2] === 'role') {
        if (!['member', 'viewer'].includes(b.role)) return fail(res, 400, 'Unbekannte Rolle');
        saveUsers(list.map((x) => (x.id === u.id ? { ...x, role: b.role } : x)));
        for (const x of sessions.values()) if (x.user === u.name) x.role = b.role;
        audit('user.role', { name: u.name, role: b.role }, ip);
        return send(res, 200, { ok: true });
      }
      if (m === 'POST' && um[2] === 'reset') {
        if (!(await confirmOwner(b))) return fail(res, 401, 'Passphrase des Besitzers falsch');
        const code = newInvite();
        await writeVault(userFile(u.id), code, { dataKey: creds.dataKey });
        saveUsers(list.map((x) => (x.id === u.id ? { ...x, pending: true, inviteExpires: Date.now() + INVITE_DAYS * 86400000 } : x)));
        dropSessions((x) => x.user === u.name);
        audit('user.reset', { name: u.name }, ip);
        return send(res, 200, { ok: true, invite: code });
      }
    }
    return fail(res, 404, 'Nicht gefunden');
  }

  // --- Rechtepruefung fuer den Rest ---
  if (p.startsWith('/api/vault/') || p === '/api/audit' || p.startsWith('/api/trade/') || p === '/api/history/clear') { if (!can(s.role, 'admin')) return deny(); }
  if (p === '/api/settings' && m === 'PUT' && !can(s.role, 'rules')) return deny();
  if (p === '/api/bank/logout' && s.role === 'viewer') return deny();
  if (m === 'POST' && p.startsWith('/api/cd/') && s.role !== 'owner') return deny();   // Kostenausweis/Prevalidation gehoeren zum Handel

  if (p === '/api/vault/passphrase' && m === 'POST') {
    const b = await readJson(req);
    const err = validatePass(b.newPassphrase); if (err) return fail(res, 400, err);
    try { await readVault(VAULT, String(b.passphrase || '')); } catch { audit('vault.passchange.failed', {}, ip); return fail(res, 401, 'Aktuelle Passphrase falsch'); }
    await writeVault(VAULT, b.newPassphrase, creds);
    audit('vault.passphrase.changed', {}, ip);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/vault/credentials' && m === 'POST') {
    const b = await readJson(req);
    try { await readVault(VAULT, String(b.passphrase || '')); } catch { return fail(res, 401, 'Passphrase falsch'); }
    const merged = { ...creds };
    for (const k of ['client_id', 'client_secret', 'zugangsnummer', 'pin']) if (b.credentials?.[k]) merged[k] = String(b.credentials[k]).trim();
    const err = validateCreds(merged); if (err) return fail(res, 400, err);
    await writeVault(VAULT, b.passphrase, merged);
    writeSecret(merged);   // weitere Benutzer bekommen die neuen Zugangsdaten automatisch
    audit('vault.credentials.changed', { fields: Object.keys(b.credentials || {}).filter((k) => b.credentials[k]) }, ip);
    await lock('Zugangsdaten geaendert', ip);
    return send(res, 200, { ok: true, relock: true }, { 'Set-Cookie': sessionCookie('x', 0) });
  }

  if (p === '/api/vault/reset' && m === 'POST') {
    const b = await readJson(req);
    try { await readVault(VAULT, String(b.passphrase || '')); } catch { return fail(res, 401, 'Passphrase falsch'); }
    if (b.confirm !== 'LOESCHEN') return fail(res, 400, 'Bestaetigung fehlt');
    await lock('Tresor geloescht', ip);
    fs.rmSync(VAULT, { force: true });
    fs.rmSync(STORE, { force: true });
    removeAllUsers();
    audit('vault.deleted', {}, ip);
    ensureSetupToken();
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('x', 0) });
  }

  if (p === '/api/audit' && m === 'GET') {
    let lines = [];
    try { lines = fs.readFileSync(AUDIT, 'utf8').trim().split('\n').slice(-300).reverse().map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch {}
    return send(res, 200, { data: lines });
  }

  // --- Einstellungen (verschluesselt gespeichert) ---
  const settingsOut = () => ({ rules: store.settings.rules || DEFAULT_RULES, defaultRules: DEFAULT_RULES, budgets: store.settings.budgets || {}, goals: store.settings.goals || [], posMeta: store.settings.posMeta || {}, targets: store.settings.targets || {}, tax: SAN.tax(store.settings.tax || {}) });
  if (p === '/api/settings' && m === 'GET') return send(res, 200, { data: settingsOut() });
  if (p === '/api/settings' && m === 'PUT') {
    const b = await readJson(req, 256 * 1024);
    if (b.rules !== undefined) store.settings.rules = b.rules === null ? undefined : sanitizeRules(b.rules);
    const changed = Object.keys(b).filter((k) => k === 'rules' || SAN[k]);
    // tax wird zusammengefuehrt, damit Teil-Updates (z. B. nur die Checkliste) nichts anderes loeschen
    for (const k of Object.keys(SAN)) if (b[k] !== undefined) store.settings[k] = SAN[k](k === 'tax' && b.tax && typeof b.tax === 'object' ? { ...(store.settings.tax || {}), ...b.tax } : b[k]);
    saveStore();
    audit('settings.changed', { keys: changed, rules: store.settings.rules?.length ?? 'default' }, ip);
    return send(res, 200, { ok: true, data: settingsOut() });
  }

  // --- Notizen & Tags pro Umsatz ---
  if (p === '/api/notes' && m === 'GET') return send(res, 200, { data: store.notes || {} });
  if (p === '/api/notes' && m === 'PUT') {
    if (!can(s.role, 'rules')) return deny();
    const b = await readJson(req);
    const key = str(b.key, 80); if (!/^[rh]:/.test(key)) return fail(res, 400, 'Ungültiger Schlüssel');
    store.notes ||= {};
    const n = sanitizeNote(b);
    if (n) { if (!store.notes[key] && Object.keys(store.notes).length >= 5000) return fail(res, 400, 'Maximal 5000 Notizen.'); store.notes[key] = n; } else delete store.notes[key];
    saveStore();
    return send(res, 200, { ok: true, data: n });
  }

  // --- Monatsberichte (Archiv: alle duerfen lesen) ---
  if (p === '/api/reports' && m === 'GET') return send(res, 200, { data: listReports() });
  let rp;
  if (m === 'GET' && (rp = p.match(/^\/api\/reports\/(\d{4}-\d{2})$/))) {
    const r = readStore(path.join(REPORT_DIR, rp[1] + '.enc'), creds.dataKey);
    if (!r?.pdf) return fail(res, 404, 'Bericht nicht gefunden');
    audit('report.opened', { month: rp[1] }, ip);
    return send(res, 200, Buffer.from(r.pdf, 'base64'), { 'Content-Type': 'application/pdf', 'Content-Disposition': `${url.searchParams.get('dl') ? 'attachment' : 'inline'}; filename="Monatsbericht_${rp[1]}.pdf"` });
  }
  if (p === '/api/reports/create' && m === 'POST') {
    if (!can(s.role, 'rules')) return deny();
    const b = await readJson(req);
    const month = /^\d{4}-\d{2}$/.test(b.month || '') ? b.month : addMonths(today().slice(0, 7), -1);
    if (exportRunning) return fail(res, 409, 'Es läuft bereits ein Export.');
    exportRunning = true;
    try {
      const { pdf } = await buildMonthlyReport(cd, month, ctx());
      saveReport(month, pdf);
      let how = [];
      if (s.role === 'owner' && (b.mail || b.paperless)) { try { how = await deliverReport(month, pdf, { mail: !!b.mail, paperless: !!b.paperless }); } catch (e) { how.push('Zustellung fehlgeschlagen: ' + e.message); } }
      audit('report.created', { month, delivered: how }, ip);
      if (how.length) autoLog('report', `Monatsbericht ${month} manuell erstellt – ${how.join(', ')}`, !how.some((x) => x.includes('fehlgeschlagen')));
      return send(res, 200, { ok: true, month, delivered: how });
    } catch (e) { return fetchErr(res, e); } finally { exportRunning = false; }
  }

  // --- Steuer-Paket ---
  if (p === '/api/taxpack' && m === 'POST') {
    const b = await readJson(req);
    const year = Number(b.year); const cy = Number(today().slice(0, 4));
    if (!(year >= cy - 10 && year <= cy)) return fail(res, 400, 'Ungültiges Jahr');
    if (exportRunning) return fail(res, 409, 'Es läuft bereits ein Export.');
    exportRunning = true;
    try {
      const { files, info } = await buildTaxPack(cd, year, ctx(), { withDocs: b.docs !== false });
      audit('taxpack', { year, docs: info.docs, failed: info.failed }, ip);
      return send(res, 200, zip(files), { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="steuer-paket_${year}.zip"`, 'X-Docs': String(info.docs) });
    } catch (e) { return fetchErr(res, e); } finally { exportRunning = false; }
  }

  // --- Automatik (nur Besitzer) ---
  if (p.startsWith('/api/automation')) {
    if (s.role !== 'owner') return deny();
    if (p === '/api/automation' && m === 'GET') return send(res, 200, { data: publicAuto() });
    if (p === '/api/automation' && m === 'PUT') {
      const b = await readJson(req, 64 * 1024); const a = auto();
      if (b.paperless) {
        const x = b.paperless;
        if (x.url !== undefined) { const u = str(x.url, 200); if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return fail(res, 400, 'Paperless-URL muss mit http:// oder https:// beginnen.'); a.paperless.url = u; }
        if (x.token) a.paperless.token = str(x.token, 200);
        if (x.clearToken) a.paperless.token = '';
        if (x.ca !== undefined && x.ca !== '(hinterlegt)') { const ca = String(x.ca || '').trim(); if (ca && !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(ca)) return fail(res, 400, 'CA bitte als PEM (-----BEGIN CERTIFICATE-----) einfügen.'); a.paperless.ca = ca.slice(0, 20000); }
        for (const k of ['enabled', 'insecure', 'docTypes', 'noAds']) if (x[k] !== undefined) a.paperless[k] = !!x[k];
        if (x.tags !== undefined) a.paperless.tags = str(x.tags, 120);
        if (x.correspondent !== undefined) a.paperless.correspondent = str(x.correspondent, 60);
        if (x.since !== undefined) a.paperless.since = isIsoDate(x.since) ? x.since : '';
      }
      if (b.report) for (const k of ['enabled', 'mail', 'paperless']) if (b.report[k] !== undefined) a.report[k] = !!b.report[k];
      if (b.mail) {
        const x = b.mail;
        for (const k of ['host', 'user', 'from', 'to']) if (x[k] !== undefined) a.mail[k] = str(x[k], 200);
        if (x.port !== undefined) a.mail.port = numIn(x.port, 1, 65535) || 587;
        if (x.security !== undefined) a.mail.security = ['tls', 'starttls', 'none'].includes(x.security) ? x.security : 'starttls';
        if (x.insecure !== undefined) a.mail.insecure = !!x.insecure;
        if (x.pass) a.mail.pass = String(x.pass).slice(0, 200);
        if (x.clearPass) a.mail.pass = '';
      }
      saveStore();
      audit('automation.changed', { paperless: a.paperless.enabled, report: a.report.enabled, mail: !!a.mail.host }, ip);
      return send(res, 200, { ok: true, data: publicAuto() });
    }
    if (p === '/api/automation/paperless/test' && m === 'POST') {
      try { const r = await testPaperless(auto().paperless); return send(res, 200, { ok: true, ...r }); } catch (e) { return fail(res, 502, e.message); }
    }
    if (p === '/api/automation/mail/test' && m === 'POST') {
      try { const r = await sendMail(auto().mail, { subject: 'Testnachricht – Finance Console', text: 'Der Mailversand der Finance Console funktioniert.' }); audit('automation.mailtest', {}, ip); return send(res, 200, r); } catch (e) { return fail(res, 502, 'Mailversand fehlgeschlagen: ' + e.message); }
    }
    if (p === '/api/automation/paperless/skip' && m === 'POST') {
      const b = await readJson(req);
      try { const n = await markAllSynced(cd, auto(), isIsoDate(b.since || '') ? b.since : null); saveStore(); autoLog('paperless', `${n} vorhandene Dokument(e) als erledigt markiert – nur neue werden übertragen`); return send(res, 200, { ok: true, count: n }); } catch (e) { return fetchErr(res, e); }
    }
    if (p === '/api/automation/paperless/reset' && m === 'POST') { auto().synced = []; saveStore(); autoLog('paperless', 'Übertragungsliste zurückgesetzt'); return send(res, 200, { ok: true }); }
    if (p === '/api/automation/run' && m === 'POST') {
      if (!cd.loggedIn) return fail(res, 401, 'Nicht mit comdirect verbunden', { reconnect: true });
      if (autoRunning) return fail(res, 409, 'Automatik läuft bereits.');
      runAutomation('manuell').catch((e) => log('Automatik:', e.message));
      return send(res, 202, { ok: true });
    }
    return fail(res, 404, 'Nicht gefunden');
  }

  // --- Vermoegensverlauf (ein Wert pro Tag) ---
  if (p === '/api/history' && m === 'GET') return send(res, 200, { data: store.history });
  if (p === '/api/history' && m === 'POST') {
    const b = await readJson(req);
    const cash = Number(b.cash), depot = Number(b.depot);
    if (!Number.isFinite(cash) || !Number.isFinite(depot) || Math.abs(cash) > 1e10 || Math.abs(depot) > 1e10) return fail(res, 400, 'Ungueltige Werte');
    const d = new Intl.DateTimeFormat('sv-SE', { timeZone: env.TZ || 'Europe/Berlin' }).format(new Date());
    store.history = store.history.filter((x) => x.d !== d);
    store.history.push({ d, cash: Math.round(cash * 100) / 100, depot: Math.round(depot * 100) / 100 });
    store.history.sort((a, b) => a.d.localeCompare(b.d));
    if (store.history.length > 3700) store.history = store.history.slice(-3700);
    saveStore();
    return send(res, 200, { ok: true, data: store.history });
  }
  if (p === '/api/history/clear' && m === 'POST') { store.history = []; saveStore(); audit('history.cleared', {}, ip); return send(res, 200, { ok: true }); }

  // --- Zeitraum-Abfragen (alle Seiten, serverseitig) ---
  let rm;
  if (m === 'GET' && (rm = p.match(new RegExp(`^/api/range/(accounts|depots)/${ID}/transactions$`)))) {
    const r = periodFrom(url.searchParams.get('from'), url.searchParams.get('to'));
    if (r.error) return fail(res, 400, r.error);
    try {
      const state = ['BOOKED', 'NOTBOOKED', 'BOTH'].includes(url.searchParams.get('state')) ? url.searchParams.get('state') : 'BOTH';
      const data = rm[1] === 'accounts' ? await fetchAccountTx(cd, rm[2], { ...r, state }) : await fetchDepotTx(cd, rm[2], r);
      return send(res, 200, { data: { values: data, from: r.from, to: r.to } });
    } catch (e) { return fetchErr(res, e); }
  }

  // --- Postbox: komplette Liste im Zeitraum ---
  if (p === '/api/range/documents' && m === 'GET') {
    const r = periodFrom(url.searchParams.get('from'), url.searchParams.get('to'));
    if (r.error) return fail(res, 400, r.error);
    try { return send(res, 200, { data: { values: await fetchDocumentList(cd, r), from: r.from, to: r.to } }); }
    catch (e) { return fetchErr(res, e); }
  }

  // --- Postbox: ausgewaehlte Dokumente als ZIP (oder einzelnes PDF) ---
  if (p === '/api/documents/download' && m === 'POST') {
    const b = await readJson(req, 512 * 1024);
    const docs = (Array.isArray(b.docs) ? b.docs : [])
      .filter((d) => d && typeof d.documentId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(d.documentId))
      .map((d) => ({ documentId: d.documentId, name: String(d.name || 'Dokument').slice(0, 200), dateCreation: isIsoDate(String(d.dateCreation || '').slice(0, 10)) ? String(d.dateCreation).slice(0, 10) : '', mimeType: d.mimeType === 'text/html' ? 'text/html' : 'application/pdf' }));
    const uniq = [...new Map(docs.map((d) => [d.documentId, d])).values()];
    if (!uniq.length) return fail(res, 400, 'Keine Dokumente ausgewaehlt.');
    if (uniq.length > 500) return fail(res, 400, 'Maximal 500 Dokumente pro Download.');
    if (exportRunning) return fail(res, 409, 'Es laeuft bereits ein Export.');
    exportRunning = true;
    try {
      const files = []; const failed = [];
      for (const d of uniq) {
        const r = await fetchDocument(cd, d);
        if (!r) { failed.push(d.name); continue; }
        files.push({ name: docFileName(d, r.ext), data: r.buf });
      }
      if (!files.length) return fail(res, 502, 'Kein Dokument konnte von comdirect abgerufen werden.');
      if (failed.length) files.push({ name: 'nicht_abrufbar.txt', data: failed.join('\r\n') + '\r\n' });
      audit('documents.download', { count: files.length - (failed.length ? 1 : 0), failed: failed.length }, ip);
      const label = String(b.label || '').replace(/[^\w.-]+/g, '_').slice(0, 60);
      if (files.length === 1) {
        const f = files[0];
        return send(res, 200, f.data, { 'Content-Type': f.name.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/pdf', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}` });
      }
      return send(res, 200, zip(files), { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="postbox${label ? '_' + label : ''}.zip"`, 'X-Failed-Count': String(failed.length) });
    } catch (e) { audit('documents.download.failed', { error: e.message }, ip); return fetchErr(res, e); }
    finally { exportRunning = false; }
  }

  // --- Export-Paket ---
  if (p === '/api/export' && m === 'POST') {
    const b = await readJson(req);
    const r = periodFrom(b.from, b.to);
    if (r.error) return fail(res, 400, r.error);
    const opts = {
      ...r,
      format: ['csv-de', 'csv-intl', 'json'].includes(b.format) ? b.format : 'csv-de',
      accounts: Array.isArray(b.accounts) ? b.accounts.filter((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)).slice(0, 20) : 'all',
      ...Object.fromEntries(['accountTx', 'depotTx', 'positions', 'orders', 'documents', 'docsNoAds', 'history', 'report'].map((k) => [k, b[k] === true])),
    };
    if (!['accountTx', 'depotTx', 'positions', 'orders', 'documents', 'history', 'report'].some((k) => opts[k])) return fail(res, 400, 'Bitte mindestens einen Inhalt auswaehlen.');
    if (exportRunning) return fail(res, 409, 'Es laeuft bereits ein Export.');
    exportRunning = true;
    try {
      const { files, rep } = await buildExport(cd, opts, { rules: store.settings.rules || DEFAULT_RULES, history: store.history });
      if (!files.length) return fail(res, 404, 'Keine Daten fuer diese Auswahl.');
      audit('export', { from: opts.from, to: opts.to, format: opts.format, files: files.length, docs: rep.docs }, ip);
      const stamp = `${opts.from || 'anfang'}_${opts.to || 'heute'}`;
      if (files.length === 1 && !files[0].name.includes('/')) {
        const f = files[0]; const e = path.extname(f.name);
        const type = e === '.json' ? 'application/json; charset=utf-8' : e === '.html' ? 'text/html; charset=utf-8' : 'text/csv; charset=utf-8';
        return send(res, 200, Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8'), { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${f.name.replace(/\.[^.]+$/, '')}_${stamp}${e}"` });
      }
      return send(res, 200, zip(files), { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="comdirect-export_${stamp}.zip"` });
    } catch (e) { audit('export.failed', { error: e.message }, ip); return fetchErr(res, e); }
    finally { exportRunning = false; }
  }

  // --- Bank-Verbindung ---
  if (p === '/api/bank/login' && m === 'POST') {
    if (cd.loggedIn) return send(res, 200, { ok: true, already: true });
    if (!bankLoginAllowed()) return fail(res, 429, 'Schutz vor Online-Banking-Sperre: max. 3 Login-Versuche pro 30 Minuten.');
    bankLoginAttempts.push(Date.now());
    try { cd.startLogin(); } catch (e) { return cdError(res, e); }
    audit('bank.login.start', {}, ip);
    return send(res, 202, { ok: true });
  }
  if (p === '/api/bank/tan' && m === 'POST') {
    const b = await readJson(req);
    try { cd.submitTan(b.tan); } catch (e) { return cdError(res, e); }
    return send(res, 200, { ok: true });
  }
  if (p === '/api/bank/cancel' && m === 'POST') { cd.cancelLogin(); return send(res, 200, { ok: true }); }
  if (p === '/api/bank/logout' && m === 'POST') { await cd.logout(); audit('bank.logout', {}, ip); return send(res, 200, { ok: true }); }

  // --- Dokumente (Binaer) ---
  let mm;
  if (m === 'GET' && (mm = p.match(new RegExp(`^/api/cd/documents/${ID}/(content|predocument)$`)))) {
    try {
      const pre = mm[2] === 'predocument';
      const mime = pre ? 'text/html' : (url.searchParams.get('mime') === 'text/html' ? 'text/html' : 'application/pdf');
      const r = await cd.call('GET', `/messages/v2/documents/${mm[1]}${pre ? '/predocument' : ''}`, { accept: mime, binary: true });
      if (!r.ok) return relay(res, r);
      audit('document.opened', { id: mm[1].slice(0, 8) + '…' }, ip);
      const headers = { 'Content-Type': mime === 'text/html' ? 'text/html; charset=utf-8' : 'application/pdf', 'Content-Disposition': `inline; filename="comdirect-${mm[1].slice(0, 8)}.${mime === 'text/html' ? 'html' : 'pdf'}"` };
      // fremdes HTML strikt isolieren
      if (mime === 'text/html') headers['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline'";
      return send(res, 200, r.buf, headers);
    } catch (e) { return cdError(res, e); }
  }

  // --- Lesender Proxy ---
  if (m === 'GET' && p.startsWith('/api/cd/')) {
    for (const [re, fn] of GET_ROUTES) {
      const x = p.match(re);
      if (x) { try { return relay(res, await cd.call('GET', fn(x), { query: pickQuery(url) })); } catch (e) { return cdError(res, e); } }
    }
    return fail(res, 404, 'Unbekannte Ressource');
  }
  if (m === 'POST' && p.startsWith('/api/cd/')) {
    for (const [re, fn] of POST_ROUTES) {
      const x = p.match(re);
      if (x) { try { return relay(res, await cd.call('POST', fn(x), { body: sanitizeOrder(await readJson(req)) })); } catch (e) { return cdError(res, e); } }
    }
  }

  // --- Handel (nur mit TRADING_ENABLED=true) ---
  if (p.startsWith('/api/trade/')) {
    if (!CFG.trading) return fail(res, 403, 'Handel ist deaktiviert (TRADING_ENABLED=false).');
    const b = await readJson(req);
    try {
      if (p === '/api/trade/validate' && m === 'POST') {
        const kind = String(b.kind || '');
        if (!['create', 'change', 'cancel', 'quoteticket'].includes(kind)) return fail(res, 400, 'Unbekannter Vorgang');
        const r = await cd.txValidate(kind, { orderId: b.orderId, body: kind === 'cancel' ? {} : sanitizeOrder(b.order) });
        audit('trade.validated', { kind, typ: r.challenge?.typ, order: summarizeOrder(b.order), orderId: b.orderId }, ip);
        return send(res, 200, r);
      }
      if (p === '/api/trade/execute' && m === 'POST') {
        if (b.confirm !== true) return fail(res, 400, 'Ausdrueckliche Bestaetigung fehlt');
        const r = await cd.txExecute(String(b.txId || ''), b.tan);
        audit('trade.executed', { kind: r.kind, orderId: r.result?.orderId, status: r.result?.orderStatus }, ip);
        return send(res, 200, r);
      }
      if (p === '/api/trade/quote' && m === 'POST') {
        const r = await cd.call('POST', '/brokerage/v3/quotes', { body: sanitizeOrder(b.order) });
        audit('trade.quote', { order: summarizeOrder(b.order), ok: r.ok }, ip);
        return relay(res, r);
      }
    } catch (e) {
      audit('trade.error', { path: p, error: e.message }, ip);
      return cdError(res, e);
    }
  }

  return fail(res, 404, 'Nicht gefunden');
}

// ---------------- Validierung ----------------
function validatePass(p) {
  p = String(p || '');
  if (p.length < 12) return 'Die Passphrase muss mindestens 12 Zeichen lang sein.';
  if (p.length > 256) return 'Passphrase zu lang.';
  if (new Set(p).size < 6) return 'Die Passphrase ist zu einfach.';
  return null;
}
function normCreds(c) {
  return { client_id: String(c.client_id).trim(), client_secret: String(c.client_secret).trim(), zugangsnummer: String(c.zugangsnummer).trim(), pin: String(c.pin).trim() };
}
function validateCreds(c) {
  if (!c) return 'Zugangsdaten fehlen.';
  for (const k of ['client_id', 'client_secret', 'zugangsnummer', 'pin']) if (!String(c[k] || '').trim()) return `Feld ${k} fehlt.`;
  if (!/^[0-9]{6,12}$/.test(String(c.zugangsnummer).trim())) return 'Zugangsnummer: nur Ziffern erwartet.';
  return null;
}
const ORDER_FIELDS = ['depotId', 'settlementAccountId', 'orderType', 'side', 'instrumentId', 'quoteId', 'quoteTicketId', 'venueId', 'quantity', 'limitExtension',
  'tradingRestriction', 'limit', 'triggerLimit', 'trailingLimitDistAbs', 'trailingLimitDistRel', 'validityType', 'validity', 'bestEx', 'version', 'subOrders', 'creationTimestamp'];
function sanitizeOrder(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 2) return {};
  const out = {};
  for (const k of ORDER_FIELDS) {
    if (o[k] === undefined || o[k] === null || o[k] === '') continue;
    if (k === 'subOrders') { if (Array.isArray(o[k])) out[k] = o[k].slice(0, 2).map((x) => sanitizeOrder(x, depth + 1)); continue; }
    out[k] = o[k];
  }
  return out;
}
function summarizeOrder(o) {
  if (!o) return undefined;
  return { side: o.side, type: o.orderType, instrument: o.instrumentId, qty: o.quantity?.value, limit: o.limit?.value };
}

// ---------------- Start ----------------
fs.mkdirSync(CFG.dataDir, { recursive: true });
ensureSetupToken();

const handler = (req, res) => {
  handle(req, res).catch((e) => {
    if (e instanceof HttpError) return fail(res, e.status, e.message);
    log('Unbehandelter Fehler:', e.stack || e);
    if (!res.headersSent) fail(res, 500, 'Interner Fehler');
  });
};

let server;
if (CFG.tls) {
  const certDir = path.join(CFG.dataDir, 'tls');
  server = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')), minVersion: 'TLSv1.2' }, handler);
} else {
  server = http.createServer(handler);
}
server.headersTimeout = 20000;
server.requestTimeout = 300000;
server.listen(CFG.port, '0.0.0.0', () => {
  log(`Finance Console${DEMO ? ' (DEMO-MODUS)' : ''} laeuft auf ${CFG.tls ? 'https' : 'http'}://0.0.0.0:${CFG.port}  | Handel: ${CFG.trading ? 'AKTIV' : 'aus'} | Auto-Lock: ${CFG.autoLockMin} min | Netze: ${CFG.allowed.join(', ')}`);
  audit('server.start', { trading: CFG.trading });
});

async function shutdown(sig) {
  log('Beende (' + sig + ')…');
  if (cd) { try { await cd.logout(); } catch {} }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
