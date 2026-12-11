// Monatsbericht (PDF), Steuer-Paket (ZIP) und Postbox -> Paperless-ngx.
import * as F from './fetchers.mjs';
import { Pdf, COLORS } from './pdf.mjs';
import { summarize, recurring, num, dateOf, counterparty, purpose, categorize, setOwnIbans, docType, docFileName, toCsv, UMBUCHUNG } from './public/shared.mjs';
import { addMonths, monthEnd, monthLabel, budgetStatus, radar, goalStatus, taxSummary, fsaStatus, dividendCalendar, vorabpauschale, costSummary, TAX_GROUPS, txKey, checklistStatus, suggestProfile } from './public/insights.mjs';
import { ensureNamed, uploadDocument } from './paperless.mjs';

const eur = (n) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }));
const pct = (n) => (n == null || !isFinite(n) ? '–' : (n >= 0 ? '+' : '') + n.toFixed(1).replace('.', ',') + ' %');
const fmtD = (d) => String(d || '').split('-').reverse().join('.');
const tz = () => process.env.TZ || 'Europe/Berlin';
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: tz() }).format(new Date());
const clr = (n) => (n < 0 ? COLORS.RED : n > 0 ? COLORS.GREEN : COLORS.INK);

/** Alle Girokonten-Umsaetze im Zeitraum (gebucht). */
async function loadAll(cd, from, to) {
  const accounts = await F.fetchAccounts(cd);
  setOwnIbans(accounts.map((a) => a.account?.iban));
  const per = [];
  for (const a of accounts) per.push({ a, tx: await F.fetchAccountTx(cd, a.accountId, { from, to, state: 'BOOKED' }) });
  return { accounts, per, tx: per.flatMap((x) => x.tx) };
}
async function loadPositions(cd) {
  const out = [];
  try { for (const d of await F.fetchDepots(cd)) out.push(...(await F.fetchPositions(cd, d.depotId))); } catch { /* kein Depot */ }
  return out;
}

// ---------------- Monatsbericht ----------------
export async function buildMonthlyReport(cd, month, ctx) {
  const { rules, settings = {}, history = [] } = ctx;
  const from = addMonths(month, -12) + '-01', to = monthEnd(month);
  const { accounts, tx } = await loadAll(cd, from, to);
  const positions = await loadPositions(cd);
  const inMonth = (m) => tx.filter((t) => dateOf(t.bookingDate).slice(0, 7) === m && categorize(t, rules) !== UMBUCHUNG);
  const cur = summarize(inMonth(month), rules), prev = summarize(inMonth(addMonths(month, -1)), rules), ly = summarize(inMonth(addMonths(month, -12)), rules);
  const asOf = new Date(to + 'T12:00:00');

  const pdf = new Pdf({ title: `Monatsbericht ${monthLabel(month)}`, footer: `Finance Console · Monatsbericht ${monthLabel(month)} · erstellt ${fmtD(today())}` });
  pdf.h1(`Monatsbericht ${monthLabel(month)}`, `${accounts.length} Konto/Konten${positions.length ? ' · ' + positions.length + ' Depotpositionen' : ''} · Umbuchungen zwischen eigenen Konten sind herausgerechnet`);
  const rate = cur.in ? cur.net / cur.in * 100 : null;
  pdf.kpis([
    { label: 'Eingänge', value: eur(cur.in), sub: `Vormonat ${eur(prev.in)}`, color: COLORS.GREEN },
    { label: 'Ausgaben', value: eur(cur.out), sub: `Vormonat ${eur(prev.out)} · Vorjahr ${eur(ly.out)}`, color: COLORS.RED },
    { label: 'Überschuss', value: eur(cur.net), sub: rate != null ? `Sparquote ${pct(rate)}` : '', color: clr(cur.net) },
  ]);
  const cash = accounts.reduce((s, a) => s + (num(a.balanceEUR) ?? num(a.balance) ?? 0), 0);
  const depot = positions.reduce((s, p) => s + (num(p.currentValue) || 0), 0);
  const hStart = [...history].filter((x) => x.d < month + '-01').pop(), hEnd = [...history].filter((x) => x.d <= to).pop();
  const wealthEnd = hEnd ? hEnd.cash + hEnd.depot : cash + depot;
  const wealthStart = hStart ? hStart.cash + hStart.depot : null;
  pdf.kpis([
    { label: 'Vermögen' + (hEnd ? ` (${fmtD(hEnd.d)})` : ' (heute)'), value: eur(wealthEnd), sub: wealthStart != null ? `Veränderung im Monat ${eur(wealthEnd - wealthStart)}` : 'Verlauf: Übersicht regelmäßig öffnen' },
    { label: 'Konten (heute)', value: eur(cash) },
    { label: 'Depot (heute)', value: eur(depot), sub: positions.length ? `G/V gesamt ${eur(positions.reduce((s, p) => s + (num(p.profitLossPurchaseAbs) || 0), 0))}` : '' },
  ]);

  pdf.h2('Einnahmen und Ausgaben der letzten 12 Monate');
  const months = []; for (let i = -11; i <= 0; i++) months.push(addMonths(month, i));
  const all = summarize(tx.filter((t) => categorize(t, rules) !== UMBUCHUNG), rules);
  pdf.columns(months.map((m) => { const x = all.months.find((y) => y.month === m) || { in: 0, out: 0 }; return { label: m.slice(5) + '/' + m.slice(2, 4), a: x.in, b: -x.out }; }));
  pdf.p('Grün = Eingänge, Rot = Ausgaben.', { size: 8 });

  pdf.h2('Ausgaben nach Kategorie');
  const outCats = cur.categories.filter((c) => c.sum < 0).slice(0, 14);
  const prevMap = Object.fromEntries(prev.categories.map((c) => [c.cat, c.sum]));
  pdf.table([{ label: 'Kategorie', w: 4 }, { label: 'Anzahl', w: 1, align: 'r' }, { label: monthLabel(month), w: 2, align: 'r' }, { label: 'Vormonat', w: 2, align: 'r' }, { label: 'Veränderung', w: 1.6, align: 'r' }],
    outCats.map((c) => { const p = prevMap[c.cat] || 0; const ch = p ? (c.sum / p - 1) * 100 : null; return [c.cat, String(c.count), eur(c.sum), eur(p), { text: pct(ch), color: ch == null ? COLORS.MUTED : ch > 10 ? COLORS.RED : ch < -10 ? COLORS.GREEN : COLORS.INK }]; }),
    { total: ['Summe', '', eur(cur.out), eur(prev.out), ''] });

  const budgets = settings.budgets || {};
  if (Object.keys(budgets).length) {
    pdf.h2('Budgets');
    const st = budgetStatus(tx, rules, budgets, asOf).filter((b) => b.limit);
    const col = { green: COLORS.GREEN, yellow: COLORS.YELLOW, red: COLORS.RED };
    pdf.bars(st.map((b) => ({ label: `${b.cat} (${eur(b.cur)} von ${eur(b.limit)})`, value: Math.min(b.cur, b.limit * 1.5), text: Math.round(b.used * 100) + ' %', color: col[b.level], textColor: col[b.level] })), { max: Math.max(...st.map((b) => Math.max(b.limit, Math.min(b.cur, b.limit * 1.5)))) });
  }

  const rec = recurring(tx);
  pdf.h2('Wiederkehrende Zahlungen und Abo-Radar');
  pdf.p(`${rec.length} wiederkehrende Zahlungen erkannt, zusammen ${eur(rec.reduce((s, r) => s + r.perMonth, 0))} pro Monat.`, { color: COLORS.INK });
  const alerts = radar(tx, asOf).filter((a) => a.date >= addMonths(month, -1) + '-01');
  if (alerts.length) pdf.table([{ label: 'Hinweis', w: 7 }, { label: 'Empfänger', w: 3 }], alerts.slice(0, 15).map((a) => [{ text: a.text, color: a.level === 'warn' ? COLORS.RED : COLORS.INK }, a.name]));
  else pdf.p('Keine Auffälligkeiten (Preiserhöhungen, Doppelabbuchungen, neue Lastschriften).');

  pdf.h2('Größte Ausgaben im Monat');
  const big = inMonth(month).filter((t) => (num(t.amount) || 0) < 0).sort((a, b) => num(a.amount) - num(b.amount)).slice(0, 10);
  pdf.table([{ label: 'Datum', w: 1.3 }, { label: 'Empfänger', w: 3.2 }, { label: 'Verwendungszweck', w: 4 }, { label: 'Betrag', w: 1.6, align: 'r' }],
    big.map((t) => [fmtD(dateOf(t.bookingDate)), counterparty(t).name || '–', purpose(t), { text: eur(num(t.amount)), color: COLORS.RED }]));

  if (positions.length) {
    pdf.h2('Depot');
    const top = [...positions].sort((a, b) => (num(b.currentValue) || 0) - (num(a.currentValue) || 0)).slice(0, 12);
    pdf.table([{ label: 'Wertpapier', w: 5 }, { label: 'Wert', w: 2, align: 'r' }, { label: 'G/V', w: 2, align: 'r' }, { label: 'Anteil', w: 1.2, align: 'r' }],
      top.map((p) => { const v = num(p.currentValue) || 0, g = num(p.profitLossPurchaseAbs) || 0; return [p.instrument?.name || p.wkn, eur(v), { text: eur(g), color: clr(g) }, (depot ? v / depot * 100 : 0).toFixed(1).replace('.', ',') + ' %']; }));
    const div = dividendCalendar(tx, rules, asOf);
    const inc = div.received.filter((x) => x.d.slice(0, 7) === month);
    pdf.p(`Kapitalerträge im Monat: ${eur(inc.reduce((s, x) => s + x.a, 0))} · letzte 12 Monate: ${eur(div.last12)}.`, { color: COLORS.INK });
  }

  const goals = settings.goals || [];
  if (goals.length) {
    pdf.h2('Sparziele');
    const bal = Object.fromEntries(accounts.map((a) => [a.accountId, num(a.balance) || 0]));
    pdf.bars(goals.map((g) => { const s = goalStatus(g, bal, asOf); return { label: `${g.name}: ${eur(s.current)} von ${eur(s.target)}${s.perMonth ? ' · nötig ' + eur(s.perMonth) + '/Monat' : ''}`, value: s.pct, text: Math.round(s.pct * 100) + ' %', color: s.done ? COLORS.GREEN : COLORS.BLUE }; }), { max: 1 });
  }
  pdf.space(6);
  pdf.p('Automatisch erstellt aus den comdirect-Daten. Kategorien, Abo-Erkennung und Hinweise beruhen auf Regeln und sind ohne Gewähr.', { size: 7.5 });
  return { pdf: pdf.buffer(), summary: { in: cur.in, out: cur.out, net: cur.net, alerts: alerts.length } };
}

// ---------------- Steuer-Paket ----------------
const TAX_DOC_IN_YEAR = /steuer|abrechnung|gutschrift|ausschüttung|ausschuettung|dividende|ertrag|vorabpauschale|kosten|zinsen|fälligkeit|faelligkeit|verlust/i;
const TAX_DOC_NEXT_YEAR = /steuer|jahres|ex.?post|kosteninformation|erträgnis|ertraegnis|verlust|vorabpauschale|depotauszug|finanzreport/i;

export async function buildTaxPack(cd, year, ctx, { withDocs = true } = {}) {
  const { rules, settings = {} } = ctx;
  const y = String(year);
  const { accounts, tx } = await loadAll(cd, `${y}-01-01`, `${y}-12-31`);
  const groups = taxSummary(tx, y, rules);
  const positions = await loadPositions(cd);
  const fsa = fsaStatus(tx, rules, y, Number(settings.tax?.fsa) || 1000);
  const files = [];

  const pdf = new Pdf({ title: `Steuer-Übersicht ${y}`, footer: `Finance Console · Steuer-Übersicht ${y} · erstellt ${fmtD(today())} · ohne Gewähr, keine Steuerberatung` });
  pdf.h1(`Steuer-Übersicht ${y}`, `Vorsortierte Zahlungen aus ${accounts.length} Konto/Konten – Grundlage für dich oder deinen Steuerberater`);
  pdf.p('Diese Übersicht ersetzt keine Belege. Maßgeblich sind Rechnungen, Zuwendungsbestätigungen und die Jahressteuerbescheinigung der comdirect. Die Zuordnung erfolgt automatisch über Stichwörter und Kategorien – bitte prüfen.');
  pdf.table([{ label: 'Bereich', w: 4.2 }, { label: 'Formular', w: 2.8 }, { label: 'Anzahl', w: 1, align: 'r' }, { label: 'Summe', w: 2, align: 'r' }],
    groups.map((g) => [g.label, g.anlage || '', String(g.items.length), { text: eur(g.sum), color: g.items.length ? COLORS.INK : COLORS.MUTED }]));
  // Beleg-Checkliste: Profil aus den Einstellungen (sonst Vorschlag aus den Bankdaten), Stand des Jahres
  const prof = { ...suggestProfile(groups), ...(settings.tax?.profile || {}) };
  const cl = checklistStatus(groups, prof, settings.tax?.check?.[y] || {});
  pdf.h2(`Beleg-Checkliste ${y} – ${cl.done} von ${cl.total} erledigt`);
  pdf.p('Welche Belege für die Erklärung gebraucht werden. „Bankdaten“ zeigt, wo passende Zahlungen gefunden wurden.', { size: 8.5 });
  pdf.table([{ label: 'Bereich', w: 2.3 }, { label: 'Beleg', w: 5.2 }, { label: 'Stand', w: 1.4 }, { label: 'Bankdaten', w: 2 }],
    cl.items.filter((i) => i.relevant && i.state !== 'na').map((i) => [i.sec, i.label, { text: i.state === 'done' ? 'erledigt' : 'offen', color: i.state === 'done' ? COLORS.GREEN : COLORS.INK }, i.hits ? `${i.hits} × · ${eur(i.sum)}` : '']));
  pdf.h2('Kapitalerträge und Freistellungsauftrag');
  pdf.kpis([
    { label: 'Zinsen/Dividenden (Gutschriften)', value: eur(fsa.income) },
    { label: 'Freistellungsauftrag', value: eur(fsa.fsa), sub: fsa.exceeded ? 'ausgeschöpft' : `rechnerisch frei: ${eur(fsa.rest)}` },
    { label: 'Fonds/ETF-Positionen', value: String(positions.filter((p) => /etf|fonds|fund|ishares|xtrackers|vanguard|amundi/i.test(p.instrument?.name || '')).length), sub: 'Vorabpauschale: siehe Steuerbescheinigung' },
  ]);
  for (const g of groups) {
    if (!g.items.length) continue;
    pdf.h2(g.label);
    if (g.hint) pdf.p(g.hint, { size: 8.5 });
    pdf.table([{ label: 'Datum', w: 1.3 }, { label: 'Empfänger/Auftraggeber', w: 3 }, { label: 'Verwendungszweck', w: 4.4 }, { label: 'Betrag', w: 1.6, align: 'r' }],
      g.items.sort((a, b) => dateOf(a.bookingDate).localeCompare(dateOf(b.bookingDate))).map((t) => [fmtD(dateOf(t.bookingDate)), counterparty(t).name || '–', purpose(t), { text: eur(num(t.amount)), color: clr(num(t.amount)) }]),
      { total: ['Summe', '', '', eur(g.sum)] });
  }
  files.push({ name: `steuer_${y}/Steuer-Uebersicht_${y}.pdf`, data: pdf.buffer() });

  const cols = [
    { label: 'Bereich', get: (r) => r.g }, { label: 'Buchungstag', get: (r) => dateOf(r.t.bookingDate) }, { label: 'Betrag', get: (r) => num(r.t.amount), type: 'num' },
    { label: 'Gegenpartei', get: (r) => counterparty(r.t).name }, { label: 'IBAN', get: (r) => counterparty(r.t).iban }, { label: 'Verwendungszweck', get: (r) => purpose(r.t) },
    { label: 'Kategorie', get: (r) => categorize(r.t, rules) }, { label: 'Notiz', get: (r) => ctx.notes?.[txKey(r.t)]?.n || '' }, { label: 'Tags', get: (r) => (ctx.notes?.[txKey(r.t)]?.t || []).join(', ') },
  ];
  files.push({ name: `steuer_${y}/Zahlungen_${y}.csv`, data: toCsv(cols, groups.flatMap((g) => g.items.map((t) => ({ g: g.label, t }))), 'de') });

  let docs = 0, failed = 0;
  if (withDocs) {
    let list = [];
    try { list = await F.fetchDocumentList(cd, { from: `${y}-01-01`, to: `${Number(y) + 1}-06-30` }); } catch { list = []; }
    // Dokumente, die ausdruecklich ein anderes Jahr nennen (z. B. "Jahressteuerbescheinigung 2025" im Jahr 2026), gehoeren zu jenem Jahr
    const otherYear = (n) => { const ys = String(n || '').match(/\b20\d\d\b/g); return !!ys && !ys.includes(y); };
    list = list.filter((d) => !d.advertisement && !otherYear(d.name) && (dateOf(d.dateCreation).startsWith(y) ? TAX_DOC_IN_YEAR.test(d.name || '') : TAX_DOC_NEXT_YEAR.test(d.name || '')));
    for (const d of list.slice(0, 250)) {
      const r = await F.fetchDocument(cd, d);
      if (!r) { failed++; continue; }
      files.push({ name: `steuer_${y}/postbox/${docType(d).replace(/[^\wäöüÄÖÜß -]+/g, '').slice(0, 40)}/${docFileName(d, r.ext)}`, data: r.buf });
      docs++;
    }
  }
  files.push({ name: `steuer_${y}/LIESMICH.txt`, data: [
    `Steuer-Paket ${y} – erstellt ${fmtD(today())} mit der Finance Console`, '',
    'Inhalt:', `- Steuer-Uebersicht_${y}.pdf: vorsortierte Zahlungen nach steuerlichen Bereichen`, `- Zahlungen_${y}.csv: dieselben Zahlungen als Tabelle (Excel)`,
    `- postbox/: ${docs} steuerrelevante Dokumente aus der comdirect-Postbox (Abrechnungen, Gutschriften, Steuerbescheinigung, Ex-post-Kosteninformation)`, '',
    'Hinweise:', '- Die Zuordnung erfolgt automatisch und ersetzt keine Prüfung.', '- Die Beleg-Checkliste in der PDF zeigt, welche Belege noch fehlen (Stand aus der App).', '- Rechnungen (z. B. Handwerker) und Spendenquittungen liegen nicht bei der Bank – bitte ergänzen.',
    '- Die Jahressteuerbescheinigung erscheint meist im Februar/März des Folgejahres. Fehlt sie, Paket später erneut erzeugen.',
    failed ? `- ${failed} Dokument(e) konnten nicht abgerufen werden.` : '',
  ].join('\r\n') });
  return { files, info: { groups: groups.map((g) => ({ id: g.id, label: g.label, count: g.items.length, sum: g.sum })), docs, failed, fsa } };
}

// ---------------- Postbox -> Paperless ----------------
export async function syncPaperless(cd, cfg, state, { limit = 100, log = () => {} } = {}) {
  const since = /^\d{4}-\d{2}-\d{2}$/.test(cfg.since || '') ? cfg.since : null;
  const list = await F.fetchDocumentList(cd, { from: since });
  const done = new Set(state.synced || []);
  const todo = list.filter((d) => !done.has(d.documentId) && !(cfg.noAds !== false && d.advertisement)).sort((a, b) => dateOf(a.dateCreation).localeCompare(dateOf(b.dateCreation)));
  const res = { found: list.length, todo: todo.length, uploaded: 0, failed: 0, errors: [] };
  if (!todo.length) return res;
  const cache = new Map();
  const tagIds = [];
  for (const t of String(cfg.tags || 'comdirect').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 5)) tagIds.push(await ensureNamed(cfg, 'tags', t, cache));
  const corr = cfg.correspondent ? await ensureNamed(cfg, 'correspondents', cfg.correspondent, cache) : null;
  for (const d of todo.slice(0, limit)) {
    try {
      const r = await F.fetchDocument(cd, d);
      if (!r) { res.failed++; res.errors.push(`${d.name}: bei comdirect nicht abrufbar`); continue; }
      if (r.ext !== 'pdf') { done.add(d.documentId); state.synced = [...done].slice(-5000); res.skipped = (res.skipped || 0) + 1; continue; } // Paperless verarbeitet nur PDFs zuverlaessig
      const dt = cfg.docTypes !== false ? await ensureNamed(cfg, 'document_types', docType(d), cache) : null;
      await uploadDocument(cfg, { buf: r.buf, filename: docFileName(d, r.ext), mime: r.ext === 'html' ? 'text/html' : 'application/pdf', title: String(d.name || 'comdirect Dokument').slice(0, 120), created: dateOf(d.dateCreation) || undefined, tags: tagIds, documentType: dt, correspondent: corr });
      done.add(d.documentId); res.uploaded++;
      state.synced = [...done].slice(-5000);
    } catch (e) {
      if (e.reconnect || e.status === 401) throw e;
      res.failed++; res.errors.push(`${d.name}: ${e.message}`); log('Paperless: ' + e.message);
      if (res.failed >= 5 && !res.uploaded) break; // Konfiguration offenbar falsch
    }
  }
  return res;
}

/** Postbox-Dokumente als bereits uebertragen markieren (z. B. Altbestand ueberspringen). */
export async function markAllSynced(cd, state, since) {
  const list = await F.fetchDocumentList(cd, { from: since || null });
  state.synced = [...new Set([...(state.synced || []), ...list.map((d) => d.documentId)])].slice(-5000);
  return list.length;
}
