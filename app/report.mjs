// Export-Paket: sammelt Daten fuer einen Zeitraum und erzeugt Dateien (CSV/JSON + HTML-Bericht).
import { COLS, toCsv, summarize, recurring, fmtDate, num, docFileName, setOwnIbans } from './public/shared.mjs';
import * as F from './fetchers.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (n) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }));
const safe = (s) => String(s || 'x').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40);

function table(cols, rows, fmt) {
  return toCsvOrJson(cols, rows, fmt);
}
function toCsvOrJson(cols, rows, fmt) {
  if (fmt === 'json') return JSON.stringify(rows.map((r) => Object.fromEntries(cols.map((c) => [c.label, c.get(r) ?? null]))), null, 2);
  return toCsv(cols, rows, fmt === 'csv-intl' ? 'intl' : 'de');
}

/**
 * opts: { from, to, format: 'csv-de'|'csv-intl'|'json', accounts: [ids]|'all'|[], accountTx, depotTx, positions, orders,
 *         documents, docsNoAds, history, report }
 */
export async function buildExport(cd, opts, { rules, history, onProgress = () => {} }) {
  const { from, to } = opts;
  const ext = opts.format === 'json' ? 'json' : 'csv';
  const files = [];
  const rep = { accounts: [], depots: [], docs: 0, docsFailed: 0 };

  if (opts.accountTx || opts.report) {
    const accounts = await F.fetchAccounts(cd);
    setOwnIbans(accounts.map((a) => a.account?.iban));
    const pick = opts.accounts === 'all' || !Array.isArray(opts.accounts) || !opts.accounts.length
      ? accounts : accounts.filter((a) => opts.accounts.includes(a.accountId));
    for (const a of pick) {
      onProgress('Kontoumsätze ' + (a.account?.accountDisplayId || ''));
      const tx = await F.fetchAccountTx(cd, a.accountId, { from, to, state: 'BOTH' });
      const label = `${a.account?.accountType?.text || 'Konto'} ${a.account?.accountDisplayId || ''}`.trim();
      rep.accounts.push({ label, iban: a.account?.iban, balance: num(a.balance), unit: a.balance?.unit, tx, sum: summarize(tx.filter((t) => t.bookingStatus !== 'NOTBOOKED'), rules), rec: recurring(tx) });
      if (opts.accountTx) files.push({ name: `konto_${safe(a.account?.accountDisplayId || a.accountId)}_umsaetze.${ext}`, data: table(COLS.accountTx(rules), tx, opts.format) });
    }
  }

  if (opts.depotTx || opts.positions || opts.orders || opts.report) {
    const depots = await F.fetchDepots(cd);
    for (const d of depots) {
      const id = safe(d.depotDisplayId || d.depotId);
      const dep = { label: 'Depot ' + (d.depotDisplayId || ''), positions: [], tx: [], orders: [] };
      if (opts.positions || opts.report) {
        onProgress('Depotbestand ' + id);
        dep.positions = await F.fetchPositions(cd, d.depotId);
        if (opts.positions) files.push({ name: `depot_${id}_bestand_${new Date().toISOString().slice(0, 10)}.${ext}`, data: table(COLS.positions(), dep.positions, opts.format) });
      }
      if (opts.depotTx || opts.report) {
        onProgress('Depotumsätze ' + id);
        dep.tx = await F.fetchDepotTx(cd, d.depotId, { from, to });
        if (opts.depotTx) files.push({ name: `depot_${id}_umsaetze.${ext}`, data: table(COLS.depotTx(), dep.tx, opts.format) });
      }
      if (opts.orders) {
        onProgress('Orders ' + id);
        dep.orders = await F.fetchOrders(cd, d.depotId, { from, to });
        files.push({ name: `depot_${id}_orders.${ext}`, data: table(COLS.orders(), dep.orders, opts.format) });
      }
      rep.depots.push(dep);
    }
  }

  if (opts.history && history?.length) {
    const rows = history.filter((x) => (!from || x.d >= from) && (!to || x.d <= to));
    files.push({ name: `vermoegensverlauf.${ext}`, data: table(COLS.history(), rows, opts.format) });
  }

  if (opts.documents) {
    onProgress('Postbox');
    let docs = await F.fetchDocumentList(cd, { from, to });
    if (opts.docsNoAds) docs = docs.filter((d) => !d.advertisement);
    docs = docs.slice(0, 300);
    for (const d of docs) {
      const r = await F.fetchDocument(cd, d);
      if (!r) { rep.docsFailed++; continue; }
      files.push({ name: `postbox/${docFileName(d, r.ext)}`, data: r.buf });
      rep.docs++;
    }
  }

  if (opts.report) files.unshift({ name: 'bericht.html', data: reportHtml(opts, rep) });
  return { files, rep };
}

function reportHtml(opts, rep) {
  const period = `${fmtDate(opts.from) || 'Beginn'} – ${fmtDate(opts.to) || 'heute'}`;
  const sec = [];
  for (const a of rep.accounts) {
    const s = a.sum;
    sec.push(`<h2>${esc(a.label)}</h2><p class="m">${esc(a.iban || '')} · aktueller Saldo ${eur(a.balance)}</p>
<table class="k"><tr><td>Eingänge</td><td class="r p">${eur(s.in)}</td></tr><tr><td>Ausgänge</td><td class="r n">${eur(s.out)}</td></tr><tr><th>Saldo im Zeitraum</th><th class="r">${eur(s.net)}</th></tr><tr><td>Anzahl Buchungen</td><td class="r">${s.count}</td></tr></table>
<h3>Monate</h3><table><tr><th>Monat</th><th class="r">Eingänge</th><th class="r">Ausgänge</th><th class="r">Saldo</th></tr>${s.months.map((m) => `<tr><td>${esc(m.month)}</td><td class="r">${eur(m.in)}</td><td class="r">${eur(m.out)}</td><td class="r">${eur(m.in + m.out)}</td></tr>`).join('')}</table>
<h3>Kategorien</h3><table><tr><th>Kategorie</th><th class="r">Anzahl</th><th class="r">Summe</th></tr>${s.categories.map((c) => `<tr><td>${esc(c.cat)}</td><td class="r">${c.count}</td><td class="r">${eur(c.sum)}</td></tr>`).join('')}</table>
${a.rec.length ? `<h3>Wiederkehrende Zahlungen</h3><table><tr><th>Empfänger</th><th>Rhythmus</th><th class="r">Betrag</th><th class="r">pro Monat</th><th>zuletzt</th></tr>${a.rec.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.interval}</td><td class="r">${eur(r.amount)}</td><td class="r">${eur(r.perMonth)}</td><td>${fmtDate(r.last)}</td></tr>`).join('')}<tr><th colspan="3">Summe pro Monat</th><th class="r">${eur(a.rec.reduce((x, r) => x + r.perMonth, 0))}</th><th></th></tr></table>` : ''}`);
  }
  for (const d of rep.depots) {
    const val = d.positions.reduce((s, p) => s + (num(p.currentValue) || 0), 0), buy = d.positions.reduce((s, p) => s + (num(p.purchaseValue) || 0), 0);
    const buys = d.tx.filter((t) => /BUY|KAUF/i.test(JSON.stringify(t.transactionType || ''))), sells = d.tx.filter((t) => /SELL|VERKAUF/i.test(JSON.stringify(t.transactionType || '')));
    sec.push(`<h2>${esc(d.label)}</h2><table class="k"><tr><td>Depotwert (heute)</td><td class="r">${eur(val)}</td></tr><tr><td>Einstandswert</td><td class="r">${eur(buy)}</td></tr><tr><th>Gewinn/Verlust (unrealisiert)</th><th class="r">${eur(val - buy)}</th></tr>
<tr><td>Käufe im Zeitraum</td><td class="r">${buys.length} · ${eur(buys.reduce((s, t) => s + Math.abs(num(t.transactionValue) || 0), 0))}</td></tr><tr><td>Verkäufe im Zeitraum</td><td class="r">${sells.length} · ${eur(sells.reduce((s, t) => s + Math.abs(num(t.transactionValue) || 0), 0))}</td></tr></table>
${d.positions.length ? `<h3>Bestand</h3><table><tr><th>Wertpapier</th><th class="r">Stück</th><th class="r">Wert</th><th class="r">G/V</th></tr>${d.positions.map((p) => `<tr><td>${esc(p.instrument?.name || p.wkn)}</td><td class="r">${esc(p.quantity?.value)}</td><td class="r">${eur(num(p.currentValue))}</td><td class="r">${eur(num(p.profitLossPurchaseAbs))}</td></tr>`).join('')}</table>` : ''}`);
  }
  if (opts.documents) sec.push(`<h2>Postbox</h2><p>${rep.docs} Dokument(e) exportiert${rep.docsFailed ? `, ${rep.docsFailed} nicht abrufbar` : ''}.</p>`);
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Finance Console Bericht ${esc(period)}</title>
<style>body{font:14px/1.45 system-ui,Segoe UI,sans-serif;max-width:900px;margin:30px auto;padding:0 16px;color:#16201b}h1{color:#0b6b4b}h2{margin-top:34px;border-bottom:2px solid #0b6b4b;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin:8px 0 16px}td,th{padding:5px 8px;border-bottom:1px solid #dfe5e0;text-align:left}.r{text-align:right;font-variant-numeric:tabular-nums}.k{max-width:460px}.m{color:#5d6b63}.p{color:#117a45}.n{color:#c62828}
@media print{body{margin:0}h2{break-before:auto}table{break-inside:auto}}</style></head><body>
<h1>comdirect Bericht</h1><p class="m">Zeitraum: <b>${esc(period)}</b> · erstellt ${new Date().toLocaleString('de-DE', { timeZone: process.env.TZ || 'Europe/Berlin' })}</p>
${sec.join('\n')}
<p class="m" style="margin-top:40px">Kategorien und wiederkehrende Zahlungen werden automatisch per Regeln erkannt und sind ohne Gewähr.</p></body></html>`;
}
