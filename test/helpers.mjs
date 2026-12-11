// Shared helpers for the integration tests: start a throw-away server in demo mode.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

export const APP = new URL('../app/', import.meta.url);
export const PASS = 'Owner-Passphrase-123!';

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

export async function startServer(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-test-'));
  const port = await freePort();
  const srv = spawn(process.execPath, [new URL('server.mjs', APP).pathname.replace(/^\/([A-Za-z]:)/, '$1')], {
    env: { ...process.env, TLS: 'off', PORT: String(port), DATA_DIR: dir, DEMO_MODE: 'true', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; srv.stdout.on('data', (d) => (logs += d)); srv.stderr.on('data', (d) => (logs += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  return {
    base, dir, logs: () => logs,
    stop() { srv.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} },
    client: (ua) => client(base, ua),
    async setupOwner() {
      const setupToken = fs.readFileSync(path.join(dir, 'setup-token'), 'utf8').trim();
      const r = await client(base)('POST', '/api/setup', { setupToken, passphrase: PASS });
      if (r.status !== 200) throw new Error('setup failed: ' + JSON.stringify(r.j));
    },
  };
}

export function client(base, ua = 'node-test') {
  let cookie = '', csrf = '';
  return async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(csrf ? { 'X-CSRF-Token': csrf } : {}), Origin: base, 'User-Agent': ua }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch {}
    if (j.csrf) csrf = j.csrf;
    return { status: r.status, j, txt };
  };
}

// tiny check collector: prints failures, sets a non-zero exit code
export function checker() {
  let ok = 0, bad = 0;
  const t = (name, cond, info) => { if (cond) ok++; else { bad++; console.log('FAIL', name, JSON.stringify(info)?.slice(0, 400)); } };
  t.done = () => { console.log(`OK ${ok}  FAIL ${bad}`); if (bad) process.exitCode = 1; };
  return t;
}
