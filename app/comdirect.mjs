// ============================================================
// comdirect REST API Client
// Login: Password-Flow -> Session -> TAN-Challenge -> Session-TAN -> cd_secondary
// Tokens liegen ausschliesslich im Arbeitsspeicher.
// ============================================================
import crypto from 'node:crypto';

const HOST = 'https://api.comdirect.de';
const API = HOST + '/api';
const OAUTH = HOST + '/oauth/token';
const REVOKE = HOST + '/oauth/revoke';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ComdirectError extends Error {
  constructor(message, { status, stage, body, messages } = {}) {
    super(message);
    this.status = status; this.stage = stage; this.body = body; this.messages = messages;
  }
}

function parseMessages(headers, json) {
  const out = [];
  try {
    const h = headers['x-http-response-info'];
    if (h) out.push(...(JSON.parse(h).messages || []));
  } catch { /* ignore */ }
  if (json && Array.isArray(json.messages)) out.push(...json.messages);
  // doppelte Meldungen entfernen
  const seen = new Set();
  return out.filter((m) => { const k = m.key + '|' + m.message; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((m) => ({ severity: m.severity, key: m.key, message: m.message }));
}

export function publicChallenge(c) {
  if (!c) return null;
  return {
    id: c.id,
    typ: c.typ,
    availableTypes: c.availableTypes || [],
    // P_TAN: Base64-PNG (photoTAN-Grafik), M_TAN: maskierte Handynummer
    challenge: c.typ === 'P_TAN' || c.typ === 'M_TAN' ? c.challenge : undefined,
  };
}

export class Comdirect {
  constructor(creds, { log = () => {}, audit = () => {}, onLogin = () => {} } = {}) {
    this.creds = creds;
    this.log = log;
    this.audit = audit;
    this.onLogin = onLogin;
    this.sessionId = crypto.randomBytes(16).toString('hex');
    this.lastReqId = 0;
    this.tok = null;            // { access, refresh, expiresAt, scopes }
    this.login = { phase: 'idle' };
    this.tanWaiter = null;      // { resolve, reject }
    this.abort = false;
    this.refreshing = null;
    this.tx = new Map();        // offene TAN-pflichtige Vorgaenge
  }

  // ---------- Grundlagen ----------
  requestInfo() {
    let id = Number(String(Date.now()).slice(-9));
    if (id <= this.lastReqId) id = this.lastReqId + 1;
    this.lastReqId = id;
    return JSON.stringify({ clientRequestId: { sessionId: this.sessionId, requestId: String(id).padStart(9, '0').slice(-9) } });
  }

  async oauth(form) {
    const r = await fetch(OAUTH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(30000),
    });
    const json = await r.json().catch(() => ({}));
    return { status: r.status, json };
  }

  async raw(method, path, { token, query, body, headers = {}, accept = 'application/json', binary = false } = {}) {
    const url = new URL(path.startsWith('http') ? path : API + path);
    if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    const h = {
      Accept: accept,
      Authorization: 'Bearer ' + token,
      'x-http-request-info': this.requestInfo(),
      ...headers,
    };
    const opts = { method, headers: h, signal: AbortSignal.timeout(45000) };
    if (body !== undefined && body !== null) {
      h['Content-Type'] = 'application/json';
      opts.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const r = await fetch(url, opts);
    const respHeaders = Object.fromEntries(r.headers.entries());
    const ct = r.headers.get('content-type') || '';
    let json = null, buf = null;
    if (binary && r.ok) buf = Buffer.from(await r.arrayBuffer());
    else if (ct.includes('json')) json = await r.json().catch(() => null);
    else await r.arrayBuffer().catch(() => null);
    return { status: r.status, ok: r.ok, headers: respHeaders, json, buf, contentType: ct, messages: parseMessages(respHeaders, json) };
  }

  // ---------- Login ----------
  get loggedIn() { return !!(this.tok && this.tok.expiresAt > Date.now()); }

  status() {
    return {
      loggedIn: this.loggedIn,
      expiresAt: this.tok?.expiresAt || null,
      scopes: this.tok?.scopes || [],
      login: { phase: this.login.phase, error: this.login.error, challenge: publicChallenge(this.login.challenge), startedAt: this.login.startedAt },
    };
  }

  startLogin() {
    if (['password', 'session', 'tan', 'activate', 'secondary'].includes(this.login.phase)) {
      throw new ComdirectError('Es laeuft bereits ein Login-Vorgang.');
    }
    this.abort = false;
    this.login = { phase: 'password', startedAt: Date.now() };
    this.doLogin().catch((e) => {
      this.login = { ...this.login, phase: 'error', error: e.message, challenge: null };
      this.audit('bank.login.failed', { stage: e.stage || this.login.phase, status: e.status, error: e.message });
      this.log('Login fehlgeschlagen: ' + e.message);
    });
  }

  submitTan(tan) {
    if (this.login.phase !== 'tan' || !this.tanWaiter) throw new ComdirectError('Es wird gerade keine TAN erwartet.');
    if (!/^[0-9A-Za-z]{4,12}$/.test(String(tan || ''))) throw new ComdirectError('Ungueltiges TAN-Format.');
    this.tanWaiter.resolve(String(tan));
  }

  cancelLogin() {
    this.abort = true;
    if (this.tanWaiter) this.tanWaiter.reject(new ComdirectError('Vom Benutzer abgebrochen', { stage: 'tan' }));
  }

  async pollPush(challenge, token, stage) {
    const href = challenge.link?.href;
    if (!href) throw new ComdirectError('Push-TAN ohne Polling-Link', { stage });
    const url = href.startsWith('http') ? href : (href.startsWith('/api') ? HOST + href : API + href);
    for (let i = 0; i < 60; i++) {
      if (this.abort) throw new ComdirectError('Vom Benutzer abgebrochen', { stage });
      await sleep(2500);
      const r = await this.raw('GET', url, { token });
      const st = r.json?.status || 'PENDING';
      if (st === 'AUTHENTICATED') return;
      if (st !== 'PENDING') throw new ComdirectError('Push-TAN nicht freigegeben (Status ' + st + ')', { stage, status: r.status });
    }
    throw new ComdirectError('Push-TAN nicht rechtzeitig bestaetigt (Timeout 150 s)', { stage });
  }

  async doLogin() {
    const c = this.creds;
    // 2.1 Password-Flow
    const a = await this.oauth({ client_id: c.client_id, client_secret: c.client_secret, grant_type: 'password', username: c.zugangsnummer, password: c.pin });
    if (a.status !== 200 || !a.json.access_token) {
      throw new ComdirectError('Anmeldung abgelehnt: ' + (a.json.error_description || a.json.error || 'HTTP ' + a.status), { stage: 'password', status: a.status });
    }
    const twofa = a.json.access_token;
    // 2.2 Session
    this.login.phase = 'session';
    const s = await this.raw('GET', '/session/clients/user/v1/sessions', { token: twofa });
    const sessions = Array.isArray(s.json) ? s.json : (s.json?.values || []);
    if (!s.ok || !sessions[0]?.identifier) throw new ComdirectError('Session konnte nicht abgerufen werden (HTTP ' + s.status + ')', { stage: 'session', status: s.status });
    const sid = sessions[0].identifier;
    this.sessionId = sid;
    // 2.3 Validierung -> TAN-Challenge
    const body = { identifier: sid, sessionTanActive: true, activated2FA: true };
    const v = await this.raw('POST', `/session/clients/user/v1/sessions/${sid}/validate`, { token: twofa, body });
    const hdr = v.headers['x-once-authentication-info'];
    if (!v.ok || !hdr) throw new ComdirectError('TAN-Challenge konnte nicht angefordert werden (HTTP ' + v.status + ')', { stage: 'validate', status: v.status });
    const challenge = JSON.parse(hdr);
    this.login.phase = 'tan';
    this.login.challenge = challenge;
    this.audit('bank.login.challenge', { typ: challenge.typ });
    let tan = '';
    if (challenge.typ === 'P_TAN_PUSH') {
      await this.pollPush(challenge, twofa, 'tan');
    } else if (challenge.typ !== 'TAN_FREI') {
      tan = await new Promise((resolve, reject) => {
        this.tanWaiter = { resolve, reject };
        setTimeout(() => reject(new ComdirectError('Keine TAN innerhalb von 5 Minuten eingegeben', { stage: 'tan' })), 5 * 60 * 1000);
      }).finally(() => { this.tanWaiter = null; });
    }
    // 2.4 Session-TAN aktivieren
    this.login.phase = 'activate';
    const act = await this.raw('PATCH', `/session/clients/user/v1/sessions/${sid}`, {
      token: twofa, body,
      headers: { 'x-once-authentication-info': JSON.stringify({ id: challenge.id }), 'x-once-authentication': tan },
    });
    if (!act.ok) throw new ComdirectError('Session-TAN-Aktivierung fehlgeschlagen (HTTP ' + act.status + ')', { stage: 'activate', status: act.status, messages: act.messages });
    // 2.5 cd_secondary
    this.login.phase = 'secondary';
    const b = await this.oauth({ client_id: c.client_id, client_secret: c.client_secret, grant_type: 'cd_secondary', token: twofa });
    if (b.status !== 200 || !b.json.access_token) throw new ComdirectError('Banking-Token nicht erhalten: ' + (b.json.error_description || b.json.error || b.status), { stage: 'secondary', status: b.status });
    this.setToken(b.json);
    this.login = { phase: 'done', finishedAt: Date.now() };
    this.audit('bank.login.ok', { scopes: this.tok.scopes });
    this.log('comdirect-Login erfolgreich, Scopes: ' + this.tok.scopes.join(' '));
    setTimeout(() => { try { this.onLogin(); } catch (e) { this.log('Automatik: ' + e.message); } }, 3000);
  }

  setToken(j) {
    this.tok = {
      access: j.access_token,
      refresh: j.refresh_token,
      expiresAt: Date.now() + (Number(j.expires_in) || 599) * 1000,
      scopes: String(j.scope || this.tok?.scopes?.join(' ') || '').split(' ').filter(Boolean),
    };
  }

  async refresh() {
    if (!this.tok?.refresh) throw new ComdirectError('Nicht angemeldet', { status: 401 });
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      const r = await this.oauth({ client_id: this.creds.client_id, client_secret: this.creds.client_secret, grant_type: 'refresh_token', refresh_token: this.tok.refresh });
      if (r.status !== 200 || !r.json.access_token) {
        this.tok = null;
        this.login = { phase: 'expired', error: 'Sitzung abgelaufen – bitte neu verbinden' };
        throw new ComdirectError('Token-Erneuerung fehlgeschlagen', { status: 401 });
      }
      this.setToken(r.json);
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async token() {
    if (!this.tok) throw new ComdirectError('Nicht mit comdirect verbunden', { status: 401 });
    if (this.tok.expiresAt - Date.now() < 90 * 1000) await this.refresh();
    return this.tok.access;
  }

  // Keep-Alive: vor Ablauf erneuern, damit die Session-TAN erhalten bleibt
  async keepAlive() {
    if (this.tok && this.tok.expiresAt - Date.now() < 150 * 1000) {
      try { await this.refresh(); } catch (e) { this.log('Keep-Alive: ' + e.message); }
    }
  }

  async logout() {
    const t = this.tok;
    this.tok = null;
    this.abort = true;
    this.tx.clear();
    if (this.tanWaiter) this.tanWaiter.reject(new ComdirectError('Abgemeldet'));
    this.login = { phase: 'idle' };
    if (t?.access) {
      try {
        await fetch(REVOKE, { method: 'DELETE', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Bearer ' + t.access }, signal: AbortSignal.timeout(10000) });
      } catch { /* egal */ }
    }
  }

  // ---------- Datenabruf ----------
  async call(method, path, opts = {}) {
    const token = await this.token();
    const r = await this.raw(method, path, { ...opts, token });
    if (r.status === 401) {
      this.tok = null;
      this.login = { phase: 'expired', error: 'Sitzung von comdirect beendet – bitte neu verbinden' };
    }
    return r;
  }

  // ---------- TAN-pflichtige Vorgaenge ----------
  // kind: create | change | cancel | quoteticket
  async txValidate(kind, { orderId, body }) {
    const id = orderId ? encodeURIComponent(orderId) : null;
    const map = {
      create: ['POST', '/brokerage/v3/orders/validation', body],
      change: ['POST', `/brokerage/v3/orders/${id}/validation`, body],
      cancel: ['POST', `/brokerage/v3/orders/${id}/validation`, {}],
      quoteticket: ['POST', '/brokerage/v3/quoteticket', body],
    };
    if (!map[kind] || ((kind === 'change' || kind === 'cancel') && !id)) throw new ComdirectError('Unbekannter Vorgang');
    const [m, p, b] = map[kind];
    const r = await this.call(m, p, { body: b });
    if (!r.ok) throw new ComdirectError('Validierung abgelehnt (HTTP ' + r.status + ')', { status: r.status, messages: r.messages, body: r.json });
    const hdr = r.headers['x-once-authentication-info'];
    const challenge = hdr ? JSON.parse(hdr) : null;
    const txId = crypto.randomBytes(12).toString('hex');
    this.tx.set(txId, { kind, orderId, body: b, challenge, validation: r.json, created: Date.now() });
    for (const [k, t] of this.tx) if (Date.now() - t.created > 10 * 60 * 1000) this.tx.delete(k);
    return { txId, challenge: publicChallenge(challenge), validation: r.json, messages: r.messages };
  }

  async txExecute(txId, tan) {
    const t = this.tx.get(txId);
    if (!t) throw new ComdirectError('Vorgang unbekannt oder abgelaufen');
    if (Date.now() - t.created > 10 * 60 * 1000) { this.tx.delete(txId); throw new ComdirectError('Vorgang abgelaufen'); }
    const c = t.challenge;
    const headers = {};
    if (c) {
      headers['x-once-authentication-info'] = JSON.stringify({ id: c.id });
      if (c.typ === 'P_TAN_PUSH') {
        this.abort = false;
        await this.pollPush(c, await this.token(), 'tx');
        headers['x-once-authentication'] = '';
      } else if (c.typ !== 'TAN_FREI') {
        if (!/^[0-9A-Za-z]{4,12}$/.test(String(tan || ''))) throw new ComdirectError('Bitte eine gueltige TAN eingeben');
        headers['x-once-authentication'] = String(tan);
      }
    }
    this.tx.delete(txId); // eine Challenge nie zweimal verwenden
    const id = t.orderId ? encodeURIComponent(t.orderId) : null;
    let r;
    if (t.kind === 'create') r = await this.call('POST', '/brokerage/v3/orders', { body: t.body, headers });
    else if (t.kind === 'change') r = await this.call('PATCH', `/brokerage/v3/orders/${id}`, { body: t.body, headers });
    else if (t.kind === 'cancel') r = await this.call('DELETE', `/brokerage/v3/orders/${id}`, { headers });
    else if (t.kind === 'quoteticket') {
      const ticket = t.validation?.quoteTicketId;
      if (!ticket) throw new ComdirectError('Keine quoteTicketId erhalten');
      r = await this.call('PATCH', `/brokerage/v3/quoteticket/${encodeURIComponent(ticket)}`, { headers });
      if (r.ok) r.json = { ...(r.json || {}), quoteTicketId: ticket };
    }
    if (!r.ok) throw new ComdirectError('Ausfuehrung abgelehnt (HTTP ' + r.status + ')', { status: r.status, messages: r.messages, body: r.json });
    return { ok: true, kind: t.kind, result: r.json, messages: r.messages };
  }
}
