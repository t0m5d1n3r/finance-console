import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeData, fakeCd } from '../app/demo/data.mjs';
const A = new URL('../app/', import.meta.url).href;
const { buildMonthlyReport, buildTaxPack, syncPaperless } = await import(A + 'automation.mjs');
const I = await import(A + 'public/insights.mjs');
const { DEFAULT_RULES, setOwnIbans } = await import(A + 'public/shared.mjs');
const { sendMail } = await import(A + 'mailer.mjs');
const { testPaperless } = await import(A + 'paperless.mjs');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-out-'));
fs.mkdirSync(OUT, { recursive: true });

let ok = 0, bad = 0; const t = (n, c, i) => { if (c) ok++; else { bad++; console.log('FAIL', n, JSON.stringify(i)?.slice(0, 400)); } };
const today = new Date(2026, 11, 11);
const data = makeData(today);
setOwnIbans(data.accounts.map((a) => a.account.iban));
const rules = DEFAULT_RULES;

// --- Insights ---
const bs = I.budgetStatus(data.tx, rules, { 'Lebensmittel & Drogerie': 300, 'Abos & Medien': 20 }, today);
const food = bs.find((b) => b.cat === 'Lebensmittel & Drogerie');
t('budget food cur', food && Math.round(food.cur) === 63 + 70, food);
t('budget food prev', food && Math.round(food.prev) === 63 + 70 + 77 + 84, food);
t('budget level', food.level === 'green' || food.level === 'yellow', food);
const abo = bs.find((b) => b.cat === 'Abos & Medien'); t('budget abo red', abo.level === 'red' || abo.level === 'yellow', abo);
const rad = I.radar(data.tx, today);
t('radar price netflix', rad.some((a) => a.type === 'price' && /netflix/i.test(a.name)), rad.map((a) => a.type + ':' + a.name));
t('radar double', rad.some((a) => a.type === 'double' && /stadtwerke/i.test(a.name)), rad.map((a) => a.type + ':' + a.name));
t('radar creditor fitx', rad.some((a) => a.type === 'creditor' && /fitx/i.test(a.name)), rad.map((a) => a.type + ':' + a.name));
t('radar no price rewe', !rad.some((a) => a.type === 'price' && /rewe/i.test(a.name)), rad.map((a) => a.type + ':' + a.name));
t('radar no false double rewe', !rad.some((a) => a.type === 'double' && /rewe/i.test(a.name)));
const fc = I.forecast(4200.5, data.tx, today);
t('forecast has events', fc.end < fc.start && fc.points.length === 21, { end: fc.end, n: fc.points.length, ev: fc.events });
t('forecast salary not in Dec rest', !fc.events.some((e) => e.a > 3000), fc.events);
const gs = I.goalStatus({ name: 'Urlaub', target: 10000, accountId: 'ACC2', deadline: '2027-06-30' }, { ACC2: 8000 }, today);
t('goal', gs.current === 8000 && gs.months === 6 && Math.round(gs.perMonth) === 333, gs);
const tax = I.taxSummary(data.tx, 2026, rules);
const g = (id) => tax.find((x) => x.id === id);
t('tax kita', g('kinder').items.length >= 11, g('kinder').items.length);
t('tax handwerker', g('handwerker').items.length === 1 && g('handwerker').sum === -1450, g('handwerker'));
t('tax spenden', g('spenden').items.length === 1, g('spenden').items.length);
t('tax steuern', g('steuern').sum === -850, g('steuern').sum);
t('tax kapital', g('kapital').items.length >= 3, g('kapital').items.length);
const div = I.dividendCalendar(data.tx, rules, today);
t('div last12', div.last12 > 130 && div.upcoming.length >= 3, { l: div.last12, u: div.upcoming.length });
const fsa = I.fsaStatus(data.tx, rules, 2026, 1000); t('fsa', fsa.income > 130 && fsa.rest < 1000, fsa);
const vp = I.vorabpauschale(data.positions, 2.53, fsa.rest);
t('vp funds only', vp.rows.length === 2 && Math.round(vp.vp) === Math.round(14500 * 0.0253 * 0.7), vp);
const cost = I.costSummary(data.tx, rules, 2026); t('costs', cost.items.length >= 11 && cost.total < 0, cost.total);
const al = I.allocation(data.positions, {}, { 'Welt (gemischt)': 70, 'Schwellenländer': 20, 'Deutschland': 10 });
t('alloc region', al.region.find((r) => r.label === 'Welt (gemischt)') && al.region.find((r) => r.label === 'Deutschland'), al.region);
t('alloc type', al.type.find((x) => x.label === 'ETF').v === 14500, al.type);
t('alloc hints', al.hints.length >= 0, al.hints);
const tk = I.txKey(data.tx[0]); t('txKey', tk.startsWith('r:'), tk);
t('txKey hash', I.txKey({ ...data.tx[0], reference: undefined }).startsWith('h:'));

// --- Monatsbericht ---
const cd = fakeCd(data);
const hist = [{ d: '2026-10-31', cash: 11000, depot: 15500 }, { d: '2026-11-30', cash: 12000, depot: 16300 }];
const rep = await buildMonthlyReport(cd, '2026-11', { rules, settings: { budgets: { 'Lebensmittel & Drogerie': 300 }, goals: [{ name: 'Urlaub', target: 10000, accountId: 'ACC2', deadline: '2027-06-30' }] }, history: hist });
t('report pdf', rep.pdf.slice(0, 5).toString() === '%PDF-' && rep.pdf.length > 3000, rep.pdf.length);
fs.writeFileSync(OUT + '/monatsbericht.pdf', rep.pdf);
t('report summary', rep.summary.in === 3500, rep.summary);

// --- Steuer-Paket ---
const tp = await buildTaxPack(cd, 2026, { rules, settings: { tax: { fsa: 1000 } }, notes: {} });
const names = tp.files.map((f) => f.name);
t('taxpack pdf+csv', names.includes('steuer_2026/Steuer-Uebersicht_2026.pdf') && names.includes('steuer_2026/Zahlungen_2026.csv'), names);
t('taxpack docs', names.some((n) => /Dividendengutschrift/.test(n)) && names.some((n) => /Wertpapierabrechnung/.test(n)) && !names.some((n) => /Werbung/.test(n)), names);
t('taxpack excludes old steuerbescheinigung', !names.some((n) => /Jahressteuerbescheinigung 2025/.test(n)), names);
fs.writeFileSync(OUT + '/steuer.pdf', tp.files[0].data);

// --- Paperless (Fake) ---
const uploads = []; const objs = { tags: [], document_types: [], correspondents: [] }; let nid = 1;
const pl = http.createServer((req, res) => {
  if (req.headers.authorization !== 'Token TESTTOKEN') { res.writeHead(401); return res.end('{}'); }
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const m = u.pathname.match(/^\/api\/(tags|document_types|correspondents)\/$/);
    if (m && req.method === 'GET') { const n = u.searchParams.get('name__iexact'); const r = n ? objs[m[1]].filter((o) => o.name.toLowerCase() === n.toLowerCase()) : objs[m[1]]; res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ count: r.length, results: r })); }
    if (m && req.method === 'POST') { const o = { id: nid++, ...JSON.parse(Buffer.concat(chunks)) }; objs[m[1]].push(o); res.writeHead(201); return res.end(JSON.stringify(o)); }
    if (u.pathname === '/api/documents/post_document/') { const body = Buffer.concat(chunks).toString('latin1'); uploads.push(body); res.writeHead(200); return res.end(JSON.stringify('task-' + uploads.length)); }
    res.writeHead(404); res.end('{}');
  });
}).listen(18733);
const plCfg = { url: 'http://127.0.0.1:18733', token: 'TESTTOKEN', tags: 'comdirect, bank', correspondent: 'comdirect', docTypes: true, noAds: true };
t('pl test', (await testPaperless(plCfg)).ok);
let threw = false; try { await testPaperless({ ...plCfg, token: 'x' }); } catch (e) { threw = /Token/.test(e.message); } t('pl bad token', threw);
const state = { synced: [] };
const r1 = await syncPaperless(cd, plCfg, state);
t('pl sync', r1.uploaded === 4 && uploads.length === 4, r1);
t('pl objs', objs.tags.length === 2 && objs.correspondents.length === 1 && objs.document_types.length >= 3, objs);
t('pl fields', /name="created"\r\n\r\n2026-11-02/.test(uploads.find((u) => u.includes('Finanzreport'))) && (uploads[0].match(/name="tags"/g) || []).length === 2, uploads[0].slice(0, 600));
const r2 = await syncPaperless(cd, plCfg, state);
t('pl idempotent', r2.uploaded === 0 && r2.todo === 0, r2);
pl.close();

// --- SMTP (Fake, unverschluesselt) ---
let mailData = '', authSeen = '';
const smtp = net.createServer((s) => {
  s.write('220 fake ESMTP\r\n'); let inData = false; let buf = '';
  s.on('data', (d) => {
    buf += d.toString('latin1');
    while (true) {
      if (inData) { const i = buf.indexOf('\r\n.\r\n'); if (i < 0) return; mailData = buf.slice(0, i); buf = buf.slice(i + 5); inData = false; s.write('250 queued\r\n'); continue; }
      const i = buf.indexOf('\r\n'); if (i < 0) return; const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/.test(line)) s.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n');
      else if (/^AUTH PLAIN/.test(line)) { authSeen = Buffer.from(line.slice(11), 'base64').toString(); s.write('235 ok\r\n'); }
      else if (/^(MAIL|RCPT)/.test(line)) s.write('250 ok\r\n');
      else if (line === 'DATA') { inData = true; s.write('354 go\r\n'); }
      else if (line === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
      else s.write('500 ?\r\n');
    }
  });
}).listen(18734);
const mr = await sendMail({ host: '127.0.0.1', port: 18734, security: 'none', user: 'u@x.de', pass: 'p', from: 'bot@x.de', to: 'a@x.de, b@x.de' }, { subject: 'Monatsbericht November – Test', text: 'Hallo Ü', attachments: [{ name: 'Monatsbericht_2026-11.pdf', type: 'application/pdf', data: rep.pdf }] });
t('smtp sent', mr.ok && mr.to.length === 2, mr);
t('smtp auth', authSeen === '\0u@x.de\0p', authSeen);
t('smtp attachment', /Monatsbericht_2026-11\.pdf/.test(mailData) && /=\?UTF-8\?B\?/.test(mailData), mailData.slice(0, 500));
const b64 = mailData.split('Content-Disposition: attachment')[1]?.split('\r\n\r\n')[1]?.split('\r\n--')[0].replace(/\r\n/g, '');
t('smtp pdf intact', b64 && Buffer.from(b64, 'base64').equals(rep.pdf));
smtp.close();
console.log(`OK ${ok}  FAIL ${bad}`);
process.exit(bad ? 1 : 0);

