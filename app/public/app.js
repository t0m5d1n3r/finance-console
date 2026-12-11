// Finance Console – Frontend (Vanilla JS, kein Build, keine externen Ressourcen)
import { PRESETS, presetRange, iso, COLS, toCsv, categorize, counterparty, purpose, summarize, recurring, DEFAULT_RULES, docType, setOwnIbans, isOther, suggestKeyword, classify, HEURISTIC_CATS, UMBUCHUNG, recKey } from './shared.mjs';
import * as I from './insights.mjs';
const $app = document.getElementById('app');
const S = { st: null, csrf: null, page: 'dashboard', cache: {}, poll: null };

// ---------- DOM-Helfer (nie innerHTML mit Fremddaten) ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const svgNS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs, ...kids) {
  const e = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  kids.flat().forEach((c) => c && e.append(c));
  return e;
}
const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
function toast(msg, err) { const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg); document.getElementById('toasts').append(t); setTimeout(() => t.remove(), err ? 7000 : 3500); }

// ---------- Formatierung ----------
const amt = (a) => (a && a.value != null ? Number(a.value) : null);
const unit = (a) => a?.unit || 'EUR';
function money(a, opts = {}) {
  if (!a || a.value == null) return '–';
  const u = unit(a);
  const n = Number(a.value);
  const cur = /^[A-Z]{3}$/.test(u) && !['XXX', 'XXC', 'XXM', 'XXP', 'XXU'].includes(u);
  if (!cur) return n.toLocaleString('de-DE', { maximumFractionDigits: 4 }) + (u === 'XXX' ? ' Stk.' : u === 'XXC' ? ' %' : '');
  return n.toLocaleString('de-DE', { style: 'currency', currency: u, ...opts });
}
const num = (n, d = 2) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (n) => (n == null || isNaN(n) ? '–' : (n >= 0 ? '+' : '') + num(n) + ' %');
const sgn = (n) => (n == null ? '' : n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const dstr = (d) => { const s = typeof d === 'string' ? d : d?.date || d?.dateTime || ''; return s.slice(0, 10); };
const dfmt = (d) => { const s = dstr(d); return s ? s.split('-').reverse().join('.') : '–'; };
const ts = (t) => { const s = typeof t === 'string' ? t : t?.timestamp || ''; return s ? new Date(s.replace(',', '.').replace(/(\.\d{3})\d*/, '$1').replace(/([+-]\d\d)$/, '$1:00')).toLocaleString('de-DE') : '–'; };

// ---------- API ----------
async function api(method, path, body, opts = {}) {
  const r = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(S.csrf ? { 'X-CSRF-Token': S.csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (opts.raw) return r;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && j.locked) { await boot(); }
    if (r.status === 401 && j.reconnect) { await refreshState(); render(); }
    const e = new Error(j.error || 'HTTP ' + r.status);
    e.status = r.status; e.data = j; e.msgs = j.messages;
    throw e;
  }
  return j;
}
const get = async (path, q) => { const u = q ? path + '?' + new URLSearchParams(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '' && v != null))) : path; return (await api('GET', u)).data; };
async function refreshState() {
  S.st = await api('GET', '/api/state'); S.csrf = S.st.csrf || S.csrf;
  // neue Version auf dem Server -> Seite einmal neu laden, damit die neue Oberflaeche aktiv wird
  if (S.st.build) { if (S.build && S.build !== S.st.build) location.reload(); S.build ||= S.st.build; }
}
const errMsg = (e) => [e.message, ...(e.msgs || []).filter((m) => m.severity === 'ERROR').map((m) => m.message)].filter((x, i, a) => a.indexOf(x) === i).join(' – ');

// ---------- Boot ----------
async function boot() {
  try { await refreshState(); } catch (e) { clear($app).append(h('div', { class: 'center' }, h('div', { class: 'card auth' }, h('h2', {}, 'Server nicht erreichbar'), h('p', { class: 'muted' }, e.message)))); return; }
  render();
}
function render() {
  if (!S.st.setup) return viewSetup();
  if (!S.st.unlocked) return viewUnlock();
  viewShell();
}
setInterval(async () => { if (S.st?.unlocked) { try { await refreshState(); if (!S.st.unlocked) render(); else updateStatus(); } catch {} } }, 15000);
['click', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { const n = Date.now(); if (S.st?.unlocked && n - (S.lastPing || 0) > 60000) { S.lastPing = n; api('GET', '/api/ping').catch(() => {}); } }, { passive: true }));

// ---------- Ersteinrichtung ----------
function viewSetup() {
  const f = {};
  const inp = (k, label, type = 'text', hint) => h('div', { class: 'field' }, h('label', { for: 'f-' + k }, label), (f[k] = h('input', { id: 'f-' + k, type, autocomplete: 'off', spellcheck: 'false' })), hint && h('span', { class: 'small muted' }, hint));
  const msg = h('div');
  const go = async (ev) => {
    ev.preventDefault(); clear(msg);
    if (f.pass.value !== f.pass2.value) return msg.append(h('div', { class: 'alert err' }, 'Die beiden Passphrasen stimmen nicht überein.'));
    try {
      await api('POST', '/api/setup', { setupToken: f.token.value.trim(), passphrase: f.pass.value, credentials: S.st.demo ? {} : { client_id: f.cid.value, client_secret: f.sec.value, zugangsnummer: f.zn.value, pin: f.pin.value } });
      ['cid', 'sec', 'zn', 'pin', 'pass', 'pass2'].forEach((k) => f[k] && (f[k].value = ''));
      toast('Tresor angelegt'); await refreshState(); render();
    } catch (e) { msg.append(h('div', { class: 'alert err' }, errMsg(e))); }
  };
  clear($app).append(h('div', { class: 'center' }, h('form', { class: 'card auth', onsubmit: go },
    h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), 'Finance Console'),
    h('h1', {}, 'Ersteinrichtung'),
    h('p', { class: 'muted' }, 'Deine Zugangsdaten werden einmalig eingegeben und sofort mit AES-256-GCM verschlüsselt auf dem Server abgelegt. Der Schlüssel entsteht aus deiner Passphrase – sie wird nirgends gespeichert.'),
    h('div', { class: 'alert info small' }, 'Den Einrichtungs-Code findest du im Container-Log (', h('code', {}, 'docker logs finance-console'), ') oder in ', h('code', {}, 'data/setup-token'), '.'),
    inp('token', 'Einrichtungs-Code'),
    S.st.demo ? h('div', { class: 'alert warn small' }, 'Demo-Modus: Es werden keine Bank-Zugangsdaten benötigt, alle Konten und Umsätze sind erfunden.') : [
      h('h3', {}, 'comdirect API-Zugang'),
      inp('cid', 'Client-ID', 'text', 'aus dem comdirect Entwicklerportal'),
      inp('sec', 'Client-Secret', 'password'),
      inp('zn', 'Zugangsnummer', 'text'),
      inp('pin', 'PIN', 'password')],
    h('h3', {}, 'Master-Passphrase'),
    inp('pass', 'Passphrase (mind. 12 Zeichen)', 'password', 'Merke sie dir gut: ohne sie sind die Daten nicht wiederherstellbar.'),
    inp('pass2', 'Passphrase wiederholen', 'password'),
    msg,
    h('button', { class: 'btn primary', type: 'submit' }, 'Tresor anlegen'))));
}

// ---------- Entsperren ----------
function viewUnlock() {
  const msg = h('div');
  const multi = S.st.multiUser;
  const user = h('input', { type: 'text', id: 'pu', autocomplete: 'username', spellcheck: 'false', placeholder: 'leer lassen = Besitzer', value: localStorage.getItem('cdUser') || '' });
  const pass = h('input', { type: 'password', id: 'pp', autocomplete: 'current-password' });
  const np1 = h('input', { type: 'password', id: 'np1', autocomplete: 'new-password' });
  const np2 = h('input', { type: 'password', id: 'np2', autocomplete: 'new-password' });
  const newBox = h('div', { hidden: true }, h('div', { class: 'alert info small' }, 'Erste Anmeldung: Lege jetzt deine eigene Passphrase fest (mind. 12 Zeichen). Der Einladungs-Code ist danach ungültig.'),
    h('div', { class: 'field' }, h('label', { for: 'np1' }, 'Neue Passphrase'), np1), h('div', { class: 'field' }, h('label', { for: 'np2' }, 'Neue Passphrase wiederholen'), np2));
  const label = h('label', { for: 'pp' }, multi ? 'Passphrase bzw. Einladungs-Code' : 'Master-Passphrase');
  const go = async (ev) => {
    ev.preventDefault(); clear(msg);
    const body = { user: multi ? user.value.trim() : '', passphrase: pass.value };
    if (!newBox.hidden) {
      if (np1.value !== np2.value) return msg.append(h('div', { class: 'alert err' }, 'Die beiden neuen Passphrasen stimmen nicht überein.'));
      body.newPassphrase = np1.value;
    }
    try {
      const r = await api('POST', '/api/unlock', body);
      [pass, np1, np2].forEach((x) => (x.value = ''));
      if (body.user) localStorage.setItem('cdUser', body.user); else localStorage.removeItem('cdUser');
      S.csrf = r.csrf; await refreshState(); render();
    } catch (e) {
      if (e.data?.needPassphrase) { newBox.hidden = false; if (e.status === 428) { np1.focus(); return; } }
      msg.append(h('div', { class: 'alert err' }, e.message)); (newBox.hidden ? pass : np1).select();
    }
  };
  clear($app).append(h('div', { class: 'center' }, h('form', { class: 'card auth', onsubmit: go },
    h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), 'Finance Console'),
    h('h1', {}, multi ? 'Anmelden' : 'Tresor entsperren'),
    multi ? h('div', { class: 'field' }, h('label', { for: 'pu' }, 'Benutzer'), user) : null,
    h('div', { class: 'field' }, label, pass),
    newBox,
    msg,
    h('button', { class: 'btn primary', type: 'submit' }, multi ? 'Anmelden' : 'Entsperren'))));
  (multi && !user.value ? user : pass).focus();
}
const role = () => S.st?.user?.role;
const isOwner = () => role() === 'owner';
const canRules = () => role() === 'owner' || role() === 'member';

// ---------- Shell ----------
const NAV = [
  ['dashboard', 'Übersicht', '◧'], ['konten', 'Konten', '€'], ['analyse', 'Analyse', '▤'], ['planung', 'Planung', '◎'], ['depot', 'Depot', '◔'], ['orders', 'Orders', '≡'],
  ['handel', 'Handel', '⇄'], ['post', 'Postbox', '✉'], ['steuern', 'Steuern', '§'], ['export', 'Export', '⇩'], ['automatik', 'Automatik', '⟳'], ['sicherheit', 'Sicherheit', '⚿'], ['api', 'API', '{ }'],
];
function viewShell() {
  const main = h('main', { class: 'main', id: 'main' });
  const items = NAV.filter(([id]) => id !== 'handel' || isOwner());
  if (!items.some(([id]) => id === S.page)) S.page = 'dashboard';
  const nav = h('nav', { class: 'nav' }, items.map(([id, label, ic]) => h('button', { 'data-p': id, 'aria-current': S.page === id ? 'page' : null, onclick: () => go(id) }, h('span', { 'aria-hidden': 'true' }, ic), label)));
  const u = S.st.user;
  clear($app).append(h('div', { class: 'shell' },
    h('aside', { class: 'side' }, h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), 'Finance Console'), nav, h('div', { class: 'spacer' }),
      h('div', { class: 'sidefoot' },
        u && S.st.multiUser ? h('div', { class: 'small muted whoami' }, '👤 ', u.role === 'owner' ? 'Besitzer' : u.name, u.role !== 'owner' ? ' · ' + u.roleText : '') : null,
        h('button', { class: 'btn', onclick: lockNow, title: isOwner() ? 'Meldet alle Benutzer ab und schließt den Tresor' : 'Nur dich abmelden' }, isOwner() ? '🔒 Sperren' : '⎋ Abmelden'))),
    main));
  go(S.page);
}
function go(p) {
  S.page = p; S.cache = p === 'dashboard' ? {} : S.cache;
  document.querySelectorAll('.nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.p === p ? 'page' : 'false'));
  const main = document.getElementById('main'); clear(main);
  main.append(topbar());
  const body = h('div', { id: 'body' }); main.append(body);
  const view = { dashboard: pDashboard, konten: pKonten, analyse: pAnalyse, depot: pDepot, orders: pOrders, handel: isOwner() ? pHandel : pDashboard, post: pPost, export: pExport, sicherheit: pSicherheit, api: pApi, planung: pPlanung, steuern: pSteuern, automatik: pAutomatik }[p];
  guarded(body, view);
}
function topbar() {
  const b = S.st.bank;
  return h('div', { class: 'topbar', id: 'topbar' }, h('h1', {}, NAV.find((n) => n[0] === S.page)[1]),
    h('div', { class: 'row' }, h('div', { class: 'row', id: 'status' }, statusPills()),
      h('button', { class: 'pill themebtn', onclick: designModal, title: 'Design: Farbthema und Hell/Dunkel', 'aria-label': 'Design wählen' }, '🎨 Design')));
}
// ---------- Design (Theme + Hell/Dunkel, pro Browser gespeichert) ----------
function designModal() {
  const T = window.cdTheme; if (!T) return;
  const bg = h('div', { class: 'modal-bg' });
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { bg.remove(); document.removeEventListener('keydown', esc); };
  const body = h('div');
  const render = () => {
    const cur = T.get();
    const seg = h('div', { class: 'modeseg', role: 'group', 'aria-label': 'Hell oder dunkel' },
      [['auto', '◐ Automatisch'], ['light', '☀ Hell'], ['dark', '☾ Dunkel']].map(([m, l]) => h('button', { 'aria-pressed': String(cur.mode === m), onclick: () => { T.set(null, m); render(); } }, l)));
    const tile = ([id, label]) => h('button', { class: 'themetile', 'data-theme': id, 'data-mode': cur.resolved, 'aria-pressed': String(cur.theme === id), title: label, onclick: () => { T.set(id); render(); } },
      h('div', { class: 'tp' },
        h('div', { class: 'ts' }, h('i'), h('i'), h('i'), h('i')),
        h('div', { class: 'tm' }, h('b'), h('div', { class: 'tdots' }, ...[0, 1, 2, 3, 4].map((i) => h('i', { class: 'pal' + i }))))),
      h('div', { class: 'tn' }, label));
    const styles = h('div', { class: 'stylegrid', role: 'group', 'aria-label': 'Stil' },
      h('button', { class: 'stylebtn', 'aria-pressed': String(cur.style === 'auto'), onclick: () => { T.set(null, null, 'auto'); render(); } }, 'Passend', h('small', {}, 'zum Farbthema')),
      ...T.STYLES.map(([id, label, sub]) => h('button', { class: 'stylebtn', 'aria-pressed': String(cur.style === id), onclick: () => { T.set(null, null, id); render(); } }, label, h('small', {}, sub))));
    clear(body).append(
      h('div', { class: 'row between wrap' }, seg, h('span', { class: 'small muted' }, cur.mode === 'auto' ? 'folgt dem Gerät (jetzt ' + (cur.resolved === 'dark' ? 'dunkel' : 'hell') + ')' : '')),
      h('h3', { class: 'themegroup' }, 'Moderne Designs'),
      h('div', { class: 'themegrid' }, T.THEMES.filter((x) => x[2] === 'modern').map(tile)),
      h('h3', { class: 'themegroup' }, 'Klassische Farbthemes'),
      h('div', { class: 'themegrid' }, T.THEMES.filter((x) => x[2] !== 'modern').map(tile)),
      h('h3', { class: 'themegroup' }, 'Stil (Ecken, Schatten, Rahmen, Schrift)'),
      h('p', { class: 'small muted' }, 'Unabhängig von den Farben. „Passend“ nimmt den Stil, der zum Farbthema gehört (jetzt: ' + (T.STYLES.find((x) => x[0] === cur.resolvedStyle)?.[1] || '') + ').'),
      styles,
      h('p', { class: 'small muted' }, 'Gilt sofort und wird nur in diesem Browser gespeichert – jedes Gerät und jeder Benutzer kann ein eigenes Design haben.'));
    body.querySelector('[aria-pressed=true]')?.focus();
  };
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.addEventListener('keydown', esc);
  bg.append(h('div', { class: 'modal wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Design' },
    h('div', { class: 'row between' }, h('h2', {}, 'Design'), h('button', { class: 'btn', onclick: close }, 'Schließen')), body));
  document.body.append(bg);
  render();
}
function statusPills() {
  const b = S.st.bank; const left = S.st.lockAt ? Math.max(0, Math.round((S.st.lockAt - Date.now()) / 60000)) : null;
  return [
    h('span', { class: 'pill' }, h('span', { class: 'dot ' + (b?.loggedIn ? 'ok' : b?.login?.phase === 'tan' ? 'wait' : 'bad') }), b?.loggedIn ? 'comdirect verbunden' : 'nicht verbunden'),
    S.st.demo ? h('span', { class: 'pill', title: 'Synthetische Beispieldaten, keine echte Bankverbindung' }, h('span', { class: 'dot wait' }), 'Demo-Modus') : null,
    S.st.tradingEnabled ? h('span', { class: 'pill' }, h('span', { class: 'dot wait' }), 'Handel aktiv') : null,
    left != null ? h('span', { class: 'pill muted' }, 'Auto-Sperre in ' + left + ' min') : null,
  ];
}
function updateStatus() { const s = document.getElementById('status'); if (s) clear(s).append(...statusPills().filter(Boolean)); }
async function lockNow() { try { await api('POST', '/api/lock', {}); } catch {} S.csrf = null; await refreshState(); render(); }

// Zeigt Verbindungsansicht, solange nicht angemeldet
async function guarded(body, view) {
  if (S.page === 'sicherheit' || S.page === 'automatik') { try { return await view(body); } catch (e) { clear(body).append(h('div', { class: 'alert err' }, 'Fehler: ' + errMsg(e))); return; } }
  if (!S.st.bank?.loggedIn) return connectView(body, () => guarded(body, view));
  clear(body).append(h('div', { class: 'empty' }, h('span', { class: 'spinner' })));
  try { await view(body); } catch (e) {
    if (e.data?.reconnect) return connectView(body, () => guarded(body, view));
    clear(body).append(h('div', { class: 'alert err' }, 'Fehler: ' + errMsg(e)));
  }
}

// ---------- Verbindung / Push-TAN ----------
function connectView(body, onDone) {
  clear(body);
  const box = h('div', { class: 'card', id: 'conn' }); body.append(box);
  const put = (...k) => box.append(...k.filter((x) => x != null && x !== false));
  const draw = () => {
    clear(box);
    const l = S.st.bank?.login || { phase: 'idle' };
    if (S.st.bank?.loggedIn) { clearInterval(S.poll); onDone(); return; }
    if (['password', 'session', 'activate', 'secondary'].includes(l.phase)) return put(h('p', {}, h('span', { class: 'spinner' }), ' Verbinde mit comdirect …'));
    if (l.phase === 'tan') {
      const c = l.challenge || {};
      if (c.typ === 'P_TAN_PUSH') return put(h('h2', {}, 'Bitte in der comdirect photoTAN-/Push-App bestätigen'), h('p', { class: 'muted' }, 'Öffne die Benachrichtigung auf deinem Handy und gib die Anmeldung frei. Diese Seite aktualisiert sich automatisch.'), h('p', {}, h('span', { class: 'spinner' }), ' Warte auf Freigabe …'), h('button', { class: 'btn', onclick: () => api('POST', '/api/bank/cancel', {}) }, 'Abbrechen'));
      const t = h('input', { inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: 'TAN', maxlength: 12 });
      return put(h('h2', {}, c.typ === 'M_TAN' ? 'mobile TAN eingeben' : 'photoTAN eingeben'),
        c.typ === 'M_TAN' ? h('p', { class: 'muted' }, 'SMS an ' + (c.challenge || '')) : (c.challenge ? h('img', { class: 'tanimg', alt: 'photoTAN-Grafik', src: 'data:image/png;base64,' + c.challenge }) : null),
        h('form', { class: 'row', onsubmit: async (ev) => { ev.preventDefault(); try { await api('POST', '/api/bank/tan', { tan: t.value }); } catch (e) { toast(e.message, true); } } }, t, h('button', { class: 'btn primary', type: 'submit' }, 'Bestätigen')));
    }
    const left = S.st.bankLoginsLeft;
    put(h('h2', {}, 'Mit comdirect verbinden'),
      (l.phase === 'error' || l.phase === 'expired') ? h('div', { class: 'alert err' }, l.error) : null,
      h('p', { class: 'muted' }, 'Es wird ein einziger Login mit Push-TAN gestartet. Die Zugangsdaten verlassen den Tresor nur Richtung api.comdirect.de.'),
      h('div', { class: 'alert warn small' }, 'Schutz vor Sperre: maximal 3 Verbindungsversuche pro 30 Minuten (noch ' + (left ?? 3) + ').'),
      h('button', { class: 'btn primary', onclick: async () => { try { await api('POST', '/api/bank/login', {}); await refreshState(); draw(); } catch (e) { toast(e.message, true); } } }, 'Verbinden'));
  };
  draw();
  clearInterval(S.poll);
  S.poll = setInterval(async () => { if (!document.getElementById('conn')) return clearInterval(S.poll); try { await refreshState(); updateStatus(); draw(); } catch {} }, 2000);
}

// ---------- Daten laden (mit Cache pro Seite) ----------
const cached = async (key, fn) => (S.cache[key] ||= await fn());
const loadAccounts = () => cached('acc', async () => { const j = await get('/api/cd/accounts'); setOwnIbans((j.values || []).map((a) => a.account?.iban)); return j; });
const loadDepots = () => cached('dep', () => get('/api/cd/depots'));
const loadPositions = (id) => cached('pos' + id, () => get(`/api/cd/depots/${id}/positions`, { 'with-attr': 'instrument' }));
const loadBalances = () => cached('bal', () => get('/api/cd/reports/balances').catch(() => null));
const loadRules = async () => (S.rules ||= (S.settings = await get('/api/settings')).rules || DEFAULT_RULES);
const loadSettings = async () => (S.settings ||= await get('/api/settings'));
const loadNotes = async () => (S.notes ||= await get('/api/notes'));
async function saveSettings(patch) {
  const r = await api('PUT', '/api/settings', patch);
  S.settings = r.data; S.rules = null;
  return r.data;
}
/** Alle Konten: gebuchte (+ optional vorgemerkte) Umsaetze im Zeitraum, mit Kontozuordnung. */
async function allTx(from, to, state = 'BOOKED', only) {
  const acc = (await loadAccounts()).values || [];
  const key = `all|${from}|${to}|${state}|${only || ''}`;
  return cached(key, async () => {
    const out = [];
    for (const a of acc.filter((x) => !only || x.accountId === only)) out.push(...(await rangeTx('accounts', a.accountId, { from, to }, state)).map((t) => ({ ...t, _acc: a.accountId })));
    return out;
  });
}
const firstOfMonth = (monthsBack) => I.addMonths(iso(new Date()).slice(0, 7), -monthsBack) + '-01';

// ---------- Notizen & Tags ----------
function noteView(key) {
  const n = S.notes?.[key]; if (!n) return null;
  return h('div', { class: 'note small' }, n.n ? h('span', { class: 'muted' }, '✎ ' + n.n + ' ') : null, (n.t || []).map((x) => h('span', { class: 'tag tagc' }, '#' + x)));
}
function editNote(tr, t, redraw) {
  if (tr.nextSibling?.classList?.contains('noteedit')) { tr.nextSibling.remove(); return; }
  const n = S.notes?.[t._key] || {};
  const note = h('input', { value: n.n || '', placeholder: 'Notiz, z. B. „Geschenk Oma“', maxlength: 500 });
  const tags = h('input', { value: (n.t || []).join(', '), placeholder: 'Tags, kommagetrennt, z. B. urlaub-2026, steuer', maxlength: 250, list: 'taglist' });
  const known = [...new Set(Object.values(S.notes || {}).flatMap((x) => x.t || []))].sort();
  const save = async (clearIt) => {
    try {
      const r = await api('PUT', '/api/notes', { key: t._key, n: clearIt ? '' : note.value, t: clearIt ? [] : tags.value });
      if (r.data) S.notes[t._key] = r.data; else delete S.notes[t._key];
      const x = S.notes[t._key]; t._text = t._base + ' ' + [x?.n, ...(x?.t || []).map((y) => '#' + y)].join(' ').toLowerCase();
      toast(clearIt ? 'Notiz entfernt' : 'Gespeichert'); redraw();
    } catch (e) { toast(errMsg(e), true); }
  };
  const row = h('tr', { class: 'noteedit' }, h('td', { colspan: 5 }, h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); save(false); } },
    note, tags, h('datalist', { id: 'taglist' }, known.map((k) => h('option', { value: k }))),
    h('button', { class: 'btn primary', type: 'submit' }, 'Speichern'), n.n || n.t?.length ? h('button', { class: 'btn', type: 'button', onclick: () => save(true) }, 'Entfernen') : null)));
  tr.after(row); note.focus();
}
const rangeTx = (kind, id, r, state) => get(`/api/range/${kind}/${id}/transactions`, { from: r.from, to: r.to, state }).then((d) => d.values || []);

// ---------- Zeitraum-Auswahl ----------
function periodPicker(initial = '90d', onChange) {
  const sel = h('select', { 'aria-label': 'Zeitraum' }, PRESETS.map(([k, l]) => h('option', { value: k, selected: k === initial }, l)));
  const from = h('input', { type: 'date', 'aria-label': 'Von' }), to = h('input', { type: 'date', 'aria-label': 'Bis' });
  const apply = () => { const r = presetRange(sel.value); if (r) { from.value = r.from; to.value = r.to; } };
  sel.addEventListener('change', () => { apply(); if (sel.value !== 'custom') onChange && onChange(); });
  [from, to].forEach((i) => i.addEventListener('change', () => { sel.value = 'custom'; if (from.value && to.value) onChange && onChange(); }));
  apply();
  return { el: h('div', { class: 'row period' }, sel, from, h('span', { class: 'muted' }, '–'), to), get: () => ({ from: from.value || null, to: to.value || null }), set: (f, t) => { sel.value = 'custom'; from.value = f; to.value = t; }, label: () => `${dfmt(from.value)} – ${dfmt(to.value)}` };
}

// ---------- Downloads ----------
function download(data, name, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const csvDownload = (cols, rows, name) => download(toCsv(cols, rows, 'de'), name + '.csv', 'text/csv;charset=utf-8');

// ---------- Diagramme (SVG, CSP-konform) ----------
const kfmt = (v) => (Math.abs(v) >= 1000 ? num(v / 1000, 1) + ' T' : num(v, 0));
function barChart(months) {
  const W = 640, H = 220, P = { l: 52, r: 8, t: 10, b: 28 };
  const max = Math.max(1, ...months.map((m) => Math.max(m.in, -m.out)));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Einnahmen und Ausgaben pro Monat' });
  const y = (v) => P.t + (1 - v / max) * (H - P.t - P.b);
  for (let i = 0; i <= 4; i++) { const v = (max * i) / 4; svg.append(sv('line', { x1: P.l, x2: W - P.r, y1: y(v), y2: y(v), class: 'grid' }), sv('text', { x: P.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'ax' }, document.createTextNode(kfmt(v)))); }
  const bw = (W - P.l - P.r) / Math.max(1, months.length);
  months.forEach((m, i) => {
    const x = P.l + i * bw, w = Math.max(2, bw / 2 - 3);
    svg.append(sv('rect', { x: x + 2, y: y(m.in), width: w, height: Math.max(0, H - P.b - y(m.in)), class: 'b-in' }, sv('title', {}, document.createTextNode(`${m.month} Eingänge ${num(m.in)} €`))));
    svg.append(sv('rect', { x: x + 2 + w + 2, y: y(-m.out), width: w, height: Math.max(0, H - P.b - y(-m.out)), class: 'b-out' }, sv('title', {}, document.createTextNode(`${m.month} Ausgaben ${num(-m.out)} €`))));
    if (months.length <= 14 || i % Math.ceil(months.length / 12) === 0) svg.append(sv('text', { x: x + bw / 2, y: H - 8, 'text-anchor': 'middle', class: 'ax' }, document.createTextNode(m.month.slice(5) + '/' + m.month.slice(2, 4))));
  });
  return svg;
}
function lineChart(points, label) {
  if (points.length < 2) return h('div', { class: 'empty small' }, 'Noch zu wenige Datenpunkte für einen Verlauf.');
  const W = 640, H = 200, P = { l: 58, r: 10, t: 10, b: 26 };
  const xs = points.map((p) => Date.parse(p.x)), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs); let y0 = Math.min(...ys), y1 = Math.max(...ys); if (y0 === y1) { y0 -= 1; y1 += 1; }
  const X = (v) => P.l + ((v - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r), Y = (v) => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': label });
  for (let i = 0; i <= 4; i++) { const v = y0 + ((y1 - y0) * i) / 4; svg.append(sv('line', { x1: P.l, x2: W - P.r, y1: Y(v), y2: Y(v), class: 'grid' }), sv('text', { x: P.l - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'ax' }, document.createTextNode(kfmt(v)))); }
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(Date.parse(p.x)).toFixed(1)} ${Y(p.y).toFixed(1)}`).join('');
  svg.append(sv('path', { d: `${d}L${X(x1).toFixed(1)} ${H - P.b}L${X(x0).toFixed(1)} ${H - P.b}Z`, class: 'area' }), sv('path', { d, class: 'line' }));
  [points[0], points[points.length - 1]].forEach((p, i) => svg.append(sv('text', { x: i ? W - P.r : P.l, y: H - 6, 'text-anchor': i ? 'end' : 'start', class: 'ax' }, document.createTextNode(dfmt(p.x)))));
  const last = points[points.length - 1]; svg.append(sv('circle', { cx: X(Date.parse(last.x)), cy: Y(last.y), r: 4, class: 'dotp' }, sv('title', {}, document.createTextNode(`${dfmt(last.x)}: ${num(last.y)} €`))));
  return svg;
}
function hbars(items, total) {
  return h('div', { class: 'hbars' }, items.map((it) => {
    const i = h('i'); i.style.width = Math.max(1, Math.min(100, (Math.abs(it.v) / (total || 1)) * 100)) + '%';
    return h('div', { class: 'hb' + (it.onclick ? ' click' : ''), onclick: it.onclick }, h('div', { class: 'row between' }, h('span', {}, it.label), h('span', { class: 'num ' + (it.cls || '') }, it.text)), h('div', { class: 'bar' + (it.neg ? ' neg' : '') }, i));
  }));
}

function kpi(label, value, sub, cls) { return h('div', { class: 'card kpi' }, h('div', { class: 'label' }, label), h('div', { class: 'value num ' + (cls || '') }, value), sub ? h('div', { class: 'sub ' + (cls || 'muted') }, sub) : null); }

// ---------- Übersicht ----------
async function pDashboard(body) {
  const [acc, deps, bal] = await Promise.all([loadAccounts(), loadDepots().catch(() => ({ values: [] })), loadBalances()]);
  const accounts = acc.values || [];
  const cash = accounts.reduce((s, a) => s + (amt(a.balanceEUR) ?? amt(a.balance) ?? 0), 0);
  const depots = deps.values || deps || [];
  let depotVal = 0, depotBuy = 0, depotDay = 0; const allPos = [];
  for (const d of depots) {
    const pos = await loadPositions(d.depotId).catch(() => ({ values: [], aggregated: null }));
    for (const p of pos.values || []) { allPos.push({ ...p, _depot: d }); depotVal += amt(p.currentValue) || 0; depotBuy += amt(p.purchaseValue) || 0; depotDay += amt(p.profitLossPrevDayAbs) || 0; }
  }
  const pl = depotVal - depotBuy;
  // Tageswert fuer den Vermoegensverlauf speichern (verschluesselt auf dem Server)
  const hist = await api('POST', '/api/history', { cash, depot: depotVal }).then((r) => r.data).catch(() => []);
  const histCard = h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, 'Vermögensverlauf'), h('span', { class: 'small muted' }, 'ein Wert pro Tag, beim Öffnen der Übersicht')),
    lineChart(hist.map((x) => ({ x: x.d, y: (x.cash || 0) + (x.depot || 0) })), 'Vermögensverlauf'));
  clear(body).append(
    h('div', { class: 'grid g3' },
      kpi('Gesamtvermögen', money({ value: cash + depotVal, unit: 'EUR' })),
      kpi('Verrechnungs-/Girokonten', money({ value: cash, unit: 'EUR' }), accounts.length + ' Konto/Konten'),
      kpi('Depotwert', money({ value: depotVal, unit: 'EUR' }), allPos.length + ' Positionen'),
      kpi('Gewinn/Verlust gesamt', money({ value: pl, unit: 'EUR' }), depotBuy ? pct((pl / depotBuy) * 100) : '', sgn(pl)),
      kpi('Veränderung zum Vortag', money({ value: depotDay, unit: 'EUR' }), '', sgn(depotDay))),
    histCard,
    h('div', { class: 'grid g2' }, allocationCard(allPos, cash), moversCard(allPos)),
    h('div', { class: 'card' }, h('h2', {}, 'Konten'), accountsTable(accounts, true)));
}
// Diagrammfarben kommen aus dem Theme (CSS-Variablen --c1 … --c10, Klassen pal0 … pal9)
function donut(items) {
  const total = items.reduce((s, i) => s + i.v, 0) || 1; let a0 = -Math.PI / 2; const R = 70, r = 44;
  const svg = sv('svg', { viewBox: '-80 -80 160 160', width: 170, height: 170, role: 'img', 'aria-label': 'Aufteilung' });
  items.forEach((it, i) => {
    const a1 = a0 + (it.v / total) * Math.PI * 2 - 0.0001, big = a1 - a0 > Math.PI ? 1 : 0;
    const P = (R_, a) => [(R_ * Math.cos(a)).toFixed(2), (R_ * Math.sin(a)).toFixed(2)];
    const [x0, y0] = P(R, a0), [x1, y1] = P(R, a1), [x2, y2] = P(r, a1), [x3, y3] = P(r, a0);
    svg.append(sv('path', { d: `M${x0} ${y0}A${R} ${R} 0 ${big} 1 ${x1} ${y1}L${x2} ${y2}A${r} ${r} 0 ${big} 0 ${x3} ${y3}Z`, class: 'pal' + (i % 10) }, sv('title', {}, it.label)));
    a0 = a1 + 0.0001;
  });
  return svg;
}
function allocationCard(pos, cash) {
  let items = pos.map((p) => ({ label: p.instrument?.name || p.wkn, v: amt(p.currentValue) || 0 })).filter((i) => i.v > 0).sort((a, b) => b.v - a.v);
  if (items.length > 8) { const rest = items.slice(7).reduce((s, i) => s + i.v, 0); items = [...items.slice(0, 7), { label: 'Sonstige', v: rest }]; }
  if (cash > 0) items.push({ label: 'Cash', v: cash });
  const total = items.reduce((s, i) => s + i.v, 0);
  return h('div', { class: 'card' }, h('h2', {}, 'Aufteilung'), !items.length ? h('div', { class: 'empty' }, 'Keine Daten') :
    h('div', { class: 'row' }, donut(items), h('div', { class: 'legend' }, items.map((it, i) => h('div', { class: 'it' }, h('span', {}, h('span', { class: 'sw pal' + (i % 10) }), it.label), h('span', { class: 'num muted' }, num((it.v / total) * 100, 1) + ' %'))))));
}
function moversCard(pos) {
  const rows = pos.map((p) => ({ p, d: amt(p.profitLossPrevDayAbs) || 0 })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 6);
  return h('div', { class: 'card' }, h('h2', {}, 'Größte Bewegungen heute'), !rows.length ? h('div', { class: 'empty' }, 'Keine Positionen') :
    h('table', {}, h('tbody', {}, rows.map(({ p, d }) => h('tr', {}, h('td', {}, p.instrument?.name || p.wkn), h('td', { class: 'right num ' + sgn(d) }, money({ value: d, unit: 'EUR' })), h('td', { class: 'right num ' + sgn(d) }, pct(p.profitLossPrevDayRel?.percentString ? Number(p.profitLossPrevDayRel.percentString) : amt(p.profitLossPrevDayRel))))))));
}

// ---------- Konten ----------
function accountsTable(accounts, compact, onPick) {
  if (!accounts.length) return h('div', { class: 'empty' }, 'Keine Konten');
  return h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Konto'), h('th', {}, 'IBAN'), h('th', { class: 'right' }, 'Saldo'), h('th', { class: 'right' }, 'Verfügbar'))),
    h('tbody', {}, accounts.map((a) => h('tr', { class: onPick ? 'click' : '', onclick: onPick && (() => onPick(a)) }, h('td', {}, a.account?.accountType?.text || 'Konto', h('div', { class: 'small muted' }, a.account?.accountDisplayId || '')), h('td', { class: 'mono' }, a.account?.iban || '–'), h('td', { class: 'right num' }, money(a.balance)), h('td', { class: 'right num' }, money(a.availableCashAmount)))))));
}
async function pKonten(body) {
  const acc = (await loadAccounts()).values || [];
  const area = h('div'); clear(body).append(h('div', { class: 'card' }, accountsTable(acc, false, (a) => showTx(area, a))), area);
  const fa = S.txFocus && acc.find((a) => a.accountId === S.txFocus.accountId);
  if (acc.length) showTx(area, fa || acc[0]);
}
async function showTx(area, a) {
  const rules = await loadRules();
  const id = a.accountId || a.account?.accountId;
  const st = { rows: [] };
  const list = h('div'); const sum = h('div', { class: 'muted small' });
  const search = h('input', { type: 'search', placeholder: 'Suchen (Name, Zweck, Betrag, Notiz, #tag) …' });
  const dir = h('select', { 'aria-label': 'Richtung' }, h('option', { value: '' }, 'Alle Richtungen'), h('option', { value: 'in' }, 'Nur Eingänge'), h('option', { value: 'out' }, 'Nur Ausgänge'));
  const stt = h('select', { 'aria-label': 'Status' }, h('option', { value: 'BOTH' }, 'Gebucht + vorgemerkt'), h('option', { value: 'BOOKED' }, 'Nur gebucht'), h('option', { value: 'NOTBOOKED' }, 'Nur vorgemerkt'));
  const cat = h('select', { 'aria-label': 'Kategorie' }, h('option', { value: '' }, 'Alle Kategorien'));
  const pp = periodPicker('90d', () => load());
  // Sprung aus dem Abo-Radar: nur die Buchungen dieses Empfaengers, auffaellige markiert
  let focus = S.txFocus && S.txFocus.accountId === id ? S.txFocus : null; S.txFocus = null;
  if (focus) pp.set(focus.from, focus.to);
  const focusBar = h('div');
  const filtered = () => {
    const q = search.value.trim().toLowerCase();
    return st.rows.filter((t) => {
      if (focus && recKey(t) !== focus.key) return false;
      const v = amt(t.amount) || 0;
      if (dir.value === 'in' && v < 0) return false; if (dir.value === 'out' && v >= 0) return false;
      if (cat.value && t._cat !== cat.value) return false;
      return !q || t._text.includes(q);
    });
  };
  const draw = () => {
    const rows = filtered();
    const inn = rows.reduce((s, t) => s + Math.max(0, amt(t.amount) || 0), 0), out = rows.reduce((s, t) => s + Math.min(0, amt(t.amount) || 0), 0);
    sum.textContent = `${rows.length} Umsätze · Eingänge ${num(inn)} € · Ausgänge ${num(out)} € · Saldo ${num(inn + out)} €`;
    clear(list).append(!rows.length ? h('div', { class: 'empty' }, 'Keine Umsätze im Zeitraum') : h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Datum'), h('th', {}, 'Beschreibung'), h('th', {}, 'Kategorie'), h('th', { class: 'right' }, 'Betrag'), h('th', {}, ''))),
      h('tbody', {}, rows.slice(0, 1500).map((t) => h('tr', { class: (t.bookingStatus === 'NOTBOOKED' ? 'pending' : '') + (focus?.dates?.includes(I.txDate(t)) ? ' hl' : '') }, h('td', { class: 'nowrap' }, t.bookingStatus === 'NOTBOOKED' ? 'vorgemerkt' : dfmt(t.bookingDate || t.valutaDate)),
        h('td', {}, h('div', {}, counterparty(t).name || t.transactionType?.text || ''), h('div', { class: 'small muted' }, purpose(t)), noteView(t._key)),
        h('td', {}, h('span', { class: 'tag' }, t._cat), h('div', { class: 'small muted' }, t.transactionType?.text || '')),
        h('td', { class: 'right num nowrap ' + sgn(amt(t.amount)) }, money(t.amount)),
        h('td', { class: 'nowrap' }, canRules() ? h('button', { class: 'btn ghost', title: 'Notiz / Tags', 'aria-label': 'Notiz oder Tags bearbeiten', onclick: (ev) => editNote(ev.target.closest('tr'), t, draw) }, '✎') : null)))))));
    clear(focusBar).append(focus ? h('div', { class: 'alert small info row between' }, h('span', {}, '🔎 Abo-Radar: ', h('b', {}, focus.name), ' – ', focus.text), h('button', { class: 'btn', onclick: () => { focus = null; draw(); } }, 'Filter aufheben')) : '');
    if (focus) list.querySelector('tr.hl')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  async function load() {
    clear(list).append(h('div', { class: 'empty' }, h('span', { class: 'spinner' }), ' Lade alle Umsätze im Zeitraum …'));
    try {
      const notes = await loadNotes();
      st.rows = (await rangeTx('accounts', id, pp.get(), stt.value)).map((t) => { const _key = I.txKey(t); const n = notes[_key]; const _base = [counterparty(t).name, purpose(t), t.transactionType?.text, t.amount?.value, num(amt(t.amount))].join(' ').toLowerCase(); return { ...t, _key, _base, _cat: categorize(t, rules), _text: _base + ' ' + [n?.n, ...(n?.t || []).map((x) => '#' + x)].join(' ').toLowerCase() }; });
      const cats = [...new Set(st.rows.map((t) => t._cat))].sort();
      const cur = cat.value; clear(cat).append(h('option', { value: '' }, 'Alle Kategorien'), ...cats.map((c) => h('option', { value: c, selected: c === cur }, c)));
      draw();
    } catch (e) { clear(list).append(h('div', { class: 'alert err' }, errMsg(e))); }
  }
  const name = () => `umsaetze_${a.account?.accountDisplayId || 'konto'}_${pp.get().from || ''}_${pp.get().to || ''}`;
  search.addEventListener('input', draw); dir.addEventListener('change', draw); cat.addEventListener('change', draw); stt.addEventListener('change', load);
  clear(area).append(h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, 'Umsätze – ', a.account?.accountDisplayId || ''), pp.el),
    h('div', { class: 'row' }, search, dir, cat, stt,
      h('button', { class: 'btn', onclick: () => csvDownload(COLS.accountTx(rules), filtered(), name()) }, 'CSV (Excel)'),
      h('button', { class: 'btn', onclick: () => download(toCsv(COLS.accountTx(rules), filtered(), 'intl'), name() + '_intl.csv', 'text/csv') }, 'CSV (international)'),
      h('button', { class: 'btn', onclick: () => download(JSON.stringify(filtered().map(({ _cat, _text, ...t }) => ({ ...t, kategorie: _cat })), null, 2), name() + '.json', 'application/json') }, 'JSON')),
    focusBar, sum, list));
  load();
}
// ---------- Depot ----------
async function pDepot(body) {
  const deps = await loadDepots(); const depots = deps.values || deps || [];
  if (!depots.length) return clear(body).append(h('div', { class: 'empty card' }, 'Kein Depot gefunden'));
  clear(body);
  const allPos = []; const extras = h('div');
  for (const d of depots) {
    const pos = await loadPositions(d.depotId); const rows = pos.values || []; allPos.push(...rows);
    const val = rows.reduce((s, p) => s + (amt(p.currentValue) || 0), 0), buy = rows.reduce((s, p) => s + (amt(p.purchaseValue) || 0), 0);
    const sortKey = { k: 'currentValue', dir: -1 };
    const tb = h('tbody'); const detail = h('div');
    const fill = () => {
      const val_ = (p) => sortKey.k === 'name' ? (p.instrument?.name || '') : sortKey.k === 'pl' ? (amt(p.profitLossPurchaseAbs) || 0) : sortKey.k === 'plr' ? Number(p.profitLossPurchaseRel?.percentString ?? amt(p.profitLossPurchaseRel) ?? 0) : (amt(p[sortKey.k]) || 0);
      const sorted = [...rows].sort((a, b) => { const x = val_(a), y = val_(b); return (x > y ? 1 : x < y ? -1 : 0) * sortKey.dir; });
      clear(tb).append(...sorted.map((p) => h('tr', { class: 'click', onclick: () => showPos(detail, d, p) },
        h('td', {}, h('div', {}, p.instrument?.name || p.wkn), h('div', { class: 'small muted' }, [p.instrument?.isin, p.wkn, p.instrument?.staticData?.instrumentType].filter(Boolean).join(' · '))),
        h('td', { class: 'right num' }, num(amt(p.quantity), 4).replace(/,?0+$/, '')),
        h('td', { class: 'right num' }, money(p.currentPrice?.price)), h('td', { class: 'right num' }, money(p.purchasePrice)),
        h('td', { class: 'right num' }, money(p.currentValue)),
        h('td', { class: 'right num ' + sgn(amt(p.profitLossPurchaseAbs)) }, money(p.profitLossPurchaseAbs)),
        h('td', { class: 'right num ' + sgn(amt(p.profitLossPurchaseAbs)) }, pct(p.profitLossPurchaseRel?.percentString != null ? Number(p.profitLossPurchaseRel.percentString) : amt(p.profitLossPurchaseRel))))));
    };
    const th = (label, k, r) => h('th', { class: (r ? 'right ' : '') + 'nowrap', 'aria-sort': 'none', style: null }, h('button', { class: 'btn ghost', onclick: () => { sortKey.dir = sortKey.k === k ? -sortKey.dir : -1; sortKey.k = k; fill(); } }, label));
    body.append(h('div', { class: 'grid g3' }, kpi('Depotwert', money({ value: val, unit: 'EUR' }), 'Depot ' + (d.depotDisplayId || '')), kpi('Einstand', money({ value: buy, unit: 'EUR' })), kpi('Gewinn/Verlust', money({ value: val - buy, unit: 'EUR' }), buy ? pct(((val - buy) / buy) * 100) : '', sgn(val - buy))),
      h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, 'Positionen'), rows.length ? h('button', { class: 'btn', onclick: () => csvDownload(COLS.positions(), rows, `depotbestand_${d.depotDisplayId || ''}_${iso(new Date())}`) }, 'Bestand als CSV') : null), !rows.length ? h('div', { class: 'empty' }, 'Depot ist leer') :
        h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, th('Wertpapier', 'name'), th('Stück', 'quantity', 1), h('th', { class: 'right' }, 'Kurs'), h('th', { class: 'right' }, 'Einstand/Stk.'), th('Wert', 'currentValue', 1), th('G/V', 'pl', 1), th('G/V %', 'plr', 1))), tb))),
      detail, depotTxCard(d));
    fill();
  }
  body.append(h('h2', { class: 'mt' }, 'Erträge, Steuern, Kosten & Aufteilung'), extras);
  depotExtras(extras, allPos);
}
async function showPos(area, d, p) {
  clear(area).append(h('div', { class: 'card' }, h('h2', {}, p.instrument?.name || p.wkn), h('div', { class: 'row' }, h('span', { class: 'tag' }, 'WKN ' + p.wkn), p.instrument?.isin && h('span', { class: 'tag' }, p.instrument.isin),
    S.st.tradingEnabled && isOwner() && h('button', { class: 'btn primary', onclick: () => { S.prefill = { depotId: d.depotId, instrumentId: p.instrument?.isin || p.wkn, side: 'SELL', quantity: p.availableQuantity?.value, name: p.instrument?.name, version: p.version }; go('handel'); } }, 'Verkaufen …')),
    h('p', { class: 'small muted' }, 'Verfügbar: ', money(p.availableQuantity), ' · Kurszeit: ', ts(p.currentPrice?.priceDateTime?.dateTime || p.currentPrice?.priceDateTime))));
  area.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function depotTxCard(d) {
  const list = h('div'); const sum = h('div', { class: 'small muted' }); let rows = [];
  const typ = (t) => (typeof t.transactionType === 'string' ? t.transactionType : t.transactionType?.text || t.transactionType?.key || '');
  const pp = periodPicker('365d', () => load());
  async function load() {
    clear(list).append(h('div', { class: 'empty' }, h('span', { class: 'spinner' })));
    try {
      rows = await rangeTx('depots', d.depotId, pp.get());
      const buy = rows.filter((t) => /BUY|KAUF/i.test(typ(t))), sell = rows.filter((t) => /SELL|VERKAUF/i.test(typ(t)));
      const s = (xs) => xs.reduce((a, t) => a + Math.abs(amt(t.transactionValue) || 0), 0);
      sum.textContent = `${rows.length} Umsätze · ${buy.length} Käufe (${num(s(buy))} €) · ${sell.length} Verkäufe (${num(s(sell))} €)`;
      clear(list).append(!rows.length ? h('div', { class: 'empty' }, 'Keine Umsätze im Zeitraum') : h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Datum', 'Art', 'Wertpapier', 'Stück', 'Kurs', 'Wert'].map((x, i) => h('th', { class: i > 2 ? 'right' : '' }, x)))),
        h('tbody', {}, rows.map((t) => h('tr', {}, h('td', { class: 'nowrap' }, dfmt(t.bookingDate || t.businessDate)), h('td', {}, h('span', { class: 'tag' }, typ(t))), h('td', {}, t.instrument?.name || t.instrumentId, h('div', { class: 'small muted' }, [t.instrument?.wkn, t.instrument?.isin].filter(Boolean).join(' · '))), h('td', { class: 'right num' }, money(t.quantity)), h('td', { class: 'right num' }, money(t.executionPrice)), h('td', { class: 'right num' }, money(t.transactionValue))))))));
    } catch (e) { clear(list).append(h('div', { class: 'alert err' }, errMsg(e))); }
  }
  const card = h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, 'Depotumsätze'), pp.el),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: load }, 'Laden'), h('button', { class: 'btn', onclick: () => rows.length ? csvDownload(COLS.depotTx(), rows, `depotumsaetze_${d.depotDisplayId || ''}_${pp.get().from}_${pp.get().to}`) : toast('Erst laden', true) }, 'CSV (Excel)'), sum), list);
  load();
  return card;
}
// ---------- Orders ----------
async function pOrders(body) {
  const deps = await loadDepots(); const depots = deps.values || deps || [];
  clear(body); if (!depots.length) return body.append(h('div', { class: 'empty card' }, 'Kein Depot'));
  const status = h('select', {}, h('option', { value: '' }, 'Alle Status'), ...['OPEN', 'EXECUTED', 'SETTLED', 'PENDING', 'CANCELLED_USER', 'EXPIRED'].map((s) => h('option', { value: s }, s)));
  const list = h('div'); const load = async () => {
    clear(list).append(h('span', { class: 'spinner' }));
    try {
      const j = await get(`/api/cd/depots/${depots[0].depotId}/orders`, { orderStatus: status.value });
      const rows = j.values || []; clear(list).append(!rows.length ? h('div', { class: 'empty' }, 'Keine Orders') : h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Zeit', 'Seite', 'Instrument', 'Typ', 'Menge', 'Limit', 'Status', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, rows.map((o) => h('tr', {}, h('td', { class: 'nowrap' }, ts(o.creationTimestamp)), h('td', {}, h('span', { class: 'tag' }, o.side)), h('td', {}, o.instrumentId), h('td', {}, o.orderType), h('td', { class: 'num' }, money(o.quantity)), h('td', { class: 'num' }, o.limit ? money(o.limit) : '–'), h('td', {}, h('span', { class: 'tag' }, o.orderStatus)),
          h('td', {}, S.st.tradingEnabled && isOwner() && ['OPEN', 'PENDING'].includes(o.orderStatus) ? h('button', { class: 'btn danger', onclick: () => cancelFlow(o) }, 'Löschen') : null)))))));
    } catch (e) { clear(list).append(h('div', { class: 'alert err' }, errMsg(e))); }
  };
  status.addEventListener('change', load);
  body.append(h('div', { class: 'card' }, h('div', { class: 'row' }, status, h('button', { class: 'btn', onclick: load }, 'Aktualisieren')), list)); load();
}

// ---------- Handel ----------
async function pHandel(body) {
  if (!S.st.tradingEnabled) return clear(body).append(h('div', { class: 'card' }, h('h2', {}, 'Handel ist deaktiviert'), h('p', {}, 'Aus Sicherheitsgründen ist der Wertpapierhandel standardmäßig ausgeschaltet. Zum Aktivieren in der ', h('code', {}, 'docker-compose.yml'), ' bzw. ', h('code', {}, '.env'), ' den Wert ', h('code', {}, 'TRADING_ENABLED=true'), ' setzen und den Container neu starten.'), h('p', { class: 'muted' }, 'Lesen (Konten, Depot, Umsätze, Postbox) funktioniert unabhängig davon.')));
  const deps = (await loadDepots()); const depots = deps.values || deps || [];
  const pre = S.prefill || {}; S.prefill = null;
  const f = {};
  const fld = (k, label, el) => h('div', { class: 'field' }, h('label', {}, label), (f[k] = el));
  const sel = (opts, v) => h('select', {}, opts.map(([val, l]) => h('option', { value: val, selected: val === v }, l)));
  const venueSel = h('select', {}, h('option', { value: '' }, 'Best-Ex (automatisch)'));
  const info = h('div'); const out = h('div');
  body.replaceChildren(h('div', { class: 'alert warn' }, '⚠ Produktivsystem: Hier werden echte Orders an comdirect gesendet. Jede Order wird zuerst geprüft, zeigt Kosten und braucht deine ausdrückliche Bestätigung und TAN-Freigabe.'),
    h('div', { class: 'grid g2' }, h('div', { class: 'card' }, h('h2', {}, 'Neue Order'),
      fld('depot', 'Depot', sel(depots.map((d) => [d.depotId, d.depotDisplayId || d.depotId]), pre.depotId)),
      fld('inst', 'WKN / ISIN', h('input', { value: pre.instrumentId || '', autocomplete: 'off' })), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: lookup }, 'Instrument & Handelsplätze laden')), info,
      fld('side', 'Geschäftsart', sel([['BUY', 'Kaufen'], ['SELL', 'Verkaufen']], pre.side)),
      fld('venue', 'Handelsplatz', venueSel),
      fld('type', 'Ordertyp', sel([['MARKET', 'Market'], ['LIMIT', 'Limit'], ['STOP_MARKET', 'Stop-Market'], ['STOP_LIMIT', 'Stop-Limit'], ['TRAILING_STOP_MARKET', 'Trailing-Stop-Market']], 'LIMIT')),
      fld('qty', 'Stückzahl', h('input', { inputmode: 'decimal', value: pre.quantity || '' })),
      fld('limit', 'Limit (EUR)', h('input', { inputmode: 'decimal' })),
      fld('trig', 'Stop-/Trigger-Limit (EUR)', h('input', { inputmode: 'decimal' })),
      fld('vt', 'Gültigkeit', sel([['GFD', 'Nur heute (GFD)'], ['GTD', 'Bis Datum (GTD)']])),
      fld('vd', 'Gültig bis (bei GTD)', h('input', { type: 'date' })),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: prepare }, 'Prüfen & Kosten anzeigen'))), h('div', {}, out)));
  async function lookup() {
    clear(info).append(h('span', { class: 'spinner' }));
    try {
      const id = f.inst.value.trim(); const key = /^[A-Z]{2}[A-Z0-9]{10}$/i.test(id) ? 'isin' : /^[A-Z0-9]{6}$/i.test(id) ? 'wkn' : 'instrumentId';
      const dim = await get('/api/cd/orders/dimensions', { [key]: id });
      const venues = dim?.[0]?.venues || dim?.venues || (Array.isArray(dim) ? dim.flatMap((x) => x.venues || []) : []);
      clear(venueSel).append(h('option', { value: '' }, 'Best-Ex (automatisch)'), ...venues.map((v) => h('option', { value: v.venueId }, `${v.name} (${v.country || ''})`)));
      const ins = await get(`/api/cd/instruments/${encodeURIComponent(id)}`).catch(() => null); const i = ins?.values?.[0] || ins;
      clear(info).append(h('div', { class: 'alert info small' }, (i?.name || id) + ' – ' + venues.length + ' Handelsplätze'));
    } catch (e) { clear(info).append(h('div', { class: 'alert err' }, errMsg(e))); }
  }
  const eur = (v) => ({ value: String(v).replace(',', '.'), unit: 'EUR' });
  const build = () => {
    const o = { depotId: f.depot.value, side: f.side.value, instrumentId: f.inst.value.trim(), orderType: f.type.value, quantity: { value: String(f.qty.value).replace(',', '.'), unit: 'XXX' }, validityType: f.vt.value };
    if (f.venue.value) o.venueId = f.venue.value; else o.bestEx = true;
    if (f.limit.value) o.limit = eur(f.limit.value);
    if (f.trig.value) o.triggerLimit = eur(f.trig.value);
    if (f.vt.value === 'GTD') o.validity = f.vd.value;
    if (pre.version && f.side.value === 'SELL') o.version = pre.version;
    return o;
  };
  async function prepare() {
    const o = build();
    if (!o.instrumentId || !(Number(o.quantity.value) > 0)) return toast('Instrument und Stückzahl angeben', true);
    clear(out).append(h('span', { class: 'spinner' }), ' Prüfe Order …');
    try {
      const cost = await api('POST', '/api/cd/orders/costindication', o).catch((e) => ({ data: null, err: e }));
      const v = await api('POST', '/api/trade/validate', { kind: 'create', order: o });
      reviewModal({ title: (o.side === 'BUY' ? 'Kauf' : 'Verkauf') + ' bestätigen', order: o, cost: cost.data?.values?.[0] || cost.data?.[0], v, kind: 'create', after: () => clear(out) });
      clear(out);
    } catch (e) { clear(out).append(h('div', { class: 'alert err' }, errMsg(e), (e.msgs || []).filter((m) => m.severity !== 'ERROR').map((m) => h('div', { class: 'small' }, m.message)))); }
  }
}
async function cancelFlow(o) {
  try { const v = await api('POST', '/api/trade/validate', { kind: 'cancel', orderId: o.orderId }); reviewModal({ title: 'Order löschen', order: o, v, kind: 'cancel', after: () => go('orders') }); } catch (e) { toast(errMsg(e), true); }
}
function reviewModal({ title, order, cost, v, kind, after }) {
  const bg = h('div', { class: 'modal-bg' }); const close = () => bg.remove();
  const ch = v.challenge; const tan = h('input', { inputmode: 'numeric', placeholder: 'TAN', autocomplete: 'one-time-code' }); const chk = h('input', { type: 'checkbox', id: 'cf' });
  const res = h('div'); const btn = h('button', { class: 'btn primary', disabled: true }, 'Verbindlich senden');
  chk.addEventListener('change', () => (btn.disabled = !chk.checked));
  const tc = cost?.totalCostsAbs;
  const needsTan = ch && !['TAN_FREI', 'P_TAN_PUSH'].includes(ch.typ);
  btn.addEventListener('click', async () => {
    btn.disabled = true; clear(res).append(h('span', { class: 'spinner' }), ch?.typ === 'P_TAN_PUSH' ? ' Bitte in der App freigeben …' : ' Sende …');
    try {
      const r = await api('POST', '/api/trade/execute', { txId: v.txId, confirm: true, tan: tan.value });
      clear(res).append(h('div', { class: 'alert ok' }, 'Erfolgreich übermittelt.', r.result?.orderId ? ' Order-ID: ' + r.result.orderId : ''));
      btn.remove(); setTimeout(() => { close(); after && after(); }, 2200);
    } catch (e) { clear(res).append(h('div', { class: 'alert err' }, errMsg(e))); }
  });
  bg.append(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, h('h2', {}, title),
    kind === 'create' ? h('table', {}, h('tbody', {}, ...[['Geschäftsart', order.side === 'BUY' ? 'Kauf' : 'Verkauf'], ['Instrument', order.instrumentId], ['Ordertyp', order.orderType], ['Stück', order.quantity?.value], ['Limit', order.limit ? money(order.limit) : '–'], ['Gültigkeit', order.validityType + (order.validity ? ' bis ' + dfmt(order.validity) : '')], ['Geschätzter Wert', cost?.expectedValue ? money(cost.expectedValue) : '–'], ['Gesamtkosten (ex-ante)', tc ? money(tc) + (cost.totalCostsRel?.percentString ? ' (' + cost.totalCostsRel.percentString + ' %)' : '') : 'nicht ermittelbar']].map(([a, b]) => h('tr', {}, h('td', { class: 'muted' }, a), h('td', {}, b)))))
      : h('p', {}, 'Order ', h('code', {}, order.orderId), ' (', order.instrumentId, ') wird gelöscht.'),
    (v.messages || []).map((m) => h('div', { class: 'alert small ' + (m.severity === 'ERROR' ? 'err' : 'info') }, m.message)),
    needsTan ? h('div', { class: 'field' }, h('label', {}, ch.typ === 'M_TAN' ? 'mobile TAN (SMS)' : 'photoTAN'), ch.challenge && ch.typ === 'P_TAN' ? h('img', { class: 'tanimg', alt: 'photoTAN', src: 'data:image/png;base64,' + ch.challenge }) : null, tan) : null,
    ch?.typ === 'P_TAN_PUSH' ? h('div', { class: 'alert info small' }, 'Nach dem Klick auf „Senden“ musst du die Freigabe in der comdirect-App bestätigen.') : ch?.typ === 'TAN_FREI' ? h('div', { class: 'small muted' }, 'Session-TAN aktiv – keine weitere TAN nötig.') : null,
    h('label', { class: 'row' }, chk, 'Ich habe die Angaben geprüft und möchte diese Order verbindlich erteilen.'),
    res, h('div', { class: 'row' }, btn, h('button', { class: 'btn', onclick: close }, 'Abbrechen'))));
  document.body.append(bg);
}

// ---------- Postbox ----------
async function pPost(body) {
  const pp = periodPicker('thisYear', () => load());
  const q = h('input', { type: 'search', placeholder: 'Suchen (Name, z. B. Finanzreport, Dividende, ISIN …)', 'aria-label': 'Suche' });
  const typeSel = h('select', { 'aria-label': 'Dokumentart' });
  const noAds = h('input', { type: 'checkbox', checked: true }), onlyUnread = h('input', { type: 'checkbox' });
  const info = h('div', { class: 'small muted' }), msg = h('div'), list = h('div'), view = h('div');
  const dlBtn = h('button', { class: 'btn primary' }, '⇩ Auswahl herunterladen');
  const csvBtn = h('button', { class: 'btn' }, 'Liste als CSV');
  const all = h('input', { type: 'checkbox', 'aria-label': 'Alle auswählen', checked: true });
  let docs = [], shown = [], picked = new Set();

  clear(body).append(
    h('div', { class: 'card' },
      h('div', { class: 'row' }, pp.el, typeSel),
      h('div', { class: 'row mt' }, q, h('label', { class: 'check' }, noAds, h('span', {}, 'Werbung ausblenden')), h('label', { class: 'check' }, onlyUnread, h('span', {}, 'nur ungelesene'))),
      h('div', { class: 'row between mt' }, info, h('div', { class: 'row' }, csvBtn, dlBtn)), msg),
    list, view);

  [q].forEach((x) => x.addEventListener('input', filter));
  [typeSel, onlyUnread].forEach((x) => x.addEventListener('change', filter));
  noAds.addEventListener('change', () => { types(); filter(); });
  all.addEventListener('change', () => { shown.forEach((d) => (all.checked ? picked.add(d.documentId) : picked.delete(d.documentId))); filter(); });
  csvBtn.addEventListener('click', () => csvDownload(COLS.documents(), shown, `postbox_${pp.get().from || ''}_${pp.get().to || ''}`));
  dlBtn.addEventListener('click', downloadSel);

  async function load() {
    clear(list).append(h('div', { class: 'card empty' }, h('span', { class: 'spinner' }), ' Lade Postbox …'));
    const r = pp.get();
    try { docs = (await get('/api/range/documents', { from: r.from, to: r.to })).values || []; }
    catch (e) { if (e.data?.reconnect) throw e; clear(list).append(h('div', { class: 'alert err' }, errMsg(e))); return; }
    docs.sort((a, b) => String(b.dateCreation).localeCompare(String(a.dateCreation)));
    picked = new Set(docs.map((d) => d.documentId));
    types(); filter();
  }
  // Dokumentarten mit Anzahl
  function types() {
    const prev = typeSel.value; const counts = new Map();
    docs.forEach((d) => { if (!d.advertisement || !noAds.checked) { const t = docType(d); counts.set(t, (counts.get(t) || 0) + 1); } });
    clear(typeSel).append(h('option', { value: '' }, `Alle Dokumentarten (${[...counts.values()].reduce((a, b) => a + b, 0)})`),
      ...[...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, n]) => h('option', { value: t, selected: t === prev }, `${t} (${n})`)));
  }

  function filter() {
    const s = q.value.trim().toLowerCase(), t = typeSel.value;
    shown = docs.filter((d) => (!noAds.checked || !d.advertisement) && (!onlyUnread.checked || d.documentMetaData?.alreadyRead === false) && (!t || docType(d) === t) && (!s || String(d.name || '').toLowerCase().includes(s)));
    const sel = shown.filter((d) => picked.has(d.documentId));
    all.checked = shown.length > 0 && sel.length === shown.length;
    all.indeterminate = sel.length > 0 && sel.length < shown.length;
    info.textContent = `${shown.length} von ${docs.length} Dokumenten im Zeitraum ${pp.label()} · ${sel.length} ausgewählt`;
    dlBtn.disabled = !sel.length;
    dlBtn.textContent = sel.length === 1 ? '⇩ 1 Dokument herunterladen' : `⇩ ${sel.length} Dokumente als ZIP`;
    if (!shown.length) return clear(list).append(h('div', { class: 'card empty' }, docs.length ? 'Keine Dokumente für diesen Filter' : 'Keine Dokumente im Zeitraum'));
    clear(list).append(h('div', { class: 'card' }, h('div', { class: 'tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, all), ...['Datum', 'Art', 'Dokument', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, shown.map((d) => {
        const c = h('input', { type: 'checkbox', checked: picked.has(d.documentId), 'aria-label': 'auswählen' });
        c.addEventListener('change', () => { c.checked ? picked.add(d.documentId) : picked.delete(d.documentId); filter(); });
        return h('tr', {}, h('td', {}, c), h('td', { class: 'nowrap' }, dfmt(d.dateCreation)), h('td', { class: 'small muted' }, docType(d)),
          h('td', {}, d.documentMetaData?.alreadyRead === false ? h('b', {}, d.name) : d.name, d.advertisement ? h('span', { class: 'tag' }, 'Werbung') : null),
          h('td', { class: 'nowrap' }, h('button', { class: 'btn', onclick: () => openDoc(d) }, 'Öffnen')));
      }))))));
  }

  async function downloadSel() {
    const sel = shown.filter((d) => picked.has(d.documentId));
    if (!sel.length) return;
    const r = pp.get(); const t = typeSel.value;
    const label = [t || 'alle', r.from, r.to].filter(Boolean).join('_');
    dlBtn.disabled = true;
    clear(msg).append(h('div', { class: 'alert info' }, h('span', { class: 'spinner' }), ` ${sel.length} Dokument(e) werden bei comdirect abgerufen` + (sel.length > 20 ? ' – das kann ein paar Minuten dauern' : '') + ' …'));
    try {
      const res = await api('POST', '/api/documents/download', { label, docs: sel.map((d) => ({ documentId: d.documentId, name: d.name, dateCreation: d.dateCreation, mimeType: d.mimeType })) }, { raw: true });
      if (!res.ok) { const j = await res.json().catch(() => ({})); if (j.reconnect) { await refreshState(); render(); } throw Object.assign(new Error(j.error || 'HTTP ' + res.status), { msgs: j.messages }); }
      const cdh = res.headers.get('content-disposition') || '';
      const name = (/filename\*=UTF-8''([^;]+)/.exec(cdh) && decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(cdh)[1])) || /filename="([^"]+)"/.exec(cdh)?.[1] || 'postbox.zip';
      const failed = Number(res.headers.get('x-failed-count') || 0);
      const blob = await res.blob();
      download(blob, name);
      clear(msg).append(h('div', { class: failed ? 'alert warn' : 'alert ok' }, `Fertig: ${name} (${num(blob.size / 1024, 0)} KB)` + (failed ? ` – ${failed} Dokument(e) nicht abrufbar, siehe nicht_abrufbar.txt` : '')));
    } catch (e) { clear(msg).append(h('div', { class: 'alert err' }, errMsg(e))); }
    finally { dlBtn.disabled = false; }
  }

  await load();
  async function openDoc(d) {
    const mime = d.mimeType === 'text/html' ? 'text/html' : 'application/pdf';
    const url = `/api/cd/documents/${d.documentId}/content?mime=${encodeURIComponent(mime)}`;
    clear(view).append(h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, d.name), h('a', { class: 'btn', href: url, download: d.name + (mime === 'text/html' ? '.html' : '.pdf') }, 'Herunterladen')), h('iframe', { class: 'pdf', src: url, title: d.name, sandbox: mime === 'text/html' ? '' : null })));
    view.scrollIntoView({ behavior: 'smooth' });
  }
}

// ---------- Analyse ----------
async function pAnalyse(body) {
  const acc = (await loadAccounts()).values || []; let rules = await loadRules();
  if (!acc.length) return clear(body).append(h('div', { class: 'card empty' }, 'Keine Konten'));
  const accSel = h('select', { 'aria-label': 'Konto' }, acc.map((a) => h('option', { value: a.accountId }, `${a.account?.accountType?.text || 'Konto'} ${a.account?.accountDisplayId || ''}`)));
  const pp = periodPicker('365d', () => run());
  const out = h('div');
  clear(body).append(h('div', { class: 'card noprint' }, h('div', { class: 'row between' }, h('div', { class: 'row' }, accSel, pp.el), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => window.print() }, '🖶 Drucken / PDF'), h('button', { class: 'btn', onclick: () => go('export') }, 'Zum Export')))), out, ...(canRules() ? [rulesCard(() => { S.rules = null; go('analyse'); })] : []));
  accSel.addEventListener('change', run);
  async function run() {
    clear(out).append(h('div', { class: 'card empty' }, h('span', { class: 'spinner' }), ' Werte Umsätze aus …'));
    const a = acc.find((x) => x.accountId === accSel.value); const r = pp.get();
    try {
      // fuer den Saldoverlauf bis heute laden, Kennzahlen nur im gewaehlten Zeitraum
      const today = iso(new Date());
      const all = await rangeTx('accounts', a.accountId, { from: r.from, to: today }, 'BOOKED');
      const tx = all.filter((t) => { const d = dstr(t.bookingDate); return (!r.from || d >= r.from) && (!r.to || d <= r.to); });
      const s = summarize(tx, rules); const rec = recurring(tx);
      // Saldoverlauf rueckwaerts aus dem aktuellen Saldo
      let bal = amt(a.balance) || 0; const byDay = new Map();
      for (const t of [...all].sort((x, y) => dstr(y.bookingDate).localeCompare(dstr(x.bookingDate)))) { const d = dstr(t.bookingDate); if (!byDay.has(d)) byDay.set(d, bal); bal -= amt(t.amount) || 0; }
      const pts = [...byDay.entries()].map(([x, y]) => ({ x, y })).filter((p) => (!r.from || p.x >= r.from) && (!r.to || p.x <= r.to)).sort((p, q) => p.x.localeCompare(q.x));
      const outCats = s.categories.filter((c) => c.sum < 0), inCats = s.categories.filter((c) => c.sum > 0).reverse();
      const detail = h('div');
      const showCat = (c) => { const rows = tx.filter((t) => categorize(t, rules) === c); clear(detail).append(h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, c), h('button', { class: 'btn', onclick: () => csvDownload(COLS.accountTx(rules), rows, 'kategorie_' + c.replace(/\W+/g, '_')) }, 'CSV')), h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, rows.map((t) => h('tr', {}, h('td', { class: 'nowrap' }, dfmt(t.bookingDate)), h('td', {}, counterparty(t).name, h('div', { class: 'small muted' }, purpose(t))), h('td', { class: 'right num nowrap ' + sgn(amt(t.amount)) }, money(t.amount))))))))); detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
      const recSum = rec.reduce((x, i) => x + i.perMonth, 0);
      clear(out).append(
        h('h2', { class: 'printonly' }, `Auswertung ${a.account?.accountDisplayId || ''} · ${pp.label()}`),
        h('div', { class: 'grid g3' },
          kpi('Eingänge', money({ value: s.in, unit: 'EUR' }), s.months.length ? 'Ø ' + money({ value: s.in / s.months.length, unit: 'EUR' }) + ' / Monat' : '', 'pos'),
          kpi('Ausgaben', money({ value: s.out, unit: 'EUR' }), s.months.length ? 'Ø ' + money({ value: s.out / s.months.length, unit: 'EUR' }) + ' / Monat' : '', 'neg'),
          kpi('Überschuss', money({ value: s.net, unit: 'EUR' }), s.in ? 'Sparquote ' + pct((s.net / s.in) * 100) : '', sgn(s.net)),
          kpi('Fixkosten (erkannt)', money({ value: recSum, unit: 'EUR' }), rec.length + ' wiederkehrende Zahlungen / Monat')),
        h('div', { class: 'grid g2' },
          h('div', { class: 'card' }, h('h2', {}, 'Einnahmen & Ausgaben pro Monat'), s.months.length ? barChart(s.months) : h('div', { class: 'empty' }, 'Keine Daten'), h('div', { class: 'row small muted' }, h('span', { class: 'sw lg-in' }), 'Eingänge', h('span', { class: 'sw lg-out' }), 'Ausgaben')),
          h('div', { class: 'card' }, h('h2', {}, 'Kontostand'), lineChart(pts, 'Kontostand'))),
        h('div', { class: 'grid g2' },
          h('div', { class: 'card' }, h('h2', {}, 'Ausgaben nach Kategorie'), outCats.length ? hbars(outCats.map((c) => ({ label: `${c.cat} (${c.count})`, v: c.sum, text: money({ value: c.sum, unit: 'EUR' }), neg: true, cls: 'neg', onclick: () => showCat(c.cat) })), -s.out) : h('div', { class: 'empty' }, '–')),
          h('div', { class: 'card' }, h('h2', {}, 'Eingänge nach Kategorie'), inCats.length ? hbars(inCats.map((c) => ({ label: `${c.cat} (${c.count})`, v: c.sum, text: money({ value: c.sum, unit: 'EUR' }), cls: 'pos', onclick: () => showCat(c.cat) })), s.in) : h('div', { class: 'empty' }, '–'))),
        detail,
        canRules() ? assignCard(tx, rules, () => { S.rules = null; loadRules().then((r) => { rules = r; run(); }); }) : '',
        h('div', { class: 'grid g2' },
          h('div', { class: 'card' }, h('h2', {}, 'Wiederkehrende Zahlungen (Abos, Verträge)'), !rec.length ? h('div', { class: 'empty small' }, 'Keine erkannt – mind. 3 gleichartige Zahlungen im Zeitraum nötig.') :
            h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Empfänger', 'Rhythmus', 'Betrag', '/ Monat', 'Nächste ca.'].map((x, i) => h('th', { class: i >= 2 && i <= 3 ? 'right' : '' }, x)))),
              h('tbody', {}, rec.map((x) => h('tr', {}, h('td', {}, x.name, x.directDebit ? h('span', { class: 'tag' }, 'Lastschrift') : null), h('td', {}, x.interval), h('td', { class: 'right num' }, money({ value: x.amount, unit: 'EUR' })), h('td', { class: 'right num' }, money({ value: x.perMonth, unit: 'EUR' })), h('td', { class: 'nowrap' }, dfmt(x.next))))),
              h('tfoot', {}, h('tr', {}, h('th', { colspan: 3 }, 'Summe pro Monat'), h('th', { class: 'right num' }, money({ value: recSum, unit: 'EUR' })), h('th')))))),
          h('div', { class: 'card' }, h('h2', {}, 'Größte Empfänger'), h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, s.parties.filter((p) => p.sum < 0).slice(0, 12).map((p) => h('tr', {}, h('td', {}, p.name), h('td', { class: 'right muted small' }, p.count + '×'), h('td', { class: 'right num neg' }, money({ value: p.sum, unit: 'EUR' }))))))))));
    } catch (e) { clear(out).append(h('div', { class: 'alert err' }, errMsg(e))); }
  }
  run();
}

// Nicht zugeordnete Umsaetze gruppiert anzeigen und per Klick einer Kategorie zuweisen (erzeugt/erweitert Regeln)
function assignCard(tx, rules, onSaved) {
  const open = tx.map((t) => ({ t, c: classify(t, rules) })).filter(({ c }) => c.src === 'auto' || isOther(c.cat) || c.cat.startsWith('PayPal'));
  if (!open.length) return h('div', { class: 'card noprint' }, h('h2', {}, 'Nicht zugeordnete Umsätze'), h('div', { class: 'empty small' }, 'Alle Umsätze im Zeitraum sind fest einer Kategorie zugeordnet. 🎉'));
  const groups = new Map();
  for (const { t, c } of open) {
    const a = amt(t.amount) || 0; const kw = suggestKeyword(t) || '(unbekannt)'; const dir = a < 0 ? 'out' : 'in';
    const key = dir + '|' + kw;
    const g = groups.get(key) || { kw, dir, sum: 0, n: 0, ex: t, cur: c }; g.sum += a; g.n++; groups.set(key, g);
  }
  const all = [...groups.values()].sort((x, y) => (x.cur.src === 'auto') - (y.cur.src === 'auto') || Math.abs(y.sum) - Math.abs(x.sum));
  const list = all.slice(0, 60);
  const cats = (dir) => [...new Set([...rules.filter((r) => !r.dir || r.dir === dir).map((r) => r.cat), ...HEURISTIC_CATS])].filter((c) => !c.startsWith('PayPal')).sort((a, b) => a.localeCompare(b, 'de'));
  const addRules = (base, items) => {
    const next = base.map((r) => ({ ...r }));
    for (const { cat, dir, word } of items) {
      const r = next.find((x) => x.cat === cat && (!x.dir || x.dir === dir));
      if (r) { if (!r.words.toLowerCase().split(',').map((w) => w.trim()).includes(word)) r.words = r.words.replace(/[,\s]*$/, '') + ', ' + word; }
      else next.unshift({ cat, dir, words: word });   // neue Regeln haben Vorrang
    }
    return next;
  };
  const save = async (items, btn) => {
    btn.disabled = true;
    try { await api('PUT', '/api/settings', { rules: addRules(rules, items) }); toast(items.length === 1 ? `„${items[0].word}“ → ${items[0].cat}` : `${items.length} Zuordnungen gespeichert`); onSaved(); }
    catch (e) { btn.disabled = false; toast(errMsg(e), true); }
  };
  const tb = h('tbody', {}, list.map((g) => {
    const auto = g.cur.src === 'auto';
    const kw = h('input', { value: g.kw, 'aria-label': 'Suchbegriff', title: 'Dieser Begriff wird als Regel gespeichert' });
    const sel = h('select', { 'aria-label': 'Kategorie' }, h('option', { value: '' }, 'Kategorie wählen …'), ...cats(g.dir).map((c) => h('option', { value: c, selected: auto && c === g.cur.cat }, c)), h('option', { value: '__new' }, '+ Neue Kategorie …'));
    const b = h('button', { class: 'btn primary' }, auto ? 'Bestätigen' : 'Zuordnen');
    b.disabled = !sel.value;
    sel.addEventListener('change', () => { b.disabled = !sel.value; b.textContent = auto && sel.value === g.cur.cat ? 'Bestätigen' : 'Zuordnen'; });
    b.addEventListener('click', () => {
      let cat = sel.value; const word = kw.value.trim().toLowerCase().replace(/,/g, ' ');
      if (!word) return toast('Bitte einen Suchbegriff angeben', true);
      if (cat === '__new') { cat = (prompt('Name der neuen Kategorie:') || '').trim(); if (!cat) return; }
      save([{ cat, dir: g.dir, word }], b);
    });
    return h('tr', {}, h('td', { class: 'wide' }, kw, h('div', { class: 'small muted' }, counterparty(g.ex).name || '–', ' · ', purpose(g.ex).slice(0, 80))),
      h('td', { class: 'small' }, auto ? h('span', { class: 'tag', title: 'automatisch geschätzt' }, '≈ ' + g.cur.cat) : h('span', { class: 'muted' }, g.cur.cat)),
      h('td', { class: 'right muted small nowrap' }, g.n + '×'), h('td', { class: 'right num nowrap ' + sgn(g.sum) }, money({ value: g.sum, unit: 'EUR' })),
      h('td', {}, sel), h('td', {}, b));
  }));
  const autos = all.filter((g) => g.cur.src === 'auto' && g.kw && g.kw !== '(unbekannt)');
  const bulk = h('button', { class: 'btn' }, `Alle ${autos.length} Schätzungen (≈) bestätigen`);
  bulk.disabled = !autos.length;
  bulk.addEventListener('click', () => { if (confirm(`${autos.length} geschätzte Zuordnungen als feste Regeln speichern?`)) save(autos.map((g) => ({ cat: g.cur.cat, dir: g.dir, word: g.kw })), bulk); });
  const total = open.reduce((s, { t }) => s + (amt(t.amount) || 0), 0);
  const nOther = open.filter(({ c }) => c.src !== 'auto').length;
  // Offene Haendlertexte anonymisiert kopieren (Ziffern maskiert, keine IBAN/Betraege) – zum Verbessern der Erkennung
  const copyBtn = h('button', { class: 'btn', title: 'Name, Verwendungszweck und Umsatzart der offenen Umsätze ohne Ziffern, IBAN und Beträge' }, 'Offene Texte anonym kopieren');
  copyBtn.addEventListener('click', async () => {
    const mask = (s) => String(s || '').replace(/\b[A-Z]{2}\d{2}[A-Z0-9 ]{10,30}\b/g, '[IBAN]').replace(/\d/g, '#').replace(/\s{2,}/g, ' ').trim();
    const lines = all.filter((g) => g.cur.src !== 'auto').map((g) => [g.dir === 'out' ? 'AUS' : 'EIN', g.ex.transactionType?.text || '', mask(counterparty(g.ex).name), mask(purpose(g.ex)).slice(0, 140), g.n + 'x'].join(' | '));
    const txt = 'Richtung | Umsatzart | Name | Verwendungszweck | Anzahl\n' + lines.join('\n');
    try { await navigator.clipboard.writeText(txt); toast(`${lines.length} Zeilen kopiert – bitte vor dem Weitergeben kurz durchsehen`); }
    catch { download(txt, 'offene-umsaetze-anonym.txt', 'text/plain;charset=utf-8'); }
  });
  return h('div', { class: 'card noprint' },
    h('div', { class: 'row between' }, h('h2', {}, `Zuordnen: ${nOther} offen, ${open.length - nOther} geschätzt`), h('div', { class: 'row' }, copyBtn, bulk)),
    h('p', { class: 'small muted' }, `Summe ${money({ value: total, unit: 'EUR' })}. Gruppiert nach Empfänger bzw. Händler; offene zuerst. „≈“ = automatisch geschätzt (z. B. über Wörter wie Bäckerei, Praxis, Hotel, Friseur, Verein, Amt oder weil der Name nach einer Privatperson aussieht). „Bestätigen“ macht die Schätzung zur festen Regel; oder Kategorie ändern und „Zuordnen“. Den Suchbegriff kannst du vorher kürzen (z. B. nur „netflix“).`),
    h('div', { class: 'tablewrap' }, h('table', { class: 'assign' }, h('thead', {}, h('tr', {}, ['Suchbegriff / Beispiel', 'Aktuell', 'Anzahl', 'Summe', 'Kategorie', ''].map((x, i) => h('th', { class: i === 2 || i === 3 ? 'right' : '' }, x)))), tb)),
    all.length > list.length ? h('p', { class: 'small muted' }, `… und ${all.length - list.length} weitere Gruppen. Nach dem Zuordnen rücken sie nach.`) : null);
}

function rulesCard(onSaved) {
  const box = h('div');
  const card = h('details', { class: 'card noprint' }, h('summary', {}, h('b', {}, 'Kategorie-Regeln bearbeiten')), box);
  card.addEventListener('toggle', async () => {
    if (!card.open || card.dataset.loaded) return;
    card.dataset.loaded = '1';
    const cfg = await get('/api/settings');
    const rows = cfg.rules.map((r) => ({ ...r }));
    const tb = h('tbody');
    const draw = () => clear(tb).append(...rows.map((r, i) => {
      const c = h('input', { value: r.cat, 'aria-label': 'Kategorie' }); const w = h('input', { value: r.words, 'aria-label': 'Suchbegriffe' });
      const d = h('select', { 'aria-label': 'Richtung' }, [['', 'beide'], ['in', 'Eingang'], ['out', 'Ausgang']].map(([v, l]) => h('option', { value: v, selected: r.dir === v }, l)));
      c.addEventListener('input', () => (r.cat = c.value)); w.addEventListener('input', () => (r.words = w.value)); d.addEventListener('change', () => (r.dir = d.value));
      return h('tr', {}, h('td', {}, c), h('td', {}, d), h('td', { class: 'wide' }, w), h('td', { class: 'nowrap' },
        h('button', { class: 'btn ghost', title: 'nach oben', disabled: !i, onclick: () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; draw(); } }, '↑'),
        h('button', { class: 'btn ghost', title: 'entfernen', onclick: () => { rows.splice(i, 1); draw(); } }, '✕')));
    }));
    draw();
    box.append(h('p', { class: 'small muted' }, 'Regeln werden von oben nach unten geprüft; die erste passende gewinnt. Suchbegriffe kommagetrennt, Groß-/Kleinschreibung egal. Durchsucht werden Name, Verwendungszweck und Umsatzart. Gespeichert wird verschlüsselt auf dem Server.'),
      h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Kategorie', 'Richtung', 'Suchbegriffe', ''].map((x) => h('th', {}, x)))), tb)),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => { rows.push({ cat: 'Neue Kategorie', dir: 'out', words: '' }); draw(); } }, '+ Regel'),
        h('button', { class: 'btn primary', onclick: async () => { try { await api('PUT', '/api/settings', { rules: rows }); toast('Regeln gespeichert'); onSaved && onSaved(); } catch (e) { toast(errMsg(e), true); } } }, 'Speichern'),
        h('button', { class: 'btn', onclick: async () => { if (!confirm('Alle Regeln auf die Standardwerte zurücksetzen?')) return; await api('PUT', '/api/settings', { rules: null }); toast('Standardregeln aktiv'); onSaved && onSaved(); } }, 'Standard wiederherstellen')));
  });
  return card;
}

// ---------- Export-Center ----------
async function pExport(body) {
  const acc = (await loadAccounts()).values || [];
  const pp = periodPicker('lastYear');
  const cb = (k, label, on, hint) => { const i = h('input', { type: 'checkbox', checked: on, id: 'x-' + k }); return [k, i, h('label', { class: 'check', for: 'x-' + k }, i, h('span', {}, label, hint ? h('span', { class: 'small muted' }, ' – ' + hint) : null))]; };
  const items = [
    cb('accountTx', 'Kontoumsätze', true, 'je Konto eine Datei, inkl. Kategorie'),
    cb('depotTx', 'Depotumsätze', true, 'Käufe, Verkäufe, Ein-/Ausbuchungen'),
    cb('positions', 'Depotbestand', true, 'Stand heute'),
    cb('orders', 'Orders', false, 'im Zeitraum erteilt'),
    cb('history', 'Vermögensverlauf', false, 'gespeicherte Tageswerte'),
    cb('report', 'Bericht (HTML)', true, 'Zusammenfassung mit Monaten, Kategorien, Fixkosten – druckbar'),
    cb('documents', 'Postbox-Dokumente (PDF)', false, 'alle Dokumente im Zeitraum, max. 300 – dauert etwas'),
    cb('docsNoAds', 'Werbung in der Postbox auslassen', true),
  ];
  const accBoxes = acc.map((a) => { const i = h('input', { type: 'checkbox', checked: true, value: a.accountId }); return [a, i]; });
  const fmt = h('select', { 'aria-label': 'Format' }, h('option', { value: 'csv-de' }, 'CSV für Excel (deutsch: ; und Dezimalkomma)'), h('option', { value: 'csv-intl' }, 'CSV international (, und Dezimalpunkt)'), h('option', { value: 'json' }, 'JSON'));
  const msg = h('div'); const btn = h('button', { class: 'btn primary' }, '⇩ Export erstellen');
  const val = () => Object.fromEntries(items.map(([k, i]) => [k, i.checked]));
  async function run(over = {}) {
    const r = pp.get();
    const payload = { from: r.from, to: r.to, format: fmt.value, accounts: accBoxes.filter(([, i]) => i.checked).map(([a]) => a.accountId), ...val(), ...over };
    btn.disabled = true; clear(msg).append(h('div', { class: 'alert info' }, h('span', { class: 'spinner' }), ' Daten werden bei comdirect abgerufen und gepackt' + (payload.documents ? ' (Postbox-Dokumente einzeln, das kann einige Minuten dauern)' : '') + ' …'));
    try {
      const res = await api('POST', '/api/export', payload, { raw: true });
      if (!res.ok) { const j = await res.json().catch(() => ({})); if (j.reconnect) { await refreshState(); render(); } throw Object.assign(new Error(j.error || 'HTTP ' + res.status), { msgs: j.messages }); }
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'comdirect-export.zip';
      const blob = await res.blob();
      download(blob, name);
      clear(msg).append(h('div', { class: 'alert ok' }, `Fertig: ${name} (${num(blob.size / 1024, 0)} KB)`));
    } catch (e) { clear(msg).append(h('div', { class: 'alert err' }, errMsg(e))); }
    finally { btn.disabled = false; }
  }
  btn.addEventListener('click', () => run());
  const quick = (label, preset, over) => h('button', { class: 'btn', onclick: () => { const r = presetRange(preset); run({ from: r.from, to: r.to, ...over }); } }, label);
  const only = (keys) => Object.fromEntries(items.map(([k]) => [k, keys.includes(k)]));
  clear(body).append(
    h('div', { class: 'card' }, h('h2', {}, 'Schnell-Export'), h('div', { class: 'row' },
      quick('Vormonat: Kontoumsätze', 'lastMonth', only(['accountTx'])),
      quick('Vorquartal: Umsätze + Bericht', 'lastQuarter', only(['accountTx', 'depotTx', 'report'])),
      quick('Vorjahr komplett (Steuer)', 'lastYear', { ...only(['accountTx', 'depotTx', 'positions', 'orders', 'report', 'documents', 'docsNoAds']) }),
      quick('Laufendes Jahr: Depot', 'thisYear', only(['depotTx', 'positions', 'orders'])))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', {}, '1. Zeitraum'), pp.el, h('p', { class: 'small muted' }, 'Der Depotbestand ist immer der aktuelle Stand. Vorgemerkte Umsätze sind enthalten, wenn der Zeitraum bis heute reicht.'),
        h('h2', {}, '2. Format'), fmt,
        acc.length > 1 ? h('div', {}, h('h2', { class: 'mt' }, 'Konten'), accBoxes.map(([a, i]) => h('label', { class: 'check' }, i, h('span', {}, `${a.account?.accountType?.text || 'Konto'} ${a.account?.accountDisplayId || ''}`)))) : null),
      h('div', { class: 'card' }, h('h2', {}, '3. Inhalte'), items.map((x) => x[2]),
        h('p', { class: 'small muted' }, 'Mehrere Dateien werden als ZIP geliefert. Die Daten werden nicht auf dem Server gespeichert.'))),
    h('div', { class: 'card' }, h('div', { class: 'row' }, btn), msg));
}

// ---------- Planung: Budgets, Prognose, Abo-Radar, Sparziele, Tags ----------
const eurS = (v) => money({ value: v, unit: 'EUR' });
const lvlCls = { green: 'pos', yellow: 'warnc', red: 'neg' };
async function pPlanung(body) {
  const acc = (await loadAccounts()).values || [];
  if (!acc.length) return clear(body).append(h('div', { class: 'card empty' }, 'Keine Konten'));
  const sel = h('select', { 'aria-label': 'Konto' }, h('option', { value: '' }, 'Alle Konten'), acc.map((a) => h('option', { value: a.accountId }, `${a.account?.accountType?.text || 'Konto'} ${a.account?.accountDisplayId || ''}`)));
  const out = h('div');
  clear(body).append(h('div', { class: 'card noprint' }, h('div', { class: 'row between' }, h('div', { class: 'row' }, sel, h('span', { class: 'small muted' }, 'Grundlage: die letzten 13 Monate. Umbuchungen zwischen eigenen Konten zählen nicht als Ausgabe.')), h('button', { class: 'btn', onclick: () => window.print() }, '🖶 Drucken'))), out);
  sel.addEventListener('change', run);
  async function run() {
    clear(out).append(h('div', { class: 'card empty' }, h('span', { class: 'spinner' }), ' Lade Umsätze der letzten 13 Monate …'));
    try {
      const [tx, cfg, notes] = await Promise.all([allTx(firstOfMonth(12), iso(new Date()), 'BOTH', sel.value || undefined), loadSettings(), loadNotes()]);
      const rules = cfg.rules || DEFAULT_RULES;
      const accs = acc.filter((a) => !sel.value || a.accountId === sel.value);
      const balance = accs.reduce((s, a) => s + (amt(a.balance) || 0), 0);
      const booked = tx.filter((t) => t.bookingStatus !== 'NOTBOOKED');
      const fc = I.forecast(balance, booked, new Date());
      const bs = I.budgetStatus(tx, rules, cfg.budgets, new Date());
      const alerts = I.radar(booked, new Date());
      const cur = bs.reduce((s, b) => s + b.cur, 0), prev = bs.reduce((s, b) => s + b.prev, 0);
      const reds = bs.filter((b) => b.level === 'red').length, yel = bs.filter((b) => b.level === 'yellow').length;
      clear(out).append(
        h('div', { class: 'grid g3' },
          kpi('Prognose Monatsende', eurS(fc.end), `heute ${eurS(fc.start)} · tiefster Stand ${eurS(fc.low)}`, sgn(fc.end)),
          kpi('Ausgaben diesen Monat', eurS(-cur), `Vormonat gesamt ${eurS(-prev)}`, 'neg'),
          kpi('Budgets', reds ? `${reds} überschritten` : yel ? `${yel} knapp` : 'im Rahmen', `${bs.filter((b) => b.limit).length} Budgets gesetzt`, reds ? 'neg' : yel ? 'warnc' : 'pos'),
          kpi('Abo-Radar', alerts.length ? `${alerts.length} Hinweis(e)` : 'unauffällig', alerts.filter((a) => a.level === 'warn').length + ' wichtig', alerts.some((a) => a.level === 'warn') ? 'neg' : '')),
        h('div', { class: 'grid g2' }, forecastCard(fc), radarCard(alerts, booked)),
        budgetCard(bs, cfg, run),
        goalsCard(cfg, acc, run),
        tagsCard(booked, notes));
    } catch (e) { clear(out).append(h('div', { class: 'alert err' }, errMsg(e))); }
  }
  run();
}
function forecastCard(fc) {
  return h('div', { class: 'card' }, h('h2', {}, 'Kontostand-Prognose bis Monatsende'), lineChart(fc.points, 'Prognose'),
    h('p', { class: 'small muted' }, `Bekannte Eingänge ${eurS(fc.sumIn)}, wiederkehrende Ausgaben ${eurS(fc.sumOut)}, variable Ausgaben ca. ${eurS(fc.varDaily)}/Tag × ${fc.remaining} Tage = ${eurS(-fc.varTotal)} (Durchschnitt der letzten 90 Tage).`),
    fc.events.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, fc.events.map((e) => h('tr', {}, h('td', { class: 'nowrap' }, dfmt(e.d)), h('td', {}, e.name), h('td', { class: 'right num ' + sgn(e.a) }, eurS(e.a))))))) : h('div', { class: 'empty small' }, 'Bis Monatsende keine bekannten wiederkehrenden Buchungen mehr.'));
}
// Klick auf einen Radar-Hinweis: zu den passenden Buchungen in "Konten" springen
function focusRadar(a, booked) {
  const m = booked.filter((t) => recKey(t) === a.key);
  if (!m.length) return toast('Keine passenden Buchungen gefunden', true);
  const per = new Map(); for (const t of m) per.set(t._acc, (per.get(t._acc) || 0) + 1);
  const accountId = [...per].sort((x, y) => y[1] - x[1])[0][0];
  const ds = m.filter((t) => t._acc === accountId).map((t) => I.txDate(t)).filter(Boolean).sort();
  const dates = a.type === 'missing' ? [ds[ds.length - 1]] : a.dates || [a.date];
  S.txFocus = { accountId, key: a.key, name: a.name, text: a.text, dates, from: ds[0], to: iso(new Date()) };
  go('konten');
}
function radarCard(alerts, booked = []) {
  const icon = { price: '↑', cheaper: '↓', new: '+', missing: '?', double: '‼', creditor: '★' };
  return h('div', { class: 'card' }, h('h2', {}, 'Abo- und Vertrags-Radar'),
    !alerts.length ? h('div', { class: 'empty small' }, 'Keine Auffälligkeiten: keine Preiserhöhungen, Doppelabbuchungen oder neuen Lastschrift-Empfänger.') :
      h('div', { class: 'alerts' }, alerts.map((a) => h('button', { class: 'alert small linkalert ' + (a.level === 'warn' ? 'warn' : 'info'), title: 'Zu den Buchungen springen', disabled: !a.key, onclick: () => focusRadar(a, booked) }, h('b', {}, icon[a.type] + ' ' + (a.name || '')), ' – ', a.text, h('span', { class: 'go', 'aria-hidden': 'true' }, ' →')))),
    h('p', { class: 'small muted' }, 'Erkennt Preiserhöhungen bei festen Beträgen, neue oder ausgebliebene wiederkehrende Zahlungen, mögliche Doppelabbuchungen (60 Tage) und erstmalige Lastschrift-Empfänger.'));
}
function budgetCard(bs, cfg, reload) {
  const edit = canRules(); const inputs = new Map();
  const m = iso(new Date()).slice(0, 7);
  const rows = bs.filter((b) => b.limit || b.cur || b.prev).map((b) => {
    const inp = h('input', { type: 'number', min: 0, step: 'any', value: b.limit || '', placeholder: '–', class: 'numin', 'aria-label': 'Budget ' + b.cat, disabled: !edit });
    inputs.set(b.cat, inp);
    const pctv = b.limit ? Math.round(b.used * 100) : null;
    const bar = h('div', { class: 'bar' + (b.level ? ' lv-' + b.level : '') }, h('i')); if (b.limit) bar.firstChild.style.width = Math.min(100, b.used * 100) + '%';
    const vs = (x) => (x ? h('span', { class: 'small ' + (b.cur > x * 1.1 ? 'neg' : b.cur < x * 0.9 ? 'pos' : 'muted') }, eurS(x)) : h('span', { class: 'small muted' }, '–'));
    return h('tr', {}, h('td', {}, b.cat), h('td', {}, inp), h('td', { class: 'wide' }, h('div', { class: 'row between small' }, h('span', { class: 'num' }, eurS(b.cur)), pctv != null ? h('span', { class: 'num ' + lvlCls[b.level] }, pctv + ' %') : null), b.limit ? bar : null),
      h('td', { class: 'right' }, vs(b.prev)), h('td', { class: 'right' }, vs(b.ly)), h('td', { class: 'right small muted num' }, b.limit ? eurS(b.projected) : ''));
  });
  return h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, `Budgets ${I.monthLabel(m)}`),
    edit ? h('button', { class: 'btn primary', onclick: async () => { const budgets = {}; for (const [c, i] of inputs) if (Number(i.value) > 0) budgets[c] = Number(i.value); try { await saveSettings({ budgets }); toast('Budgets gespeichert'); reload(); } catch (e) { toast(errMsg(e), true); } } }, 'Budgets speichern') : null),
    h('p', { class: 'small muted' }, 'Monatsgrenze je Kategorie eintragen. Ampel: grün im Plan, gelb ab 80 % oder wenn die Hochrechnung das Budget deutlich übersteigt, rot überschritten. Vergleich mit Vormonat und gleichem Monat im Vorjahr (grün = du gibst diesen Monat bisher weniger aus).'),
    rows.length ? h('div', { class: 'tablewrap' }, h('table', { class: 'budgets' }, h('thead', {}, h('tr', {}, ['Kategorie', 'Budget €', 'Diesen Monat', 'Vormonat', 'Vorjahr', 'Hochrechnung'].map((x, i) => h('th', { class: i >= 3 ? 'right' : '' }, x)))), h('tbody', {}, rows))) : h('div', { class: 'empty small' }, 'Noch keine Ausgaben.'));
}
function goalsCard(cfg, acc, reload) {
  const edit = canRules(); const goals = cfg.goals || [];
  const bal = Object.fromEntries(acc.map((a) => [a.accountId, amt(a.balance) || 0]));
  const save = async (next) => { try { await saveSettings({ goals: next }); toast('Sparziele gespeichert'); reload(); } catch (e) { toast(errMsg(e), true); } };
  const list = goals.map((g, i) => {
    const s = I.goalStatus(g, bal, new Date());
    const bar = h('div', { class: 'bar' + (s.done ? ' lv-green' : '') }, h('i')); bar.firstChild.style.width = s.pct * 100 + '%';
    const aName = g.accountId ? acc.find((a) => a.accountId === g.accountId) : null;
    return h('div', { class: 'goal' }, h('div', { class: 'row between' }, h('b', {}, g.name), h('span', { class: 'num' }, `${eurS(s.current)} von ${eurS(s.target)} · ${Math.round(s.pct * 100)} %`)), bar,
      h('div', { class: 'row between small muted' }, h('span', {}, aName ? `verknüpft mit ${aName.account?.accountType?.text || 'Konto'} ${aName.account?.accountDisplayId || ''}` : 'manuell gepflegt', g.deadline ? ` · Ziel bis ${dfmt(g.deadline)}` : ''),
        h('span', {}, s.done ? '🎉 erreicht' : s.perMonth != null ? `nötig: ${eurS(s.perMonth)} / Monat (${s.months} Monate)` : `fehlen ${eurS(s.rest)}`)),
      edit ? h('div', { class: 'row' }, !g.accountId ? h('button', { class: 'btn ghost', onclick: () => { const v = prompt(`Bisher gespart für „${g.name}“ (€):`, String(g.saved || 0)); if (v == null) return; const next = goals.map((x, j) => (j === i ? { ...x, saved: Number(String(v).replace(',', '.')) || 0 } : x)); save(next); } }, 'Stand ändern') : null,
        h('button', { class: 'btn ghost', onclick: () => { if (confirm(`Sparziel „${g.name}“ löschen?`)) save(goals.filter((_, j) => j !== i)); } }, 'Löschen')) : null);
  });
  const f = { name: h('input', { placeholder: 'Name, z. B. Urlaub', maxlength: 60 }), target: h('input', { type: 'number', min: 1, step: 'any', placeholder: 'Zielbetrag €', class: 'numin' }), acc: h('select', { 'aria-label': 'Konto' }, h('option', { value: '' }, 'manuell'), acc.map((a) => h('option', { value: a.accountId }, `${a.account?.accountType?.text || 'Konto'} ${a.account?.accountDisplayId || ''}`))), saved: h('input', { type: 'number', step: 'any', placeholder: 'bisher €', class: 'numin' }), dl: h('input', { type: 'date', 'aria-label': 'Zieldatum' }) };
  return h('div', { class: 'card' }, h('h2', {}, 'Sparziele'),
    list.length ? list : h('div', { class: 'empty small' }, 'Noch keine Sparziele.'),
    edit ? h('form', { class: 'row mt', onsubmit: (ev) => { ev.preventDefault(); if (!f.name.value.trim() || !(Number(f.target.value) > 0)) return toast('Name und Zielbetrag angeben', true); save([...goals, { name: f.name.value.trim(), target: Number(f.target.value), accountId: f.acc.value, saved: Number(f.saved.value) || 0, deadline: f.dl.value }]); } },
      f.name, f.target, f.acc, f.saved, f.dl, h('button', { class: 'btn primary', type: 'submit' }, '+ Sparziel')) : null,
    h('p', { class: 'small muted' }, 'Mit einem Konto verknüpft (z. B. Tagesgeld), zählt dessen Saldo als Stand. Sonst trägst du den Stand selbst ein.'));
}
function tagsCard(tx, notes) {
  const sum = I.tagSummary(tx, notes); const det = h('div');
  return h('div', { class: 'card' }, h('h2', {}, 'Tags (13 Monate)'),
    !sum.length ? h('div', { class: 'empty small' }, 'Noch keine Tags. Unter „Konten“ kannst du jeden Umsatz mit ✎ mit Notiz und Tags versehen, z. B. #urlaub-2026 oder #steuer.') :
      h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Tag', 'Anzahl', 'Eingänge', 'Ausgaben', 'Saldo'].map((x, i) => h('th', { class: i ? 'right' : '' }, x)))),
        h('tbody', {}, sum.map((s) => h('tr', { class: 'click', onclick: () => { const rows = tx.filter((t) => notes[I.txKey(t)]?.t?.includes(s.tag)); clear(det).append(h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, rows.map((t) => h('tr', {}, h('td', { class: 'nowrap' }, dfmt(t.bookingDate)), h('td', {}, counterparty(t).name, h('div', { class: 'small muted' }, notes[I.txKey(t)]?.n || purpose(t))), h('td', { class: 'right num ' + sgn(amt(t.amount)) }, money(t.amount)))))))); } },
          h('td', {}, h('span', { class: 'tag tagc' }, '#' + s.tag)), h('td', { class: 'right' }, s.count), h('td', { class: 'right num pos' }, eurS(s.in)), h('td', { class: 'right num neg' }, eurS(s.out)), h('td', { class: 'right num ' + sgn(s.sum) }, eurS(s.sum))))))),
    det);
}

// ---------- Depot-Zusatz: Ertraege, Freistellung, Vorabpauschale, Kosten, Aufteilung ----------
async function depotExtras(box, positions) {
  clear(box).append(h('div', { class: 'card empty' }, h('span', { class: 'spinner' }), ' Werte Erträge und Kosten aus …'));
  try {
    const [tx, cfg] = await Promise.all([allTx(firstOfMonth(12), iso(new Date())), loadSettings()]);
    const rules = cfg.rules || DEFAULT_RULES; const y = new Date().getFullYear();
    const div = I.dividendCalendar(tx, rules, new Date());
    const fsa = I.fsaStatus(tx, rules, y, cfg.tax?.fsa ?? 1000);
    const bz = cfg.tax?.basiszins?.[y] ?? cfg.tax?.basiszins?.[y - 1] ?? 2.53;
    const vp = I.vorabpauschale(positions, bz, fsa.rest);
    const cost = I.costSummary(tx, rules, y);
    const al = I.allocation(positions, cfg.posMeta, cfg.targets);
    const maxM = Math.max(1, ...div.months.map((m) => m.paid + m.expected));
    const cal = h('div', { class: 'cal' }, div.months.map((m, mi) => { const b = h('div', { class: 'calbar' }, h('i', { class: 'paid' }), h('i', { class: 'exp' })); b.children[0].style.height = (m.paid / maxM * 100) + '%'; b.children[1].style.height = (m.expected / maxM * 100) + '%'; return h('div', { class: 'calm', title: `${I.monthLabel(m.month)}: erhalten ${eurS(m.paid)}${m.expected ? ', erwartet ' + eurS(m.expected) : ''}` }, b, h('span', {}, mi % 3 === 0 ? m.month.slice(5) + '/' + m.month.slice(2, 4) : '')); }));
    clear(box).append(
      h('div', { class: 'grid g3' },
        kpi('Erträge letzte 12 Monate', eurS(div.last12), `erwartet nächste 12 Monate ca. ${eurS(div.upcoming.reduce((s, x) => s + x.a, 0))}`, 'pos'),
        kpi(`Freistellungsauftrag ${y}`, `${eurS(fsa.used)} von ${eurS(fsa.fsa)}`, fsa.exceeded ? 'ausgeschöpft – ab jetzt wird Steuer einbehalten' : `frei: ${eurS(fsa.rest)}`, fsa.exceeded ? 'neg' : 'pos'),
        kpi(`Vorabpauschale ${y} (Schätzung)`, eurS(vp.tax), `steuerpflichtig ca. ${eurS(vp.taxable)} · Basiszins ${num(bz)} % · Abbuchung Anfang ${y + 1}`, vp.tax > 0 ? 'warnc' : '')),
      h('div', { class: 'grid g2' },
        h('div', { class: 'card' }, h('h2', {}, 'Dividenden- und Zinskalender'), cal, h('div', { class: 'row small muted' }, h('span', { class: 'sw lg-in' }), 'erhalten', h('span', { class: 'sw lg-exp' }), 'erwartet (gleiche Termine wie im Vorjahr)'),
          div.upcoming.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, div.upcoming.slice(0, 12).map((x) => h('tr', {}, h('td', { class: 'nowrap' }, 'ca. ' + dfmt(x.d)), h('td', {}, x.name, h('div', { class: 'small muted' }, x.kind)), h('td', { class: 'right num pos' }, eurS(x.a))))))) : h('div', { class: 'empty small' }, 'Keine Erträge in den letzten 12 Monaten gefunden.')),
        h('div', { class: 'card' }, h('h2', {}, 'Vorabpauschale – Schätzung je Fonds'),
          vp.rows.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Fonds/ETF', 'Wert', 'Teilfreist.', 'Vorabp.', 'steuerpfl.'].map((x, i) => h('th', { class: i ? 'right' : '' }, x)))),
            h('tbody', {}, vp.rows.map((r) => h('tr', {}, h('td', {}, r.name), h('td', { class: 'right num' }, eurS(r.value)), h('td', { class: 'right' }, Math.round(r.tf * 100) + ' %'), h('td', { class: 'right num' }, eurS(r.vp)), h('td', { class: 'right num' }, eurS(r.taxable))))))) : h('div', { class: 'empty small' }, 'Keine Fonds/ETFs im Depot.'),
          h('p', { class: 'small muted' }, 'Obergrenze: aktueller Wert × Basiszins × 0,7, abzüglich Teilfreistellung (Aktienfonds 30 %). Tatsächlich zählt der Wert am 1.1., gedeckelt auf den Wertzuwachs des Jahres und gemindert um Ausschüttungen. Steuer ≈ 26,375 % auf den Teil oberhalb des freien Freistellungsauftrags. Basiszins und Freistellungsauftrag stellst du unter „Steuern“ ein.'))),
      h('div', { class: 'grid g2' },
        h('div', { class: 'card' }, h('h2', {}, `Bank- und Depotkosten ${y}`), kpi('Summe', eurS(cost.total), cost.items.length + ' Buchungen', 'neg'),
          cost.kinds.length ? hbars(cost.kinds.map((k) => ({ label: k.kind, v: k.sum, text: eurS(k.sum), neg: true, cls: 'neg' })), -cost.total) : null,
          h('p', { class: 'small muted' }, 'Separat gebuchte Entgelte (Kontoführung, Depot, Zinsen …). Orderkosten stecken meist im Kaufbetrag – die genaue Aufstellung liefert die „Ex-post-Kosteninformation“ in der Postbox. Laufende Fondskosten (TER) werden vom Fondsvermögen abgezogen.')),
        allocCard(al, cfg)));
  } catch (e) { clear(box).append(h('div', { class: 'alert err' }, 'Erträge/Kosten: ' + errMsg(e))); }
}
function allocCard(al, cfg) {
  const edit = canRules(); const card = h('div', { class: 'card' });
  const donutBlock = (title, items) => h('div', {}, h('h3', {}, title), h('div', { class: 'row' }, donut(items.map((x) => ({ label: x.label, v: x.v }))), h('div', { class: 'legend' }, items.map((it, i) => h('div', { class: 'it' }, h('span', {}, h('span', { class: 'sw pal' + (i % 10) }), it.label), h('span', { class: 'num muted' }, num(it.pct, 1) + ' %'))))));
  const tgt = Object.fromEntries(I.REGIONS.map((r) => [r, h('input', { type: 'number', min: 0, max: 100, step: 'any', class: 'numin', value: cfg.targets?.[r] || '', placeholder: '–', disabled: !edit, 'aria-label': 'Ziel ' + r })]));
  const meta = new Map();
  const posRows = al.rows.map((r) => {
    const reg = h('select', { disabled: !edit, 'aria-label': 'Region ' + r.name }, h('option', { value: '' }, `automatisch (${I.autoRegion({ instrument: { name: r.name, isin: r.isin, staticData: { instrumentType: r.type === 'ETF' ? 'ETF' : r.type === 'Fonds' ? 'FUND' : '' } } })})`), I.REGIONS.map((x) => h('option', { value: x, selected: !r.regionAuto && r.region === x }, x)));
    const sec = h('input', { value: cfg.posMeta?.[r.isin]?.sector || '', placeholder: r.sector, disabled: !edit, list: 'sectors', 'aria-label': 'Branche ' + r.name });
    meta.set(r.isin, [reg, sec]);
    return h('tr', {}, h('td', {}, r.name, h('div', { class: 'small muted' }, r.type)), h('td', {}, reg), h('td', {}, sec));
  });
  const save = async () => {
    const targets = {}; for (const [r, i] of Object.entries(tgt)) if (Number(i.value) > 0) targets[r] = Number(i.value);
    const posMeta = {}; for (const [isin, [reg, sec]] of meta) if (reg.value || sec.value.trim()) posMeta[isin] = { region: reg.value, sector: sec.value.trim() };
    try { await saveSettings({ targets, posMeta }); toast('Aufteilung gespeichert'); go('depot'); } catch (e) { toast(errMsg(e), true); }
  };
  card.append(h('h2', {}, 'Aufteilung & Zielverteilung'),
    h('div', { class: 'grid g2 tight' }, donutBlock('Nach Region', al.region), donutBlock('Nach Art', al.type)),
    al.sector.length > 1 ? donutBlock('Nach Branche', al.sector) : null,
    al.hints.length ? h('div', { class: 'alerts mt' }, al.hints.map((x) => h('div', { class: 'alert small ' + (Math.abs(x.diffPct) >= 10 ? 'warn' : 'info') }, x.text))) : (al.tgtSum ? h('div', { class: 'alert small info mt' }, 'Alle Regionen liegen höchstens 5 Prozentpunkte neben dem Ziel. 👍') : null),
    h('details', { class: 'mt' }, h('summary', {}, 'Zielverteilung und Zuordnung bearbeiten'),
      h('p', { class: 'small muted' }, 'Die comdirect-API liefert keine Regionen/Branchen. Sie werden aus Name und ISIN geschätzt (z. B. „MSCI World“ → Welt) – hier kannst du sie korrigieren und Zielanteile festlegen. Ab 5 Prozentpunkten Abweichung erscheint ein Hinweis zum Umschichten.'),
      h('div', { class: 'row wrap' }, I.REGIONS.map((r) => h('label', { class: 'field small' }, r + ' %', tgt[r]))),
      h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Wertpapier', 'Region', 'Branche'].map((x) => h('th', {}, x)))), h('tbody', {}, posRows))),
      h('datalist', { id: 'sectors' }, ['Technologie', 'Gesundheit', 'Finanzen', 'Industrie', 'Konsum', 'Energie', 'Versorger', 'Immobilien', 'Rohstoffe', 'Telekommunikation', 'breit gestreut'].map((x) => h('option', { value: x }))),
      edit ? h('button', { class: 'btn primary', onclick: save }, 'Speichern') : null));
  return card;
}

// ---------- Steuern ----------
async function pSteuern(body) {
  const cy = new Date().getFullYear();
  const yearSel = h('select', { 'aria-label': 'Steuerjahr' }, [0, 1, 2, 3, 4, 5].map((i) => h('option', { value: cy - i, selected: i === (new Date().getMonth() < 9 ? 1 : 0) }, String(cy - i))));
  const out = h('div');
  clear(body).append(h('div', { class: 'card noprint' }, h('div', { class: 'row between' }, h('div', { class: 'row' }, h('label', { class: 'small muted' }, 'Steuerjahr'), yearSel), h('button', { class: 'btn', onclick: () => window.print() }, '🖶 Drucken'))), out);
  yearSel.addEventListener('change', run);
  async function run() {
    const y = Number(yearSel.value);
    clear(out).append(h('div', { class: 'card empty' }, h('span', { class: 'spinner' }), ` Lade Umsätze ${y} …`));
    try {
      const [tx, cfg] = await Promise.all([allTx(`${y}-01-01`, `${y}-12-31`), loadSettings()]);
      const rules = cfg.rules || DEFAULT_RULES;
      const groups = I.taxSummary(tx, y, rules);
      const fsa = I.fsaStatus(tx, rules, y, cfg.tax?.fsa ?? 1000);
      const docs = h('input', { type: 'checkbox', checked: true });
      const btn = h('button', { class: 'btn primary' }, `⇩ Steuer-Paket ${y} (ZIP)`);
      const msg = h('div', { class: 'small muted' });
      btn.addEventListener('click', async () => {
        btn.disabled = true; clear(msg).append(h('span', { class: 'spinner' }), ' Erstelle Paket – Postbox-Dokumente werden einzeln geladen, das kann etwas dauern …');
        try {
          const r = await api('POST', '/api/taxpack', { year: y, docs: docs.checked }, { raw: true });
          if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { data: j }); }
          download(await r.blob(), `steuer-paket_${y}.zip`, 'application/zip'); clear(msg).append(`Fertig: ${r.headers.get('X-Docs') || 0} Postbox-Dokument(e) enthalten.`);
        } catch (e) { clear(msg).append(h('span', { class: 'neg' }, errMsg(e))); } finally { btn.disabled = false; }
      });
      const edit = canRules();
      const fsaIn = h('input', { type: 'number', min: 0, max: 2000, step: 'any', value: cfg.tax?.fsa ?? 1000, class: 'numin', disabled: !edit });
      const bzIn = h('input', { type: 'number', min: 0, max: 10, step: 0.01, value: cfg.tax?.basiszins?.[y] ?? '', placeholder: 'z. B. 2,53', class: 'numin', disabled: !edit });
      clear(out).append(
        h('div', { class: 'card' }, h('h2', {}, `Steuer-Paket ${y}`),
          h('p', { class: 'muted' }, 'Ein ZIP für dich oder deinen Steuerberater: PDF-Übersicht mit allen vorsortierten Zahlungen, dieselben Daten als Excel-CSV (inkl. deiner Notizen/Tags) und die steuerrelevanten Postbox-Dokumente (Abrechnungen, Gutschriften, Jahressteuerbescheinigung, Kosteninformation).'),
          h('div', { class: 'row' }, h('label', { class: 'check' }, docs, h('span', {}, 'Postbox-Dokumente beilegen')), btn), msg,
          new Date().getMonth() < 3 && y === cy - 1 ? h('div', { class: 'alert info small mt' }, 'Die Jahressteuerbescheinigung erscheint meist bis Ende März. Fehlt sie im Paket, später erneut erstellen.') : null),
        checklistCard(y, groups, cfg, edit),
        h('div', { class: 'grid g3' }, groups.filter((g) => g.items.length).map((g) => kpi(g.label, eurS(g.sum), g.items.length + ' Zahlung(en) · ' + g.anlage, sgn(g.sum)))),
        h('div', { class: 'card' }, h('h2', {}, 'Einstellungen'),
          h('div', { class: 'row wrap' }, h('label', { class: 'field small' }, 'Freistellungsauftrag bei comdirect (€)', fsaIn), h('label', { class: 'field small' }, `Basiszins ${y} (%)`, bzIn),
            edit ? h('button', { class: 'btn', onclick: async () => { const basiszins = { ...(cfg.tax?.basiszins || {}) }; if (bzIn.value !== '') basiszins[y] = Number(bzIn.value); else delete basiszins[y]; try { await saveSettings({ tax: { fsa: Number(fsaIn.value), basiszins } }); toast('Gespeichert'); run(); } catch (e) { toast(errMsg(e), true); } } }, 'Speichern') : null),
          h('p', { class: 'small muted' }, `Kapitalerträge ${y}: ${eurS(fsa.income)} – Freistellungsauftrag ${fsa.exceeded ? 'ausgeschöpft' : 'frei: ' + eurS(fsa.rest)}. Den Basiszins für die Vorabpauschale veröffentlicht das Bundesfinanzministerium jeweils im Januar (2024: 2,29 %, 2025: 2,53 %).`)),
        ...groups.filter((g) => g.items.length).map((g) => h('details', { class: 'card' }, h('summary', {}, h('b', {}, g.label), ` – ${g.items.length} × · ${eurS(g.sum)}`),
          h('p', { class: 'small muted' }, h('b', {}, g.anlage), ' – ', g.hint || ''),
          h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, g.items.map((t) => h('tr', {}, h('td', { class: 'nowrap' }, dfmt(t.bookingDate)), h('td', {}, counterparty(t).name, h('div', { class: 'small muted' }, purpose(t)), noteView(I.txKey(t))), h('td', { class: 'right num ' + sgn(amt(t.amount)) }, money(t.amount))))))))),
        h('div', { class: 'card' }, h('h2', {}, 'Ausblick: Steuererklärung automatisieren'),
          h('p', { class: 'small muted' }, 'Dieses Paket ist der erste Baustein: Zahlungen sind vorsortiert und Belege gesammelt. Nächste Schritte wären: Belege aus Paperless (Rechnungen, Spendenquittungen, Lohnsteuerbescheinigung) automatisch per KI auslesen und den Bereichen zuordnen, daraus die Werte der Anlagen (N, KAP, Sonderausgaben, § 35a) vorbefüllen und am Ende als DATEV-/CSV-Export für den Steuerberater oder über die ELSTER-Schnittstelle (ERiC) einreichen.')));
    } catch (e) { clear(out).append(h('div', { class: 'alert err' }, errMsg(e))); }
  }
  run();
}

// Beleg-Checkliste je Steuerjahr: Profil (Lebenssituation) blendet Punkte ein/aus, Bankdaten liefern Hinweise
function checklistCard(y, groups, cfg, edit) {
  const card = h('div', { class: 'card checklist' });
  const tax = cfg.tax || {};
  let profile = { ...I.suggestProfile(groups), ...(tax.profile || {}) };
  let check = { ...(tax.check || {}) };
  let showAll = false;
  const save = async (patch) => {
    try { const r = await saveSettings({ tax: patch }); cfg.tax = r?.tax || { ...tax, ...patch }; } catch (e) { toast(errMsg(e), true); }
  };
  const render = () => {
    const st = I.checklistStatus(groups, profile, check[y] || {});
    const pctDone = st.total ? st.done / st.total : 0;
    const bar = h('i'); bar.style.width = Math.round(pctDone * 100) + '%';
    const prof = h('div', { class: 'row wrap profile' }, I.TAX_PROFILE.map(([k, label]) => {
      const cb = h('input', { type: 'checkbox', checked: !!profile[k], disabled: !edit });
      cb.addEventListener('change', () => { profile = { ...profile, [k]: cb.checked }; save({ profile }); render(); });
      return h('label', { class: 'check chip' }, cb, h('span', {}, label));
    }));
    const hidden = st.items.filter((i) => !i.relevant).length;
    const secs = [...new Set(I.TAX_CHECKLIST.map((i) => i.sec))].map((sec) => {
      const its = st.items.filter((i) => i.sec === sec && (showAll || i.relevant));
      if (!its.length) return null;
      return h('div', { class: 'cksec' }, h('h3', {}, sec), its.map((it) => {
        const sel = h('select', { 'aria-label': 'Stand: ' + it.label, disabled: !edit, class: 'ckstate s-' + (it.state || 'open') },
          [['', 'offen'], ['done', 'erledigt'], ['na', 'nicht relevant']].map(([v, l]) => h('option', { value: v, selected: it.state === v }, l)));
        sel.addEventListener('change', () => {
          const yc = { ...(check[y] || {}) }; if (sel.value) yc[it.id] = sel.value; else delete yc[it.id];
          check = { ...check, [y]: yc }; if (!Object.keys(yc).length) delete check[y];
          save({ check }); render();
        });
        return h('div', { class: 'ckitem' + (it.state === 'done' ? ' done' : it.state === 'na' ? ' na' : '') + (it.relevant ? '' : ' irrelevant') },
          h('div', { class: 'ckmain' }, h('div', {}, it.label),
            it.hint ? h('div', { class: 'small muted' }, it.hint) : '',
            it.hits ? h('div', { class: 'small hits' }, `💳 ${it.hits} Zahlung(en) in ${y} gefunden · ${eurS(it.sum)}`) : ''),
          sel);
      }));
    });
    clear(card).append(
      h('div', { class: 'row between wrap' }, h('h2', {}, `Beleg-Checkliste ${y}`), h('span', { class: 'small muted' }, `${st.done} von ${st.total} erledigt`)),
      h('div', { class: 'bar' + (st.open ? '' : ' lv-green') }, bar),
      h('p', { class: 'small muted' }, 'Was trifft auf dich zu? Danach richtet sich, welche Belege aufgeführt sind. Punkte mit 💳 hat die App in deinen Umsätzen erkannt – dafür lohnt es sich, den Beleg herauszusuchen.'),
      prof,
      ...secs.filter(Boolean),
      hidden ? h('button', { class: 'btn ghost small mt', onclick: () => { showAll = !showAll; render(); } }, showAll ? 'Nur zutreffende anzeigen' : `${hidden} weitere Punkte anzeigen (laut Profil nicht zutreffend)`) : '',
      h('p', { class: 'small muted mt' }, 'Belege musst du meist nicht einreichen, aber aufbewahren. Beträge und Grenzen: Rechtsstand 2025/2026, ohne Gewähr – keine Steuerberatung.'));
  };
  render();
  return card;
}

// ---------- Automatik: Paperless, Monatsbericht, Mail ----------
async function pAutomatik(body) {
  clear(body);
  const reports = await get('/api/reports').catch(() => []);
  const archive = h('div', { class: 'card' }, h('h2', {}, 'Monatsberichte (Archiv)'),
    !reports.length ? h('div', { class: 'empty small' }, 'Noch keine Berichte. Sie entstehen automatisch zum Monatswechsel oder per „Bericht jetzt erstellen“.') :
      h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, reports.map((m) => h('tr', {}, h('td', {}, I.monthLabel(m)), h('td', { class: 'right' }, h('a', { class: 'btn ghost', href: `/api/reports/${m}`, target: '_blank', rel: 'noopener' }, 'Öffnen'), ' ', h('a', { class: 'btn ghost', href: `/api/reports/${m}?dl=1` }, 'Download'))))))));
  const lastMonth = I.addMonths(iso(new Date()).slice(0, 7), -1);
  const mIn = h('input', { type: 'month', value: lastMonth, max: iso(new Date()).slice(0, 7), 'aria-label': 'Monat' });
  const createRow = (extra = []) => h('div', { class: 'row' }, mIn, ...extra, h('button', { class: 'btn primary', onclick: async (ev) => {
    const b = ev.target; b.disabled = true; const opts = Object.fromEntries(extra.filter((x) => x.querySelector).map((x) => [x.dataset.k, x.querySelector('input').checked]));
    try { if (!S.st.bank?.loggedIn) throw new Error('Bitte erst mit comdirect verbinden (z. B. Übersicht öffnen).'); const r = await api('POST', '/api/reports/create', { month: mIn.value, ...opts }); toast(`Bericht ${I.monthLabel(r.month)} erstellt${r.delivered?.length ? ' – ' + r.delivered.join(', ') : ''}`); go('automatik'); }
    catch (e) { toast(errMsg(e), true); b.disabled = false; } } }, 'Bericht jetzt erstellen'));
  if (!isOwner()) { body.append(canRules() ? h('div', { class: 'card' }, h('h2', {}, 'Monatsbericht erstellen'), createRow()) : '', archive); return; }

  const a = await get('/api/automation');
  const cb = (v) => h('input', { type: 'checkbox', checked: !!v });
  const P = { enabled: cb(a.paperless.enabled), url: h('input', { value: a.paperless.url, placeholder: 'https://paperless.example.com', spellcheck: 'false' }), token: h('input', { type: 'password', autocomplete: 'off', placeholder: a.paperless.tokenSet ? '•••••• gespeichert (leer = unverändert)' : 'API-Token aus Paperless (Profil → API-Token)' }),
    tags: h('input', { value: a.paperless.tags }), correspondent: h('input', { value: a.paperless.correspondent }), docTypes: cb(a.paperless.docTypes), noAds: cb(a.paperless.noAds), since: h('input', { type: 'date', value: a.paperless.since }),
    ca: h('textarea', { rows: 3, placeholder: '-----BEGIN CERTIFICATE----- … (nur bei eigener CA: deren Zertifikat einfügen)', spellcheck: 'false' }), insecure: cb(a.paperless.insecure) };
  if (a.paperless.ca) P.ca.value = a.paperless.ca;
  const R = { enabled: cb(a.report.enabled), mail: cb(a.report.mail), paperless: cb(a.report.paperless) };
  const Ml = { host: h('input', { value: a.mail.host, placeholder: 'smtp.gmail.com' }), port: h('input', { type: 'number', value: a.mail.port, class: 'numin' }), security: h('select', {}, [['starttls', 'STARTTLS (587)'], ['tls', 'SSL/TLS (465)'], ['none', 'unverschlüsselt (nur LAN)']].map(([v, l]) => h('option', { value: v, selected: a.mail.security === v }, l))),
    user: h('input', { value: a.mail.user, autocomplete: 'off' }), pass: h('input', { type: 'password', autocomplete: 'new-password', placeholder: a.mail.passSet ? '•••••• gespeichert (leer = unverändert)' : 'Passwort bzw. App-Passwort' }), from: h('input', { value: a.mail.from, placeholder: 'absender@…' }), to: h('input', { value: a.mail.to, placeholder: 'empfänger@… (mehrere mit Komma)' }), insecure: cb(a.mail.insecure) };
  const fld = (label, el, hint) => h('div', { class: 'field' }, h('label', {}, label), el, hint ? h('span', { class: 'small muted' }, hint) : null);
  const chk = (el, label) => h('label', { class: 'check' }, el, h('span', {}, label));
  const saveAll = async () => {
    const body_ = {
      paperless: { enabled: P.enabled.checked, url: P.url.value.trim(), ...(P.token.value ? { token: P.token.value.trim() } : {}), tags: P.tags.value, correspondent: P.correspondent.value, docTypes: P.docTypes.checked, noAds: P.noAds.checked, since: P.since.value, ca: P.ca.value.trim(), insecure: P.insecure.checked },
      report: { enabled: R.enabled.checked, mail: R.mail.checked, paperless: R.paperless.checked },
      mail: { host: Ml.host.value.trim(), port: Number(Ml.port.value), security: Ml.security.value, user: Ml.user.value.trim(), ...(Ml.pass.value ? { pass: Ml.pass.value } : {}), from: Ml.from.value.trim(), to: Ml.to.value.trim(), insecure: Ml.insecure.checked },
    };
    await api('PUT', '/api/automation', body_); P.token.value = ''; Ml.pass.value = '';
  };
  const act = (label, fn, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: async (ev) => { const b = ev.target; b.disabled = true; try { await fn(); } catch (e) { toast(errMsg(e), true); } finally { b.disabled = false; } } }, label);
  const logBox = h('div', { class: 'tablewrap' }, !a.log.length ? h('div', { class: 'empty small' }, 'Noch keine Läufe.') : h('table', {}, h('tbody', {}, a.log.map((l) => h('tr', {}, h('td', { class: 'nowrap small' }, new Date(l.t).toLocaleString('de-DE')), h('td', {}, h('span', { class: 'tag' }, l.kind === 'paperless' ? 'Paperless' : 'Bericht')), h('td', { class: 'small ' + (l.ok ? '' : 'neg') }, l.text))))));
  body.append(
    h('div', { class: 'alert info' }, h('b', {}, 'So läuft die Automatik: '), 'Sobald du (oder ein anderer Benutzer) die Verbindung zu comdirect per Push-TAN freigibst, überträgt die App neue Postbox-Dokumente an Paperless und erstellt – ab dem 1. eines Monats – den Bericht für den Vormonat. Einmal am Tag verbinden reicht. Zugangsdaten für Paperless und Mail liegen verschlüsselt im Tresor.'),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', {}, 'Postbox → Paperless-ngx'), chk(P.enabled, 'Neue Postbox-Dokumente automatisch übertragen'),
        fld('Paperless-URL', P.url), fld('API-Token', P.token), fld('Tags (kommagetrennt)', P.tags, 'werden in Paperless angelegt, falls nicht vorhanden'), fld('Korrespondent', P.correspondent),
        chk(P.docTypes, 'Dokumenttyp aus dem Namen setzen (z. B. Finanzreport, Wertpapierabrechnung Kauf)'), chk(P.noAds, 'Werbung nicht übertragen'),
        fld('Nur Dokumente ab', P.since, 'leer = alle; bereits übertragene werden nie doppelt gesendet'),
        h('details', {}, h('summary', { class: 'small' }, 'Zertifikat (bei eigener CA)'), P.ca, chk(P.insecure, 'Zertifikat nicht prüfen (nicht empfohlen)')),
        h('p', { class: 'small muted' }, `${a.synced} Dokument(e) bereits übertragen.`),
        h('div', { class: 'row' }, act('Speichern', async () => { await saveAll(); toast('Gespeichert'); go('automatik'); }, 'btn primary'),
          act('Verbindung testen', async () => { await saveAll(); const r = await api('POST', '/api/automation/paperless/test', {}); toast(`Paperless erreichbar (${r.tags ?? '?'} Tags)`); }),
          act('Jetzt übertragen', async () => { await saveAll(); if (!S.st.bank?.loggedIn) throw new Error('Bitte erst mit comdirect verbinden.'); await api('POST', '/api/automation/run', {}); toast('Läuft im Hintergrund – Ergebnis im Protokoll unten'); setTimeout(() => go('automatik'), 8000); }),
          act('Vorhandene überspringen', async () => { if (!confirm('Alle aktuell in der Postbox vorhandenen Dokumente als „erledigt“ markieren? Danach werden nur noch neue übertragen.')) return; await saveAll(); const r = await api('POST', '/api/automation/paperless/skip', { since: P.since.value }); toast(`${r.count} Dokument(e) markiert`); go('automatik'); }),
          act('Liste zurücksetzen', async () => { if (!confirm('Übertragungsliste leeren? Beim nächsten Lauf werden alle Dokumente (ab dem Datum oben) erneut übertragen – Paperless erkennt Duplikate meist selbst.')) return; await api('POST', '/api/automation/paperless/reset', {}); go('automatik'); }))),
      h('div', {},
        h('div', { class: 'card' }, h('h2', {}, 'Monatsbericht (PDF)'), chk(R.enabled, 'Am Monatsanfang automatisch für den Vormonat erstellen'), chk(R.mail, 'per Mail verschicken'), chk(R.paperless, 'an Paperless übergeben (Dokumenttyp „Monatsbericht“)'),
          h('p', { class: 'small muted' }, `Inhalt: Ein-/Ausgaben mit Vormonat und Vorjahr, Kategorien, Budgets, Abo-Radar, größte Ausgaben, Depot, Erträge und Sparziele. Zuletzt automatisch: ${a.lastReport ? I.monthLabel(a.lastReport) : '–'}.`),
          h('div', { class: 'row' }, act('Speichern', async () => { await saveAll(); toast('Gespeichert'); }, 'btn primary')),
          h('h3', { class: 'mt' }, 'Einmalig erstellen'), createRow([h('label', { class: 'check', 'data-k': 'mail' }, h('input', { type: 'checkbox' }), h('span', {}, 'mailen')), h('label', { class: 'check', 'data-k': 'paperless' }, h('input', { type: 'checkbox' }), h('span', {}, 'an Paperless'))])),
        h('div', { class: 'card' }, h('h2', {}, 'Mailversand'), fld('SMTP-Server', Ml.host), h('div', { class: 'row' }, fld('Port', Ml.port), fld('Verschlüsselung', Ml.security)), fld('Benutzer', Ml.user), fld('Passwort', Ml.pass, 'bei Gmail/Outlook ein App-Passwort verwenden'),
          fld('Absender', Ml.from), fld('Empfänger', Ml.to), chk(Ml.insecure, 'Zertifikat nicht prüfen (nur für eigene Mailserver)'),
          h('div', { class: 'row' }, act('Speichern', async () => { await saveAll(); toast('Gespeichert'); }, 'btn primary'), act('Testmail senden', async () => { await saveAll(); const r = await api('POST', '/api/automation/mail/test', {}); toast('Testmail an ' + r.to.join(', ') + ' verschickt'); }))))),
    h('div', { class: 'grid g2' }, archive, h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', {}, 'Protokoll'), a.running ? h('span', { class: 'pill' }, h('span', { class: 'spinner' }), ' läuft') : null), logBox)));
}

// ---------- Sicherheit ----------
async function pSicherheit(body) {
  clear(body);
  const passForm = (title, fields, onSubmit) => {
    const els = fields.map(([k, label, type]) => [k, h('input', { type: type || 'password', autocomplete: 'off', placeholder: label })]); const msg = h('div');
    return h('form', { class: 'card', onsubmit: async (ev) => { ev.preventDefault(); clear(msg); try { await onSubmit(Object.fromEntries(els.map(([k, e]) => [k, e.value]))); els.forEach(([, e]) => (e.value = '')); } catch (e) { msg.append(h('div', { class: 'alert err' }, errMsg(e))); } } },
      h('h2', {}, title), els.map(([k, e], i) => h('div', { class: 'field' }, h('label', {}, fields[i][1]), e)), msg, h('button', { class: 'btn primary', type: 'submit' }, 'Speichern'));
  };
  const audit = h('div', { class: 'card' }, h('h2', {}, 'Protokoll (ohne Geheimnisse)'), h('button', { class: 'btn', onclick: async (ev) => {
    const j = await api('GET', '/api/audit'); ev.target.replaceWith(h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Zeit', 'Ereignis', 'IP', 'Details'].map((x) => h('th', {}, x)))), h('tbody', {}, j.data.map((l) => h('tr', {}, h('td', { class: 'nowrap small' }, new Date(l.t).toLocaleString('de-DE')), h('td', {}, l.event), h('td', { class: 'mono small' }, l.ip || ''), h('td', { class: 'small muted' }, JSON.stringify(Object.fromEntries(Object.entries(l).filter(([k]) => !['t', 'event', 'ip'].includes(k)))))))))));
  } }, 'Anzeigen'));
  if (!isOwner()) {
    const u = S.st.user;
    body.append(h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', {}, 'Dein Zugang'), h('table', {}, h('tbody', {}, [['Benutzer', u.name], ['Rolle', u.roleText], ['Darf', u.role === 'member' ? 'alles ansehen, exportieren, Kategorien bearbeiten' : 'alles ansehen und exportieren'], ['Darf nicht', 'Benutzer verwalten, Zugangsdaten ändern, handeln'], ['Auto-Sperre nach', S.st.autoLockMin + ' Minuten Inaktivität']].map(([a, b]) => h('tr', {}, h('td', { class: 'muted' }, a), h('td', {}, b))))),
        h('p', { class: 'small muted' }, 'Die Verbindung zu comdirect wird per Push-TAN auf dem Handy des Kontoinhabers freigegeben.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: lockNow }, '⎋ Abmelden'))),
      passForm('Eigene Passphrase ändern', [['passphrase', 'Aktuelle Passphrase'], ['newPassphrase', 'Neue Passphrase (mind. 12 Zeichen)']], async (v) => { await api('POST', '/api/me/passphrase', v); toast('Passphrase geändert'); })),
      sessionsCard());
    return;
  }
  body.append(sessionsCard(), h('div', { class: 'grid g2' },
    h('div', { class: 'card' }, h('h2', {}, 'Status'), h('table', {}, h('tbody', {}, [['Auto-Sperre nach', S.st.autoLockMin + ' Minuten Inaktivität'], ['Handel', S.st.tradingEnabled ? 'aktiviert' : 'deaktiviert (empfohlen)'], ['Verschlüsselung', 'AES-256-GCM, scrypt (N=2¹⁷)'], ['Tokens', 'nur im Arbeitsspeicher']].map(([a, b]) => h('tr', {}, h('td', { class: 'muted' }, a), h('td', {}, b))))),
      h('div', { class: 'row' }, S.st.bank?.loggedIn ? h('button', { class: 'btn', onclick: async () => { await api('POST', '/api/bank/logout', {}); await refreshState(); go('sicherheit'); toast('comdirect-Sitzung beendet'); } }, 'comdirect-Sitzung beenden') : null, h('button', { class: 'btn', onclick: lockNow }, '🔒 Jetzt sperren'),
        h('button', { class: 'btn', onclick: async () => { if (!confirm('Gespeicherten Vermögensverlauf endgültig löschen?')) return; await api('POST', '/api/history/clear', {}); toast('Verlauf gelöscht'); } }, 'Vermögensverlauf löschen'))),
    passForm('Passphrase ändern', [['passphrase', 'Aktuelle Passphrase'], ['newPassphrase', 'Neue Passphrase (mind. 12 Zeichen)']], async (v) => { await api('POST', '/api/vault/passphrase', v); toast('Passphrase geändert'); }),
    passForm('Zugangsdaten ersetzen', [['passphrase', 'Passphrase zur Bestätigung'], ['client_id', 'Neue Client-ID (leer = unverändert)', 'text'], ['client_secret', 'Neues Client-Secret (leer = unverändert)'], ['zugangsnummer', 'Neue Zugangsnummer (leer = unverändert)', 'text'], ['pin', 'Neue PIN (leer = unverändert)']], async (v) => { await api('POST', '/api/vault/credentials', { passphrase: v.passphrase, credentials: { client_id: v.client_id, client_secret: v.client_secret, zugangsnummer: v.zugangsnummer, pin: v.pin } }); toast('Gespeichert – bitte neu entsperren'); await refreshState(); render(); }),
    audit), usersCard());
}

// ---------- Angemeldete Benutzer und Sitzungen ----------
const ago = (iso) => {
  if (!iso) return '–';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'gerade eben'; if (s < 3600) return `vor ${Math.round(s / 60)} min`; if (s < 86400) return `vor ${Math.round(s / 3600)} h`;
  if (s < 86400 * 30) return `vor ${Math.round(s / 86400)} Tag(en)`; return new Date(iso).toLocaleDateString('de-DE');
};
const dt = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–');
function sessionsCard() {
  const card = h('div', { class: 'card' }, h('h2', {}, isOwner() ? 'Angemeldete Benutzer' : 'Deine Anmeldungen'), h('div', { class: 'empty small' }, h('span', { class: 'spinner' }), ' Lade …'));
  const load = async () => {
    try {
      const { sessions, users } = await get('/api/sessions');
      const nameOf = (n) => (n === 'admin' ? 'Besitzer' : n);
      const who = h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Benutzer', 'Status', 'Letzte Anmeldung', 'Zuletzt aktiv', 'Gerät / IP', 'Davor angemeldet'].map((x) => h('th', {}, x)))),
        h('tbody', {}, users.map((u) => h('tr', {},
          h('td', {}, h('b', {}, nameOf(u.name)), h('div', { class: 'small muted' }, u.roleText || '')),
          h('td', { class: 'nowrap' }, u.online ? h('span', { class: 'pill' }, h('span', { class: 'dot ok' }), u.online > 1 ? `online (${u.online} Sitzungen)` : 'online') : u.pending ? h('span', { class: 'tag' }, 'eingeladen') : h('span', { class: 'small muted' }, 'abgemeldet')),
          h('td', { class: 'nowrap' }, dt(u.lastLogin), h('div', { class: 'small muted' }, u.lastLogin ? ago(u.lastLogin) : 'noch nie')),
          h('td', { class: 'nowrap' }, u.lastSeen ? ago(u.lastSeen) : '–'),
          h('td', { class: 'small' }, u.lastDevice || '–', h('div', { class: 'mono muted' }, u.lastIp || '')),
          h('td', { class: 'nowrap small muted' }, dt(u.prevLogin)))))));
      const sess = !sessions.length ? h('div', { class: 'empty small' }, 'Keine aktiven Sitzungen.') : h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Benutzer', 'Gerät', 'IP', 'Angemeldet seit', 'Zuletzt aktiv', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, sessions.map((x) => h('tr', { class: x.current ? 'hl' : '' },
          h('td', {}, nameOf(x.user), x.current ? h('span', { class: 'tag' }, 'diese Sitzung') : ''),
          h('td', { class: 'small' }, x.device || '–'), h('td', { class: 'mono small' }, x.ip),
          h('td', { class: 'nowrap small' }, dt(x.created)), h('td', { class: 'nowrap small' }, ago(x.lastSeen)),
          h('td', { class: 'right' }, x.current ? '' : h('button', { class: 'btn ghost', title: 'Diese Sitzung abmelden', onclick: async (ev) => {
            if (!confirm(`Sitzung von „${nameOf(x.user)}“ (${x.device}, ${x.ip}) abmelden?`)) return;
            ev.target.disabled = true; try { await api('POST', `/api/sessions/${x.id}/end`, {}); toast('Sitzung beendet'); load(); } catch (e) { toast(errMsg(e), true); ev.target.disabled = false; }
          } }, 'Abmelden')))))));
      clear(card).append(
        h('div', { class: 'row between' }, h('h2', {}, isOwner() ? 'Angemeldete Benutzer' : 'Deine Anmeldungen'), h('button', { class: 'btn ghost', onclick: load, title: 'Aktualisieren' }, '⟳')),
        who,
        h('h3', { class: 'mt' }, `Aktive Sitzungen (${sessions.length})`), sess,
        h('p', { class: 'small muted' }, 'Eine Sitzung ist ein angemeldeter Browser. Alle Sitzungen enden automatisch nach ' + S.st.autoLockMin + ' Minuten ohne Aktivität (Auto-Sperre) oder spätestens nach 12 Stunden.'));
    } catch (e) { clear(card).append(h('h2', {}, 'Angemeldete Benutzer'), h('div', { class: 'alert err' }, errMsg(e))); }
  };
  load();
  return card;
}

// ---------- Benutzerverwaltung (nur Besitzer) ----------
function inviteBox(name, code) {
  const c = h('code', { class: 'invite' }, code);
  return h('div', { class: 'alert info' }, h('b', {}, `Einladungs-Code für ${name}: `), c, ' ',
    h('button', { class: 'btn ghost', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(code); toast('Code kopiert'); } catch { toast('Bitte markieren und kopieren', true); } } }, 'Kopieren'),
    h('div', { class: 'small' }, `Gib den Code persönlich weiter (nicht per Mail). Anmeldung: Benutzer „${name}“ + Code, danach legt ${name} eine eigene Passphrase fest. Gültig 7 Tage, wird nur jetzt angezeigt.`));
}
function usersCard() {
  const card = h('div', { class: 'card' }); const out = h('div');
  const pw = () => prompt('Zur Bestätigung deine Besitzer-Passphrase:');
  const load = async () => {
    let j; try { j = await api('GET', '/api/users'); } catch (e) { clear(card).append(h('div', { class: 'alert err' }, errMsg(e))); return; }
    const name = h('input', { placeholder: 'Benutzername', autocomplete: 'off', spellcheck: 'false' });
    const rsel = h('select', { 'aria-label': 'Rolle' }, h('option', { value: 'viewer' }, 'Nur lesen'), h('option', { value: 'member' }, 'Mitglied'));
    const add = async (ev) => {
      ev.preventDefault(); clear(out);
      const passphrase = pw(); if (!passphrase) return;
      try { const r = await api('POST', '/api/users', { name: name.value.trim(), role: rsel.value, passphrase }); await load(); out.append(inviteBox(r.data.name, r.invite)); }
      catch (e) { out.append(h('div', { class: 'alert err' }, errMsg(e))); }
    };
    const rows = j.data.map((u) => {
      const sel = h('select', { 'aria-label': 'Rolle von ' + u.name }, ['viewer', 'member'].map((r) => h('option', { value: r, selected: u.role === r }, j.roles[r])));
      sel.addEventListener('change', async () => { try { await api('POST', `/api/users/${u.id}/role`, { role: sel.value }); toast(`${u.name}: ${j.roles[sel.value]}`); } catch (e) { toast(errMsg(e), true); } });
      const state = u.pending ? (u.inviteExpires < Date.now() ? h('span', { class: 'tag' }, 'Einladung abgelaufen') : h('span', { class: 'tag' }, 'eingeladen bis ' + new Date(u.inviteExpires).toLocaleDateString('de-DE'))) : (u.online ? h('span', { class: 'pill' }, h('span', { class: 'dot ok' }), 'angemeldet') : h('span', { class: 'small muted' }, u.lastLogin ? 'zuletzt ' + new Date(u.lastLogin).toLocaleString('de-DE') : 'noch nie'));
      return h('tr', {}, h('td', {}, h('b', {}, u.name)), h('td', {}, sel), h('td', {}, state),
        h('td', { class: 'nowrap right' },
          h('button', { class: 'btn', title: 'Neuen Einladungs-Code erzeugen (z. B. bei vergessener Passphrase)', onclick: async () => { clear(out); const passphrase = pw(); if (!passphrase) return; try { const r = await api('POST', `/api/users/${u.id}/reset`, { passphrase }); await load(); out.append(inviteBox(u.name, r.invite)); } catch (e) { out.append(h('div', { class: 'alert err' }, errMsg(e))); } } }, 'Neuer Code'),
          h('button', { class: 'btn danger', onclick: async () => { if (!confirm(`Benutzer „${u.name}“ löschen? Laufende Sitzungen werden sofort beendet.`)) return; try { await api('DELETE', `/api/users/${u.id}`); toast(`${u.name} gelöscht`); clear(out); await load(); } catch (e) { toast(errMsg(e), true); } } }, 'Löschen')));
    });
    clear(card).append(h('h2', {}, 'Benutzer'),
      h('p', { class: 'small muted' }, 'Weitere Personen bekommen einen eigenen Login auf dasselbe comdirect-Konto. „Nur lesen“: ansehen, Postbox, Export. „Mitglied“: zusätzlich Kategorien bearbeiten. Verwaltung, Zugangsdaten, Protokoll und Handel bleiben beim Besitzer. Die Bankverbindung wird immer per Push-TAN auf deinem Handy freigegeben. „Sperren“ durch dich meldet alle ab.'),
      rows.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Rolle', 'Status', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows))) : h('div', { class: 'empty small' }, 'Noch keine weiteren Benutzer.'),
      h('form', { class: 'row', onsubmit: add }, name, rsel, h('button', { class: 'btn primary', type: 'submit' }, '+ Benutzer einladen')),
      out);
  };
  load();
  return card;
}

// ---------- API-Explorer (nur lesend) ----------
async function pApi(body) {
  const paths = ['/api/cd/accounts', '/api/cd/depots', '/api/cd/documents', '/api/cd/reports/balances', '/api/cd/sessions', '/api/cd/orders/dimensions?isin=DE0007164600'];
  const inp = h('input', { value: paths[0], list: 'pl', spellcheck: 'false' }); const out = h('pre', {}, 'Antwort erscheint hier …');
  const run = async () => { clear(out).append('…'); try { const r = await api('GET', inp.value); out.textContent = JSON.stringify(r, null, 2); } catch (e) { out.textContent = 'Fehler: ' + errMsg(e) + '\n' + JSON.stringify(e.data || {}, null, 2); } };
  clear(body).append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'Lesender Zugriff auf die freigegebenen comdirect-Endpunkte (nur GET). Pfade wie ', h('code', {}, '/api/cd/depots/{depotId}/positions'), ', ', h('code', {}, '/api/cd/accounts/{accountId}/transactions'), '.'),
    h('datalist', { id: 'pl' }, paths.map((p) => h('option', { value: p }))), h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); run(); } }, inp, h('button', { class: 'btn primary', type: 'submit' }, 'Abrufen')), out));
}

boot();
