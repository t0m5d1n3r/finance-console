// Integrationstest Mehrbenutzer gegen lokalen Server (TLS=off)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { fileURLToPath } from 'node:url';
const APP = fileURLToPath(new URL('../app', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdmu-'));
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = spawn(process.execPath, [APP + '/server.mjs'], { env: { ...process.env, TLS: 'off', PORT: String(PORT), DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = ''; srv.stdout.on('data', (d) => (logs += d)); srv.stderr.on('data', (d) => (logs += d));
await new Promise((r) => setTimeout(r, 1200));
const B = `http://127.0.0.1:${PORT}`;

function client() {
  let cookie = '', csrf = '';
  return async (method, p, body) => {
    const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(csrf ? { 'X-CSRF-Token': csrf } : {}), Origin: B }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const j = await r.json().catch(() => ({}));
    if (j.csrf) csrf = j.csrf;
    return { status: r.status, j };
  };
}
let ok = 0, bad = 0;
const t = (name, cond, info) => { if (cond) ok++; else { bad++; console.log('FAIL', name, JSON.stringify(info)); } };

const token = fs.readFileSync(path.join(dir, 'setup-token'), 'utf8').trim();
const owner = client();
const OPW = 'Owner-Passphrase-123!';
let r = await owner('POST', '/api/setup', { setupToken: token, passphrase: OPW, credentials: { client_id: 'cid', client_secret: 'sec', zugangsnummer: '12345678', pin: '0000' } });
t('setup', r.status === 200, r);
t('secret.enc', fs.existsSync(path.join(dir, 'secret.enc')));
r = await owner('POST', '/api/unlock', { passphrase: OPW }); t('owner unlock', r.status === 200, r);
r = await owner('GET', '/api/state'); t('state owner', r.j.user?.role === 'owner' && r.j.multiUser === false, r.j);
r = await owner('POST', '/api/users', { name: 'anna', role: 'viewer', passphrase: 'falsch-falsch-123' }); t('create wrong pw', r.status === 401, r);
r = await owner('POST', '/api/users', { name: 'admin', role: 'viewer', passphrase: OPW }); t('reserved name', r.status === 400, r);
r = await owner('POST', '/api/users', { name: 'anna', role: 'viewer', passphrase: OPW }); t('create anna', r.status === 200 && r.j.invite, r);
const annaCode = r.j.invite; const annaId = r.j.data.id;
r = await owner('POST', '/api/users', { name: 'Anna', role: 'member', passphrase: OPW }); t('dup name', r.status === 400, r);
r = await owner('POST', '/api/users', { name: 'ben', role: 'member', passphrase: OPW }); t('create ben', r.status === 200, r);
const benCode = r.j.invite;
r = await owner('GET', '/api/users'); t('list', r.j.data.length === 2 && r.j.data.every((u) => u.pending), r.j);
t('no secrets in users.json', !/dataKey|sec|0000/.test(fs.readFileSync(path.join(dir, 'users.json'), 'utf8').replace(/"created"[^,]*,/g, '')));

const anna = client();
r = await anna('POST', '/api/unlock', { user: 'anna', passphrase: 'wrong' }); t('anna wrong code', r.status === 401, r);
r = await anna('POST', '/api/unlock', { user: 'anna', passphrase: annaCode }); t('anna needs pw', r.status === 428 && r.j.needPassphrase, r);
r = await anna('POST', '/api/unlock', { user: 'anna', passphrase: annaCode, newPassphrase: 'kurz' }); t('anna weak pw', r.status === 400, r);
const APW = 'Annas-eigene-Phrase-42';
r = await anna('POST', '/api/unlock', { user: 'anna', passphrase: annaCode, newPassphrase: APW }); t('anna activate', r.status === 200, r);
r = await anna('GET', '/api/state'); t('anna state', r.j.user?.role === 'viewer' && r.j.user.name === 'anna' && r.j.multiUser, r.j);
// Rechte viewer
r = await anna('GET', '/api/settings'); t('viewer read settings', r.status === 200, r.status);
r = await anna('PUT', '/api/settings', { rules: [] }); t('viewer no rules', r.status === 403, r);
r = await anna('GET', '/api/audit'); t('viewer no audit', r.status === 403, r.status);
r = await anna('GET', '/api/users'); t('viewer no users', r.status === 403, r.status);
r = await anna('POST', '/api/vault/passphrase', { passphrase: APW, newPassphrase: 'xxxxxxxxxxxxxxxx1' }); t('viewer no vault', r.status === 403, r.status);
r = await anna('POST', '/api/trade/validate', {}); t('viewer no trade', r.status === 403, r.status);
r = await anna('POST', '/api/history/clear', {}); t('viewer no clear', r.status === 403, r.status);
r = await anna('POST', '/api/cd/orders/costindication', {}); t('viewer no costind', r.status === 403, r.status);
r = await anna('POST', '/api/history', { cash: 1, depot: 2 }); t('viewer history snapshot', r.status === 200, r);
// alter Code ungueltig
const anna2 = client();
r = await anna2('POST', '/api/unlock', { user: 'anna', passphrase: annaCode }); t('old code invalid', r.status === 401, r);
r = await anna2('POST', '/api/unlock', { user: 'ANNA', passphrase: APW }); t('case-insensitive login', r.status === 200, r);
// Rolle aendern wirkt sofort
r = await owner('POST', `/api/users/${annaId}/role`, { role: 'member' }); t('role change', r.status === 200, r);
r = await anna('PUT', '/api/settings', { rules: [{ cat: 'Test', words: 'xyz' }] }); t('member can rules', r.status === 200, r);
r = await anna('GET', '/api/state'); t('role live', r.j.user.role === 'member', r.j.user);
// eigene Passphrase aendern
r = await anna('POST', '/api/me/passphrase', { passphrase: 'falsch', newPassphrase: 'Neue-Phrase-fuer-Anna-1' }); t('me pw wrong', r.status === 401, r);
r = await anna('POST', '/api/me/passphrase', { passphrase: APW, newPassphrase: 'Neue-Phrase-fuer-Anna-1' }); t('me pw ok', r.status === 200, r);
// Abmelden eines Benutzers laesst andere drin
r = await anna2('POST', '/api/lock', {}); t('anna2 logout', r.status === 200, r);
r = await owner('GET', '/api/state'); t('owner still in', r.j.unlocked === true, r.j);
r = await anna('GET', '/api/state'); t('anna still in', r.j.unlocked === true, r.j);
// Benutzer loeschen beendet Sitzung
r = await owner('DELETE', `/api/users/${annaId}`); t('delete anna', r.status === 200, r);
r = await anna('GET', '/api/state'); t('anna kicked', r.j.unlocked === false, r.j);
t('anna file gone', !fs.existsSync(path.join(dir, 'users', annaId + '.json')));
// Neustart: Ben kann sich ohne Besitzer anmelden (Tresor gesperrt)
r = await owner('POST', '/api/lock', {}); t('owner lock', r.status === 200, r);
const ben = client();
r = await ben('POST', '/api/unlock', { user: 'ben', passphrase: benCode, newPassphrase: 'Bens-geheime-Phrase-7' }); t('ben activate after lock', r.status === 200, r);
r = await ben('GET', '/api/settings'); t('ben sees rules (store decrypt)', r.status === 200 && r.j.data.rules?.[0]?.cat === 'Test', r.j.data?.rules?.[0]);
r = await ben('GET', '/api/state'); t('ben bank status', r.j.bank && r.j.user.role === 'member', r.j);
// Zugangsdaten aendern -> secret.enc aktualisiert, Ben bekommt neue Daten
const o2 = client();
r = await o2('POST', '/api/unlock', { passphrase: OPW }); t('owner unlock 2', r.status === 200, r);
r = await o2('POST', '/api/vault/credentials', { passphrase: OPW, credentials: { pin: '1111' } }); t('cred change', r.status === 200, r);
r = await ben('GET', '/api/state'); t('ben locked out by cred change', r.j.unlocked === false, r.j);
r = await ben('POST', '/api/unlock', { user: 'ben', passphrase: 'Bens-geheime-Phrase-7' }); t('ben relogin', r.status === 200, r);
// Reset-Code fuer Ben
const o3 = client(); await o3('POST', '/api/unlock', { passphrase: OPW });
const benId = (await o3('GET', '/api/users')).j.data[0].id;
r = await o3('POST', `/api/users/${benId}/reset`, { passphrase: OPW }); t('ben reset', r.status === 200 && r.j.invite, r);
r = await ben('GET', '/api/state'); t('ben kicked by reset', r.j.unlocked === false);
r = await ben('POST', '/api/unlock', { user: 'ben', passphrase: 'Bens-geheime-Phrase-7' }); t('old ben pw invalid', r.status === 401, r);
// Audit enthaelt Benutzernamen
const auditTxt = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8');
t('audit user names', /· anna/.test(auditTxt) && /user.created/.test(auditTxt), '');
t('audit no secrets', !/Owner-Passphrase|Annas-eigene|1111"|"0000/.test(auditTxt), '');
// Tresor-Reset loescht Benutzer
r = await o3('POST', '/api/vault/reset', { passphrase: OPW, confirm: 'LOESCHEN' }); t('vault reset', r.status === 200, r);
t('users removed', !fs.existsSync(path.join(dir, 'users.json')) && !fs.existsSync(path.join(dir, 'secret.enc')));

console.log(`OK ${ok}  FAIL ${bad}`);
srv.kill();
fs.rmSync(dir, { recursive: true, force: true });
if (bad) console.log(logs.slice(-2000));

if (bad) process.exitCode = 1;
