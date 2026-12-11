// Integration test: demo mode, sessions overview, tax settings, permissions
import { startServer, checker, PASS } from './helpers.mjs';

const t = checker();
const S = await startServer();
try {
  let r = await S.client()('GET', '/api/state');
  t('demo flag', r.j.demo === true && r.j.setup === false && r.j.tradingEnabled === false, r.j);
  await S.setupOwner();

  const o = S.client('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36');
  t('owner unlock', (await o('POST', '/api/unlock', { passphrase: PASS })).status === 200);

  // demo bank connection
  await o('POST', '/api/bank/login', {});
  for (let i = 0; i < 40 && !(await o('GET', '/api/state')).j.bank?.loggedIn; i++) await new Promise((x) => setTimeout(x, 100));
  r = await o('GET', '/api/state'); t('demo bank connected', r.j.bank?.loggedIn === true, r.j.bank);

  // users and sessions
  r = await o('POST', '/api/users', { name: 'leser', role: 'viewer', passphrase: PASS }); const code = r.j.invite;
  const v = S.client('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1');
  t('viewer first login', (await v('POST', '/api/unlock', { user: 'leser', passphrase: code, newPassphrase: 'Leser-Passphrase-1' })).status === 200);
  const o2 = S.client('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0');
  await o2('POST', '/api/unlock', { passphrase: PASS });

  r = await o('GET', '/api/sessions'); const d = r.j.data;
  t('owner sees 3 sessions', d.sessions.length === 3, d.sessions);
  t('devices detected', ['Chrome · Windows', 'Safari · iOS', 'Firefox · Linux'].every((x) => d.sessions.some((s) => s.device === x)), d.sessions.map((s) => s.device));
  t('current marked', d.sessions.filter((s) => s.current).length === 1);
  t('user list', d.users.length === 2 && d.users[0].name === 'admin' && d.users[0].online === 2 && d.users[1].online === 1 && d.users[0].lastLogin && d.users[0].prevLogin, d.users);
  t('no secrets in sessions', !/csrf|passphrase|"sid"/i.test(r.txt));
  r = await v('GET', '/api/sessions');
  t('viewer sees only self', r.status === 200 && r.j.data.sessions.length === 1 && r.j.data.users.length === 1, r.j);
  const other = d.sessions.find((s) => s.device === 'Firefox · Linux');
  t('viewer cannot end others', (await v('POST', `/api/sessions/${other.id}/end`, {})).status === 403);
  t('cannot end own via endpoint', (await o('POST', `/api/sessions/${d.sessions.find((s) => s.current).id}/end`, {})).status === 400);
  t('invalid id', (await o('POST', '/api/sessions/zzz/end', {})).status !== 200);
  t('owner ends viewer', (await o('POST', `/api/sessions/${d.sessions.find((s) => s.device === 'Safari · iOS').id}/end`, {})).status === 200);
  t('viewer logged out', (await v('GET', '/api/settings')).status === 401);

  // tax settings merge + sanitising
  await o('PUT', '/api/settings', { tax: { fsa: 801, basiszins: { 2026: 2.5 } } });
  r = await o('PUT', '/api/settings', { tax: { profile: { kids: true, crypto: 'ja', evil: true }, check: { 2026: { lstb: 'done', kv: 'na', bad: 'x', 'X-1': 'done' }, abc: { a: 'done' } } } });
  const tx = r.j.data.tax;
  t('tax merge', tx.fsa === 801 && tx.basiszins['2026'] === 2.5, tx);
  t('tax profile clean', JSON.stringify(tx.profile) === '{"kids":true,"crypto":false}', tx.profile);
  t('tax check clean', JSON.stringify(tx.check) === '{"2026":{"lstb":"done","kv":"na"}}', tx.check);

  // data from demo bank
  r = await o('GET', '/api/cd/accounts');
  t('demo accounts', r.status === 200 && JSON.stringify(r.j).includes('Girokonto'), r.txt.slice(0, 200));

  await o2('POST', '/api/lock', {});
  t('lock ends all sessions', (await o('GET', '/api/sessions')).status === 401);
} finally {
  S.stop();
  t.done();
}
