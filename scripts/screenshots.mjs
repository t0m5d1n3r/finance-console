// Creates the README screenshots from demo mode with a headless Chrome/Edge (no dependencies).
//   node scripts/screenshots.mjs [path-to-chrome]
// Requires Node >= 22 (global WebSocket). Output: docs/images/*.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, client, PASS } from '../test/helpers.mjs';

const OUT = new URL('../docs/images/', import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.argv[2] || process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = await startServer();
await S.setupOwner();
const api = client(S.base);
await api('POST', '/api/unlock', { passphrase: PASS });
await api('PUT', '/api/settings', { budgets: { 'Lebensmittel & Drogerie': 300, 'Abos & Medien': 30, Wohnen: 1250 } });
await api('POST', '/api/users', { name: 'anna', role: 'member', passphrase: PASS });

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-chrome-'));
const port = 9333;
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
let ws;
for (let i = 0; i < 50 && !ws; i++) {
  try { const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const pg = list.find((x) => x.type === 'page'); if (pg) ws = new WebSocket(pg.webSocketDebuggerUrl); } catch {}
  if (!ws) await sleep(200);
}
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, (m) => (m.error ? reject(new Error(method + ': ' + m.error.message)) : resolve(m.result))); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expr) => (await cdp('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })).result.value;
const size = (width, height, mobile = false) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
const shot = async (name, full = false) => {
  // full page: enlarge the viewport so sticky/fixed parts (sidebar) span the whole image
  if (full) { const h = await js('return Math.min(2600, document.documentElement.scrollHeight)'); await size(1440, h); await sleep(400); }
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  if (full) await size(1440, 900);
  fs.writeFileSync(new URL(name + '.png', OUT), Buffer.from(r.data, 'base64'));
  console.log('saved', name);
};
const design = (theme, mode, style = 'auto') => js(`cdTheme.set(${JSON.stringify(theme)}, ${JSON.stringify(mode)}, ${JSON.stringify(style)}); return 1`);
const page = async (p) => { await js(`document.querySelector('[data-p=${p}]').click(); window.scrollTo(0, 0); return 1`); await sleep(2500); };

await cdp('Page.enable');
await size(1440, 900);
await cdp('Page.navigate', { url: S.base });
await sleep(1500);
await design('corporate', 'light', 'auto');
await shot('login');
await js(`const i = document.querySelector('input[type=password]'); i.value = ${JSON.stringify(PASS)}; i.form.requestSubmit(); return 1`);
await sleep(2000);
await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Verbinden')?.click(); return 1`);
await sleep(4000);

for (const p of ['dashboard', 'konten', 'analyse', 'planung', 'depot', 'steuern', 'automatik', 'sicherheit']) { await page(p); await shot(p, ['analyse', 'planung', 'steuern'].includes(p)); }
await page('planung');
await js(`[...document.querySelectorAll('button.linkalert')].find((x) => x.textContent.includes('Netflix'))?.click(); return 1`);
await sleep(3000); await js(`document.querySelector('tr.hl')?.scrollIntoView({ block: 'center' }); return 1`); await sleep(300);
await shot('radar-jump');
await page('dashboard');
await design('corporate', 'dark', 'auto'); await sleep(500); await shot('dashboard-dark');
await design('cyberpunk', 'dark', 'auto'); await sleep(500); await shot('theme-cyberpunk');
await design('glas', 'dark', 'auto'); await sleep(500); await shot('theme-glas');
await design('neumorph', 'light', 'auto'); await sleep(500); await shot('theme-neumorph');
await design('corporate', 'light', 'auto');
await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Design')).click(); return 1`); await sleep(600);
await shot('design-picker');
await js(`document.querySelector('.modal-bg')?.remove(); return 1`);
await size(390, 844, true); await sleep(800); await page('dashboard'); await shot('mobile');

ws.close(); chrome.kill(); S.stop();
await sleep(500); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
