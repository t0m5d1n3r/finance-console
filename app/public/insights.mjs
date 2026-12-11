// Auswertungen fuer Planung, Steuern und Depot (gemeinsam fuer Browser und Server, ohne Abhaengigkeiten).
import { num, dateOf, iso, counterparty, purpose, categorize, recurring, recKey, UMBUCHUNG } from './shared.mjs';

// ---------------- Helfer ----------------
const DAY = 86400000;
export const monthOf = (d) => String(d || '').slice(0, 7);
export function addMonths(mk, n) { const [y, m] = mk.split('-').map(Number); const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; }
export const daysInMonth = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(y, m, 0).getDate(); };
export const monthEnd = (mk) => `${mk}-${String(daysInMonth(mk)).padStart(2, '0')}`;
const addDays = (d, n) => iso(new Date(Date.parse(d + 'T12:00:00') + n * DAY));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / DAY);
const median = (xs) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const amount = (t) => num(t.amount) ?? 0;
/** Buchungsdatum; vorgemerkte Umsaetze ohne Datum zaehlen zu "heute". */
export const txDate = (t, today = iso(new Date())) => dateOf(t.bookingDate || t.valutaDate) || (t.bookingStatus === 'NOTBOOKED' ? today : '');
const hay = (t) => `${counterparty(t).name} ${purpose(t)} ${t.transactionType?.text || ''}`.toLowerCase();
export const MONTHS_DE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthLabel = (mk) => `${MONTHS_DE[Number(mk.slice(5, 7)) - 1]} ${mk.slice(0, 4)}`;

/** Stabiler Schluessel eines Umsatzes (fuer Notizen/Tags). */
export function txKey(t) {
  if (t.reference) return 'r:' + String(t.reference).slice(0, 70);
  const s = [dateOf(t.bookingDate || t.valutaDate), amount(t), counterparty(t).name, purpose(t).slice(0, 60)].join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'h:' + h.toString(16);
}

// ---------------- Budgets ----------------
/** Ausgaben je Kategorie: aktueller Monat, Vormonat, gleicher Monat im Vorjahr – mit Ampel gegen das Monatsbudget. */
export function budgetStatus(tx, rules, budgets = {}, today = new Date()) {
  const t0 = iso(today); const cur = monthOf(t0), prev = addMonths(cur, -1), ly = addMonths(cur, -12);
  const pace = today.getDate() / daysInMonth(cur);
  const sums = {};
  for (const t of tx) {
    const a = amount(t); if (a >= 0) continue;
    const m = monthOf(txDate(t, t0)); const k = m === cur ? 'cur' : m === prev ? 'prev' : m === ly ? 'ly' : null;
    if (!k) continue;
    const c = categorize(t, rules); if (c === UMBUCHUNG) continue;
    (sums[c] ||= { cur: 0, prev: 0, ly: 0 })[k] += -a;
  }
  const cats = new Set([...Object.keys(budgets || {}).filter((c) => Number(budgets[c]) > 0), ...Object.keys(sums)]);
  return [...cats].map((cat) => {
    const s = sums[cat] || { cur: 0, prev: 0, ly: 0 }; const limit = Number(budgets?.[cat]) || 0;
    const projected = pace > 0 ? s.cur / pace : s.cur;
    let level = null;
    if (limit) level = s.cur > limit ? 'red' : (s.cur >= limit * 0.8 || projected > limit * 1.1) ? 'yellow' : 'green';
    return { cat, limit, ...s, used: limit ? s.cur / limit : null, projected, level };
  }).sort((a, b) => (b.limit > 0) - (a.limit > 0) || b.cur - a.cur);
}

// ---------------- Abo- und Vertrags-Radar ----------------
export function radar(tx, today = new Date()) {
  const t0 = iso(today); const ago = (d) => daysBetween(d, t0);
  const alerts = [];
  const rec = recurring(tx);
  for (const r of rec) {
    const h = r.history; const last = h[h.length - 1];
    // letzter Preiswechsel: ab wann gilt der aktuelle Betrag, und war der Betrag davor fest?
    const same = (x, y) => Math.abs(x - y) <= Math.max(0.01, y * 0.01);
    let j = h.length - 1; while (j > 0 && same(h[j - 1].a, last.a)) j--;
    const prev3 = h.slice(0, j).slice(-3).map((x) => x.a);
    const before = prev3.length ? median(prev3) : last.a;
    // Preisvergleich nur fuer feste Betraege (Abos/Vertraege), nicht fuer schwankende Einkaeufe
    const fixed = (prev3.length >= 2 && prev3.every((x) => same(x, before))) || (j === 0 && h.length >= 3);
    const perYear = r.amount ? (r.perMonth / r.amount) * 12 : 12;
    if (!fixed) { if (ago(h[0].d) <= 100) alerts.push({ type: 'new', level: 'info', name: r.name, key: r.key, date: h[0].d, text: `Neue wiederkehrende Zahlung (${r.interval}, ca. ${eur(r.amount)}) seit ${fmtD(h[0].d)}` }); continue; }
    const changed = h[j].d;
    if (before && last.a > before * 1.02 && last.a - before >= 0.5 && ago(changed) <= 120) {
      alerts.push({ type: 'price', level: 'warn', name: r.name, key: r.key, date: changed, text: `Preiserhöhung: ${eur(before)} → ${eur(last.a)} (+${((last.a / before - 1) * 100).toFixed(1).replace('.', ',')} %, ≈ ${eur((last.a - before) * perYear)} pro Jahr mehr)` });
    }
    if (before && last.a < before * 0.98 && before - last.a >= 0.5 && ago(changed) <= 120) {
      alerts.push({ type: 'cheaper', level: 'info', name: r.name, key: r.key, date: changed, text: `Günstiger geworden: ${eur(before)} → ${eur(last.a)}` });
    }
    if (ago(h[0].d) <= 100) alerts.push({ type: 'new', level: 'info', name: r.name, key: r.key, date: h[0].d, text: `Neue wiederkehrende Zahlung (${r.interval}, ${eur(r.amount)}) seit ${fmtD(h[0].d)}` });
    if (r.next < t0 && ago(r.next) > Math.max(10, r.gapDays * 0.4) && ago(r.next) < r.gapDays * 2.5) {
      alerts.push({ type: 'missing', level: 'info', name: r.name, key: r.key, date: r.next, text: `Erwartete Zahlung (${eur(r.amount)}, fällig ca. ${fmtD(r.next)}) ist ausgeblieben – gekündigt oder umgestellt?` });
    }
  }
  // doppelte Abbuchungen: gleicher Empfaenger, gleicher Betrag, hoechstens 3 Tage auseinander
  const outs = tx.filter((t) => amount(t) < -0.99 && dateOf(t.bookingDate) && ago(dateOf(t.bookingDate)) <= 60)
    .filter((t) => !/bargeld|geldautomat|gaa|umbuchung|übertrag|uebertrag/i.test(`${t.transactionType?.text || ''} ${categorize(t)}`))
    .map((t) => ({ t, d: dateOf(t.bookingDate), k: recKey(t) + '|' + amount(t).toFixed(2) })).sort((a, b) => a.k.localeCompare(b.k) || a.d.localeCompare(b.d));
  for (let i = 1; i < outs.length; i++) {
    const a = outs[i - 1], b = outs[i];
    if (a.k === b.k && a.k[0] !== '|' && daysBetween(a.d, b.d) <= 3 && purpose(a.t) !== '' && (a.t.directDebitMandateId || purpose(a.t) === purpose(b.t))) {
      alerts.push({ type: 'double', level: 'warn', name: counterparty(b.t).name, key: recKey(b.t), dates: [a.d, b.d], amount: amount(b.t), date: b.d, text: `Mögliche Doppelabbuchung: 2× ${eur(-amount(b.t))} am ${fmtD(a.d)} und ${fmtD(b.d)}` });
    }
  }
  // neue Lastschrift-Glaeubiger (erstmals in den letzten 45 Tagen, bei mind. 4 Monaten Vorlauf)
  const first = new Map(); let oldest = t0;
  for (const t of tx) {
    const d = dateOf(t.bookingDate); if (!d) continue; if (d < oldest) oldest = d;
    const id = t.directDebitCreditorId; if (!id || amount(t) >= 0) continue;
    const f = first.get(id); if (!f || d < f.d) first.set(id, { d, t });
  }
  if (ago(oldest) > 120) for (const { d, t } of first.values()) if (ago(d) <= 45) alerts.push({ type: 'creditor', level: 'info', name: counterparty(t).name, key: recKey(t), dates: [d], date: d, text: `Neuer Lastschrift-Empfänger seit ${fmtD(d)} (${eur(-amount(t))}) – kennst du ihn?` });
  const order = { double: 0, price: 1, creditor: 2, missing: 3, new: 4, cheaper: 5 };
  return alerts.sort((a, b) => order[a.type] - order[b.type] || b.date.localeCompare(a.date));
}
const eur = (n) => Number(n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const fmtD = (d) => String(d || '').split('-').reverse().join('.');

// ---------------- Kontostand-Prognose ----------------
/** Erwarteter Kontostand am Monatsende: Saldo + bekannte wiederkehrende Ein-/Ausgaenge + durchschnittliche variable Ausgaben. */
export function forecast(balance, tx, today = new Date()) {
  const t0 = iso(today); const mk = monthOf(t0); const end = monthEnd(mk);
  const events = [];
  const recOut = recurring(tx), recIn = recurring(tx, { incoming: true });
  const plan = (r, sign) => {
    let d = r.next;
    while (d < t0 && daysBetween(d, t0) > 5) d = addDays(d, Math.round(r.gapDays));
    for (let i = 0; i < 40 && d <= end; i++) { events.push({ d: d < t0 ? t0 : d, a: sign * r.amount, name: r.name }); d = addDays(d, Math.round(r.gapDays)); }
  };
  recOut.forEach((r) => plan(r, -1)); recIn.forEach((r) => plan(r, 1));
  // variable Ausgaben: alles Ausgehende der letzten 90 Tage ohne wiederkehrende Empfaenger und ohne Umbuchungen
  const recKeys = new Set(recOut.map((r) => r.key));
  const from = addDays(t0, -90);
  const variable = tx.filter((t) => { const d = dateOf(t.bookingDate); return d && d >= from && d < t0 && amount(t) < 0 && !recKeys.has(recKey(t)) && categorize(t) !== UMBUCHUNG; })
    .reduce((s, t) => s - amount(t), 0);
  const varDaily = variable / 90; const remaining = Math.max(0, daysBetween(t0, end));
  events.sort((a, b) => a.d.localeCompare(b.d));
  const points = []; let bal = balance;
  for (let i = 0; i <= remaining; i++) {
    const d = addDays(t0, i);
    for (const e of events) if (e.d === d) bal += e.a;
    if (i > 0) bal -= varDaily;
    points.push({ x: d, y: bal });
  }
  const sumIn = events.filter((e) => e.a > 0).reduce((s, e) => s + e.a, 0), sumOut = events.filter((e) => e.a < 0).reduce((s, e) => s + e.a, 0);
  return { start: balance, end: bal, events, varDaily, remaining, sumIn, sumOut, varTotal: varDaily * remaining, points, low: Math.min(...points.map((p) => p.y)) };
}

// ---------------- Sparziele ----------------
export function goalStatus(g, balances = {}, today = new Date()) {
  const current = g.accountId && balances[g.accountId] != null ? balances[g.accountId] : Number(g.saved) || 0;
  const target = Number(g.target) || 0; const rest = Math.max(0, target - current);
  let months = null, perMonth = null;
  if (g.deadline) { const t0 = iso(today); months = Math.max(0, (Number(g.deadline.slice(0, 4)) - Number(t0.slice(0, 4))) * 12 + Number(g.deadline.slice(5, 7)) - Number(t0.slice(5, 7))); perMonth = months > 0 ? rest / months : rest; }
  return { current, target, rest, pct: target ? Math.min(1, current / target) : 0, months, perMonth, done: target > 0 && current >= target };
}

// ---------------- Tags & Notizen ----------------
export function tagSummary(tx, notes = {}) {
  const m = new Map();
  for (const t of tx) {
    const n = notes[txKey(t)]; if (!n?.t?.length) continue;
    for (const tag of n.t) { const x = m.get(tag) || { tag, sum: 0, count: 0, in: 0, out: 0 }; const a = amount(t); x.sum += a; x.count++; if (a >= 0) x.in += a; else x.out += a; m.set(tag, x); }
  }
  return [...m.values()].sort((a, b) => a.sum - b.sum);
}

// ---------------- Steuern ----------------
const R = (s) => new RegExp(s, 'i');
// Reihenfolge zaehlt: die erste passende Gruppe gewinnt (spezielle vor allgemeinen).
// Betraege/Grenzen: Rechtsstand 2025/2026, ohne Gewaehr.
export const TAX_GROUPS = [
  { id: 'steuern', label: 'Zahlungen an/vom Finanzamt', anlage: 'Hauptvordruck', hint: 'Vorauszahlungen, Nachzahlungen, Erstattungen', dir: '', test: (t, c, h) => c === 'Steuern & Abgaben' || c === 'Steuererstattung' || /finanzamt|bundeskasse/.test(h) },
  { id: 'lohnersatz', label: 'Lohnersatzleistungen (Progressionsvorbehalt)', anlage: 'Anlage N', hint: 'Elterngeld, Krankengeld, Arbeitslosen-, Kurzarbeiter-, Mutterschaftsgeld sind steuerfrei, erhöhen aber den Steuersatz – müssen angegeben werden', dir: 'in', test: (t, c, h) => /elterngeld|krankengeld|kurzarbeitergeld|arbeitslosengeld|mutterschaftsgeld|insolvenzgeld|verletztengeld|übergangsgeld|uebergangsgeld/.test(h) },
  { id: 'rente', label: 'Renten & Pensionen', anlage: 'Anlage R', hint: 'Maßgeblich ist die Rentenbezugsmitteilung (in ELSTER abrufbar)', dir: 'in', test: (t, c, h) => /rentenzahlung|deutsche rentenversicherung|drv bund|betriebsrente|versorgungsbezug|\brente\b|altersrente|witwenrente|pension\b/.test(h) },
  { id: 'miete', label: 'Mieteinnahmen', anlage: 'Anlage V', hint: 'Dazu gehören auch die Kosten: Grundsteuer, Reparaturen, Darlehenszinsen, Verwaltung, AfA', dir: 'in', test: (t, c, h) => /\bmiete\b|mieteinnahme|kaltmiete|warmmiete|\bpacht\b|nebenkostenvorauszahlung/.test(h) },
  { id: 'kapital', label: 'Kapitalerträge (Zinsen, Dividenden)', anlage: 'Anlage KAP', hint: 'Maßgeblich ist die Jahressteuerbescheinigung der Bank', dir: 'in', test: (t, c) => c === 'Zinsen & Dividenden' },
  { id: 'krypto', label: 'Krypto-Börsen', anlage: 'Anlage SO', hint: 'Verkäufe/Tausch innerhalb eines Jahres nach Kauf sind steuerpflichtig (Freigrenze 1.000 € für alle privaten Veräußerungsgeschäfte) – Transaktionshistorie der Börse exportieren', dir: '', test: (t, c, h) => /bitpanda|coinbase|kraken|binance|bison|bitvavo|bitstamp|crypto\.com|nuri|bsdex/.test(h) },
  { id: 'kirche', label: 'Kirchensteuer (direkt gezahlt)', anlage: 'Sonderausgaben', hint: 'Nur selbst gezahlte (z. B. Nachzahlung); über den Lohn einbehaltene steht auf der Lohnsteuerbescheinigung', dir: 'out', test: (t, c, h) => /kirchensteuer|kirchgeld/.test(h) },
  { id: 'vorsorge', label: 'Altersvorsorge (Riester, Rürup, freiwillige Rente)', anlage: 'Anlage AV / Vorsorgeaufwand', hint: 'Riester: Anlage AV mit Anbieterbescheinigung; Rürup/Basisrente und freiwillige gesetzliche Rentenbeiträge: Vorsorgeaufwand. Private Rentenversicherung ist meist nicht absetzbar', dir: 'out', test: (t, c, h) => /riester|rürup|ruerup|basisrente|direktversicherung|pensionskasse|deutsche rentenversicherung|drv bund|freiwillige.{0,20}rente/.test(h) },
  { id: 'kranken', label: 'Kranken- & Pflegeversicherung', anlage: 'Anlage Vorsorgeaufwand', hint: 'Basisabsicherung voll absetzbar. Bei Arbeitnehmern meist schon über Arbeitgeber gemeldet – wichtig sind selbst gezahlte Beiträge (privat, freiwillig, Kinder, Wahltarife) und Erstattungen/Bonuszahlungen', dir: '', test: (t, c, h) => /krankenkasse|krankenversicherung|krankenvers\b|pflegeversicherung|pflegepflichtvers|\baok\b|barmer|techniker krankenkasse|\bdak\b|\bikk\b|\bbkk\b|knappschaft|debeka|signal iduna|hallesche|\bhuk.{0,10}kranken|allianz private kranken|central kranken|dkv\b/.test(h) },
  { id: 'spenden', label: 'Spenden & Mitgliedsbeiträge', anlage: 'Sonderausgaben', hint: 'Bis 300 € je Spende genügt der Kontoauszug, darüber Zuwendungsbestätigung. Parteispenden: Steuerermäßigung nach § 34g', dir: 'out', test: (t, c, h) => c === 'Spenden' || /spende|zuwendung|förderverein|foerderverein|parteibeitrag/.test(h) },
  { id: 'unterhalt', label: 'Unterhaltszahlungen', anlage: 'Anlage U / Anlage Unterhalt', hint: 'Unterhalt an Ex-Partner: bis 13.805 € als Sonderausgabe (Realsplitting, Zustimmung nötig). Unterhalt an bedürftige Angehörige: außergewöhnliche Belastung. Kindesunterhalt ist nicht absetzbar', dir: 'out', test: (t, c, h) => /unterhalt(?!ung)/.test(h) && !/kindesunterhalt|unterhaltsvorschuss/.test(h) },
  { id: 'schulgeld', label: 'Schulgeld (Privatschule)', anlage: 'Anlage Kind', hint: '30 % absetzbar, max. 5.000 € je Kind – ohne Kosten für Verpflegung/Betreuung', dir: 'out', test: (t, c, h) => /schulgeld|privatschule|ersatzschule|waldorfschule|montessori|internat\b/.test(h) },
  { id: 'kinder', label: 'Kinderbetreuung', anlage: 'Anlage Kind', hint: 'Ab 2025: 80 % der Kosten, max. 4.800 € je Kind (bis 14 Jahre); nur unbare Zahlung, ohne Essensgeld', dir: 'out', test: (t, c, h) => /kita\b|kindergarten|kindertages|\bhort\b|tagesmutter|tagespflege|babysitter|ganztagsbetreuung|\bogs\b|kinderbetreuung|elternbeitrag/.test(h) },
  { id: 'nebenkosten', label: 'Nebenkosten-/Hausgeldabrechnung', anlage: 'Haushaltsnahe Aufwendungen', hint: 'Oft vergessen: Hausmeister, Treppenhausreinigung, Gartenpflege, Schornsteinfeger, Wartungen in der Abrechnung zählen nach § 35a – Anteile vom Vermieter/Verwalter ausweisen lassen', dir: '', test: (t, c, h) => /nebenkostenabrechnung|betriebskostenabrechnung|heizkostenabrechnung|nebenkosten.{0,20}(nachzahlung|abrechnung|guthaben|erstattung)|(nachzahlung|guthaben).{0,20}nebenkosten|hausgeld|wohngeldabrechnung|jahresabrechnung.{0,20}(weg|wohnungseigentum)/.test(h) },
  { id: 'umzug', label: 'Umzug', anlage: 'Anlage N / Haushaltsnahe Aufwendungen', hint: 'Beruflich veranlasst: Werbungskosten (inkl. Umzugspauschale). Privat: Umzugsunternehmen als haushaltsnahe Dienstleistung (20 % des Arbeitslohns)', dir: 'out', test: (t, c, h) => /umzug|spedition|möbeltransport|moebeltransport/.test(h) },
  { id: 'handwerker', label: 'Handwerkerleistungen (§ 35a Abs. 3 EStG)', anlage: 'Haushaltsnahe Aufwendungen', hint: '20 % der Arbeitskosten, max. 1.200 € Steuerermäßigung; Rechnung mit ausgewiesenem Arbeitslohn + Überweisung nötig. Bei energetischer Sanierung des Eigenheims alternativ § 35c prüfen', dir: 'out', test: (t, c, h) => c === 'Handwerker' || /handwerk|elektro(?!nik|markt|ger|n\b|auto|fahr|roller|smog)|elektriker|sanitär|sanitaer|heizungsbau|installateur|malerbetrieb|maler |dachdecker|fliesen|tischlerei|schreinerei|zimmerei|schlüsseldienst|schluesseldienst|schornsteinfeger|rohrreinigung|glaserei|haustechnik|gartenbau|galabau|bedachung/.test(h) },
  { id: 'haushalt', label: 'Haushaltsnahe Dienstleistungen (§ 35a Abs. 2)', anlage: 'Haushaltsnahe Aufwendungen', hint: '20 % des Arbeitslohns, max. 4.000 € Steuerermäßigung; Minijob im Haushalt max. 510 €', dir: 'out', test: (t, c, h) => /gebäudereinigung|gebaeudereinigung|reinigungsservice|putzhilfe|hausmeister|gartenpflege|winterdienst|haushaltshilfe|pflegedienst|helpling|treppenhausreinigung|minijob-zentrale|minijobzentrale|tierbetreuung|hundesitter|gassi/.test(h) },
  { id: 'fahrt', label: 'Fahrtkosten Arbeit (ÖPNV/Bahn)', anlage: 'Anlage N', hint: 'Entfernungspauschale (ab 2026: 0,38 € je Entfernungs-km ab dem 1. km). Tatsächliche ÖPNV-Kosten nur, wenn sie höher sind', dir: 'out', test: (t, c, h) => /deutschlandticket|d-ticket|jobticket|monatskarte|bahncard|zeitkarte/.test(h) },
  { id: 'beratung', label: 'Steuerberatung', anlage: 'Anlage N (anteilig)', hint: 'Anteil für Arbeitnehmer-Einkünfte sind Werbungskosten', dir: 'out', test: (t, c, h) => /steuerberat|lohnsteuerhilfe|steuerbüro|steuerbuero/.test(h) },
  { id: 'werbung', label: 'Mögliche Werbungskosten', anlage: 'Anlage N', hint: 'Arbeitsmittel (bis 952 € brutto sofort absetzbar), Fortbildung, Fachliteratur, Gewerkschaft, Berufsverband, Bewerbungen – lohnt sich erst über 1.230 € Arbeitnehmer-Pauschbetrag', dir: 'out', test: (t, c, h) => /gewerkschaft|ver\.?di\b|ig metall|berufsverband|fortbildung|weiterbildung|seminar|fachliteratur|fachbuch|arbeitsmittel|bewerbung|kammerbeitrag|\bihk\b|handwerkskammer|ärztekammer|aerztekammer|rechtsanwaltskammer/.test(h) },
  { id: 'versicherung', label: 'Weitere Versicherungen', anlage: 'Anlage Vorsorgeaufwand', hint: 'Haftpflicht-, Unfall-, BU- und Risikolebensversicherung (Höchstbetrag meist schon durch KV ausgeschöpft); Hausrat/Kasko nicht absetzbar', dir: 'out', test: (t, c) => c === 'Versicherungen' },
  { id: 'gesundheit', label: 'Krankheitskosten', anlage: 'Außergewöhnliche Belastungen', hint: 'Zahnersatz, Brille, Zuzahlungen, Therapien – nur oberhalb der zumutbaren Belastung (1–7 % der Einkünfte)', dir: 'out', test: (t, c) => c === 'Gesundheit' },
];

// ---------------- Beleg-Checkliste ----------------
export const TAX_PROFILE = [
  ['job', 'Arbeitnehmer'], ['kids', 'Kinder'], ['owner', 'Wohneigentum (selbst bewohnt)'], ['rent', 'Vermietung'],
  ['pension', 'Rente/Pension'], ['crypto', 'Krypto'], ['abroad', 'Konten/Depots im Ausland'], ['self', 'Selbständig/Nebentätigkeit'],
];
// when: Profil-Schluessel (nur relevant, wenn zutreffend); groups: Zahlungsgruppen als Hinweis aus den Bankdaten
export const TAX_CHECKLIST = [
  { sec: 'Grundlagen', id: 'vast', label: 'Belegabruf in ELSTER (vorausgefüllte Steuererklärung)', hint: 'Lohnsteuer-, Renten-, Kranken- und Riesterdaten, die dem Finanzamt schon vorliegen' },
  { sec: 'Grundlagen', id: 'bescheid', label: 'Steuerbescheid des Vorjahres', hint: 'Verlustvorträge, Vorauszahlungen, Hinweise des Finanzamts', groups: ['steuern'] },
  { sec: 'Arbeit', id: 'lstb', when: 'job', label: 'Lohnsteuerbescheinigung', hint: 'vom Arbeitgeber, auch in ELSTER abrufbar' },
  { sec: 'Arbeit', id: 'fahrten', when: 'job', label: 'Arbeitstage und Entfernung zur Arbeit', hint: 'Entfernungspauschale; ggf. Jobticket/Deutschlandticket', groups: ['fahrt'] },
  { sec: 'Arbeit', id: 'homeoffice', when: 'job', label: 'Homeoffice-Tage', hint: '6 € pro Tag, max. 210 Tage = 1.260 €' },
  { sec: 'Arbeit', id: 'arbeitsmittel', when: 'job', label: 'Arbeitsmittel, Fachliteratur, Fortbildung, Beiträge', hint: 'Rechnungen; Gewerkschaft/Berufsverband', groups: ['werbung'] },
  { sec: 'Arbeit', id: 'reisen', when: 'job', label: 'Dienstreisen, doppelte Haushaltsführung', hint: 'nur soweit nicht vom Arbeitgeber erstattet' },
  { sec: 'Arbeit', id: 'umzug', when: 'job', label: 'Beruflicher Umzug', hint: 'Rechnungen; Umzugskostenpauschale', groups: ['umzug'] },
  { sec: 'Arbeit', id: 'lohnersatz', label: 'Bescheide über Lohnersatzleistungen', hint: 'Elterngeld, Krankengeld, ALG, Kurzarbeitergeld', groups: ['lohnersatz'] },
  { sec: 'Arbeit', id: 'selbst', when: 'self', label: 'Einnahmen-Überschuss-Rechnung', hint: 'Anlage EÜR/S/G, Umsatzsteuer prüfen' },
  { sec: 'Vorsorge & Versicherungen', id: 'kv', label: 'Beitragsbescheinigung Kranken-/Pflegeversicherung', hint: 'auch Erstattungen und Bonuszahlungen', groups: ['kranken'] },
  { sec: 'Vorsorge & Versicherungen', id: 'riester', label: 'Riester-/Rürup-Bescheinigung', hint: 'Anlage AV, Anbieterbescheinigung', groups: ['vorsorge'] },
  { sec: 'Vorsorge & Versicherungen', id: 'vers', label: 'Jahresbeiträge weiterer Versicherungen', hint: 'Haftpflicht, Unfall, BU, Risikoleben', groups: ['versicherung'] },
  { sec: 'Sonderausgaben', id: 'spenden', label: 'Zuwendungsbestätigungen', hint: 'über 300 € je Spende; darunter genügt der Kontoauszug', groups: ['spenden'] },
  { sec: 'Sonderausgaben', id: 'kirche', label: 'Selbst gezahlte Kirchensteuer', groups: ['kirche'] },
  { sec: 'Sonderausgaben', id: 'unterhalt', label: 'Unterhalt an Ex-Partner/Angehörige', hint: 'Anlage U mit Zustimmung bzw. Anlage Unterhalt', groups: ['unterhalt'] },
  { sec: 'Sonderausgaben', id: 'beratung', label: 'Rechnung Steuerberatung', groups: ['beratung'] },
  { sec: 'Kinder', id: 'kindergeld', when: 'kids', label: 'Steuer-ID der Kinder, Kindergeld', hint: 'Anlage Kind' },
  { sec: 'Kinder', id: 'kita', when: 'kids', label: 'Kita/Hort/Tagesmutter: Gebührenbescheide', hint: '80 %, max. 4.800 € je Kind', groups: ['kinder'] },
  { sec: 'Kinder', id: 'schulgeld', when: 'kids', label: 'Schulgeld Privatschule', hint: '30 %, max. 5.000 €', groups: ['schulgeld'] },
  { sec: 'Kinder', id: 'ausbildung', when: 'kids', label: 'Volljährige Kinder: Ausbildungs-/Studienbescheinigung', hint: 'Ausbildungsfreibetrag 1.200 € bei auswärtiger Unterbringung' },
  { sec: 'Wohnen & Haushalt', id: 'nk', label: 'Nebenkosten-/Hausgeldabrechnung mit § 35a-Anteilen', hint: 'Hausmeister, Treppenhaus, Garten, Schornsteinfeger', groups: ['nebenkosten'] },
  { sec: 'Wohnen & Haushalt', id: 'handwerker', label: 'Handwerkerrechnungen mit Arbeitslohn', hint: 'nur unbar bezahlte', groups: ['handwerker'] },
  { sec: 'Wohnen & Haushalt', id: 'haushalt', label: 'Haushaltsnahe Dienstleistungen', hint: 'Reinigung, Garten, Pflege, Tierbetreuung, Minijob-Zentrale', groups: ['haushalt'] },
  { sec: 'Wohnen & Haushalt', id: 'sanierung', when: 'owner', label: 'Energetische Sanierung (§ 35c)', hint: 'Bescheinigung des Fachunternehmens; nicht zusammen mit § 35a für dieselbe Maßnahme' },
  { sec: 'Gesundheit & Belastungen', id: 'krankheit', label: 'Krankheitskosten mit Belegen', hint: 'Zahnersatz, Brille, Zuzahlungen, Fahrten zur Behandlung', groups: ['gesundheit'] },
  { sec: 'Gesundheit & Belastungen', id: 'behinderung', label: 'Behinderten- oder Pflege-Pauschbetrag', hint: 'Bescheid/Ausweis bzw. Nachweis der Pflege' },
  { sec: 'Kapital & Vermögen', id: 'jstb', label: 'Jahressteuerbescheinigung comdirect', hint: 'Postbox, meist Feb./März – im Steuer-Paket enthalten', groups: ['kapital'] },
  { sec: 'Kapital & Vermögen', id: 'banken', label: 'Steuerbescheinigungen anderer Banken/Broker', hint: 'auch Tagesgeld, Bausparen' },
  { sec: 'Kapital & Vermögen', id: 'verlust', label: 'Verlustbescheinigung (bis 15.12. beantragen)', hint: 'nur nötig, wenn Verluste mit Gewinnen bei einer anderen Bank verrechnet werden sollen' },
  { sec: 'Kapital & Vermögen', id: 'ausland', when: 'abroad', label: 'Ausländische Erträge und Quellensteuer', hint: 'Auslandsbroker/-konten melden keine Steuer ab' },
  { sec: 'Kapital & Vermögen', id: 'krypto', when: 'crypto', label: 'Krypto-Transaktionshistorie', hint: 'Anlage SO, Haltedauer 1 Jahr', groups: ['krypto'] },
  { sec: 'Weitere Einkünfte', id: 'rente', when: 'pension', label: 'Rentenbezugsmitteilung', hint: 'Anlage R', groups: ['rente'] },
  { sec: 'Weitere Einkünfte', id: 'vermietung', when: 'rent', label: 'Vermietung: Einnahmen und Kosten', hint: 'Anlage V: Mieten, Grundsteuer, Zinsen, Reparaturen, AfA', groups: ['miete'] },
];
// Status je Punkt: relevant (nach Profil), Zahlungen aus Bankdaten, Bearbeitungsstand ('done' | 'na' | '')
export function checklistStatus(groups, profile = {}, check = {}) {
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  const items = TAX_CHECKLIST.map((it) => {
    const hits = (it.groups || []).reduce((s, id) => s + (byId[id]?.items.length || 0), 0);
    const sum = (it.groups || []).reduce((s, id) => s + (byId[id]?.sum || 0), 0);
    const relevant = it.when ? !!profile[it.when] || hits > 0 : true;
    return { ...it, hits, sum, relevant, state: check[it.id] || '' };
  });
  const rel = items.filter((i) => i.relevant && i.state !== 'na');
  return { items, total: rel.length, done: rel.filter((i) => i.state === 'done').length, open: rel.filter((i) => i.state !== 'done').length };
}
// Profil aus den Bankdaten vorschlagen (nur als Startwert)
export function suggestProfile(groups) {
  const n = (id) => groups.find((g) => g.id === id)?.items.length || 0;
  return { job: true, kids: n('kinder') + n('schulgeld') > 0, rent: n('miete') > 0, pension: n('rente') > 0, crypto: n('krypto') > 0 };
}
export function taxSummary(tx, year, rules) {
  const groups = TAX_GROUPS.map((g) => ({ id: g.id, label: g.label, anlage: g.anlage, hint: g.hint, items: [], sum: 0 }));
  for (const t of tx) {
    const d = dateOf(t.bookingDate); if (!d || d.slice(0, 4) !== String(year)) continue;
    const a = amount(t); const c = categorize(t, rules); const h = hay(t);
    const i = TAX_GROUPS.findIndex((g) => (!g.dir || (g.dir === 'in' ? a > 0 : a < 0)) && g.test(t, c, h));
    if (i < 0) continue;
    groups[i].items.push(t); groups[i].sum += a;
  }
  return groups;
}

// ---------------- Depot: Ertraege, Freistellung, Vorabpauschale, Kosten, Aufteilung ----------------
const CAPITAL = /dividende|ausschüttung|ausschuettung|ertragsgutschrift|ertragsausschüttung|kupon|coupon|zinsgutschrift|habenzins|zinsen|erträgnis/;
export function capitalIncome(tx, rules) {
  return tx.filter((t) => amount(t) > 0 && dateOf(t.bookingDate) && (categorize(t, rules) === 'Zinsen & Dividenden' || CAPITAL.test(hay(t))))
    .map((t) => ({ t, d: dateOf(t.bookingDate), a: amount(t), name: incomeName(t), kind: /zins/.test(hay(t)) && !/dividende|ausschüttung|ausschuettung/.test(hay(t)) ? 'Zinsen' : 'Dividende/Ausschüttung' }));
}
function incomeName(t) {
  const p = purpose(t).replace(/\b(dividendengutschrift|dividende|ertragsgutschrift|ausschüttung|ausschuettung|gutschrift|kupon|zinsgutschrift|wkn|isin|stk\.?|stück|per|ex-tag|zahltag|depot|nr\.?)\b/gi, ' ')
    .replace(/\b[A-Z]{2}[A-Z0-9]{9}\d\b/g, ' ').replace(/\b(?=[A-Z0-9]*\d)[A-Z0-9]{6}\b/g, ' ').replace(/[\d.,/:-]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return (p || counterparty(t).name || 'Kapitalertrag').slice(0, 50);
}
/** Ertraege der letzten 12 Monate nach Monat + Prognose fuer die naechsten 12 Monate (gleiche Termine wie im Vorjahr). */
export function dividendCalendar(tx, rules, today = new Date()) {
  const t0 = iso(today); const from = addDays(t0, -365);
  const inc = capitalIncome(tx, rules).filter((x) => x.d >= from);
  const months = []; for (let i = -11; i <= 12; i++) months.push(addMonths(monthOf(t0), i));
  const byMonth = Object.fromEntries(months.map((m) => [m, { month: m, paid: 0, expected: 0 }]));
  for (const x of inc) if (byMonth[monthOf(x.d)]) byMonth[monthOf(x.d)].paid += x.a;
  const upcoming = inc.map((x) => ({ ...x, d: addDays(x.d, 365) })).filter((x) => x.d > t0).sort((a, b) => a.d.localeCompare(b.d));
  for (const x of upcoming) if (byMonth[monthOf(x.d)]) byMonth[monthOf(x.d)].expected += x.a;
  return { months: Object.values(byMonth), last12: inc.reduce((s, x) => s + x.a, 0), upcoming: upcoming.map(({ d, a, name, kind }) => ({ d, a, name, kind })), received: inc.sort((a, b) => b.d.localeCompare(a.d)).map(({ d, a, name, kind }) => ({ d, a, name, kind })) };
}
export function fsaStatus(tx, rules, year, fsa = 1000) {
  const inc = capitalIncome(tx, rules).filter((x) => x.d.slice(0, 4) === String(year)).reduce((s, x) => s + x.a, 0);
  const used = Math.min(fsa, inc);
  return { fsa, income: inc, used, rest: Math.max(0, fsa - inc), exceeded: inc > fsa };
}
const FUND = /etf|ucits|ishares|xtrackers|vanguard|amundi|lyxor|spdr|invesco|wisdomtree|comstage|fonds|fund|index|msci|stoxx|s&p 500|acwi|ftse/i;
export const isFund = (p) => /FUND|ETF|ETC/i.test(p.instrument?.staticData?.instrumentType || '') || FUND.test(p.instrument?.name || '');
export function partialExemption(p) {
  const n = (p.instrument?.name || '').toLowerCase();
  if (/bond|anleihe|treasury|govt|government|rent|geldmarkt|money market|overnight|€str|estr|aggregate/.test(n)) return 0;
  if (/mischfonds|multi.?asset|balanced|portfolio|strategie/.test(n)) return 0.15;
  if (/immobilien|real estate|reit/.test(n)) return 0.6;
  return 0.3; // Aktienfonds/Aktien-ETF
}
/** Schaetzung der Vorabpauschale (Obergrenze; Basis = aktueller Wert statt Wert am 1.1.). */
export function vorabpauschale(positions, basiszinsPct, fsaRest = 0) {
  const rows = positions.filter(isFund).map((p) => {
    const v = num(p.currentValue) || 0; const tf = partialExemption(p);
    const vp = v * (basiszinsPct / 100) * 0.7;
    return { name: p.instrument?.name || p.wkn, isin: p.instrument?.isin || '', value: v, vp, tf, taxable: vp * (1 - tf) };
  });
  const taxable = rows.reduce((s, r) => s + r.taxable, 0);
  return { rows, vp: rows.reduce((s, r) => s + r.vp, 0), taxable, tax: Math.max(0, taxable - fsaRest) * 0.26375 };
}
const FEES = /depotentgelt|depotgebühr|depotgebuehr|ordergebühr|ordergebuehr|orderentgelt|orderprovision|provision|transaktionsentgelt|börsenplatz|boersenplatz|handelsplatz|fremde spesen|maklercourtage|kontoführung|kontofuehrung|kartenpreis|jahresgebühr|jahresgebuehr|auslandseinsatz|sollzins|dispozins|überziehungszins|verwahrentgelt/;
export function costSummary(tx, rules, year) {
  const items = tx.filter((t) => { const d = dateOf(t.bookingDate); return d && d.slice(0, 4) === String(year) && amount(t) < 0 && (categorize(t, rules) === 'Bankgebühren' || FEES.test(hay(t))); });
  const kinds = new Map();
  for (const t of items) { const m = FEES.exec(hay(t)); const k = m ? m[0].replace(/gebuehr/, 'gebühr') : (t.transactionType?.text || 'Entgelt'); const K = k.charAt(0).toUpperCase() + k.slice(1); kinds.set(K, (kinds.get(K) || 0) + amount(t)); }
  return { total: items.reduce((s, t) => s + amount(t), 0), items, kinds: [...kinds.entries()].map(([k, v]) => ({ kind: k, sum: v })).sort((a, b) => a.sum - b.sum) };
}
const COUNTRY_REGION = { DE: 'Deutschland', US: 'Nordamerika', CA: 'Nordamerika', JP: 'Asien/Pazifik', AU: 'Asien/Pazifik', HK: 'Asien/Pazifik', SG: 'Asien/Pazifik', KR: 'Asien/Pazifik', TW: 'Schwellenländer', CN: 'Schwellenländer', IN: 'Schwellenländer', BR: 'Schwellenländer', MX: 'Schwellenländer', ZA: 'Schwellenländer' };
export const REGIONS = ['Deutschland', 'Europa', 'Nordamerika', 'Asien/Pazifik', 'Schwellenländer', 'Welt (gemischt)', 'Sonstige'];
export function autoRegion(p) {
  const n = (p.instrument?.name || '').toLowerCase(); const isin = p.instrument?.isin || '';
  if (isFund(p)) {
    if (/emerging|em imi|schwellen|\bem\b/.test(n)) return 'Schwellenländer';
    if (/all.?world|acwi|world|global|welt/.test(n)) return 'Welt (gemischt)';
    if (/dax|germany|deutschland|mdax|sdax/.test(n)) return 'Deutschland';
    if (/europe|euro stoxx|stoxx 600|europa|emu|eurozone/.test(n)) return 'Europa';
    if (/s&p|usa|\bus\b|nasdaq|north america|dow jones|russell/.test(n)) return 'Nordamerika';
    if (/japan|pacific|asia|china|india|korea/.test(n)) return /china|india|korea/.test(n) ? 'Schwellenländer' : 'Asien/Pazifik';
    return 'Welt (gemischt)';
  }
  const cc = isin.slice(0, 2);
  if (COUNTRY_REGION[cc]) return COUNTRY_REGION[cc];
  if (/^(AT|BE|CH|DK|ES|FI|FR|GB|IE|IT|LU|NL|NO|PT|SE)$/.test(cc)) return 'Europa';
  return 'Sonstige';
}
export function autoType(p) {
  const t = (p.instrument?.staticData?.instrumentType || '').toUpperCase(); const n = (p.instrument?.name || '').toLowerCase();
  if (/ETF/.test(t) || /\betf\b|ucits etf/.test(n)) return 'ETF';
  if (/FUND/.test(t) || /fonds|fund/.test(n)) return 'Fonds';
  if (/BOND/.test(t) || /anleihe|bond/.test(n)) return 'Anleihe';
  if (/ETC|CERT|WARRANT/.test(t)) return 'Zertifikat/ETC';
  if (/SHARE|STOCK/.test(t) || !t) return 'Aktie';
  return 'Sonstige';
}
/** Aufteilung nach Art, Region, Branche (Branche nur manuell bzw. "breit gestreut" fuer Fonds) + Umschicht-Hinweise. */
export function allocation(positions, posMeta = {}, targets = {}) {
  const total = positions.reduce((s, p) => s + (num(p.currentValue) || 0), 0) || 0;
  const rows = positions.map((p) => {
    const isin = p.instrument?.isin || p.wkn || ''; const m = posMeta[isin] || {};
    return { isin, name: p.instrument?.name || p.wkn, value: num(p.currentValue) || 0, type: autoType(p), region: m.region || autoRegion(p), regionAuto: !m.region, sector: m.sector || (isFund(p) ? 'breit gestreut' : 'nicht zugeordnet') };
  });
  const by = (k) => { const mm = new Map(); for (const r of rows) mm.set(r[k], (mm.get(r[k]) || 0) + r.value); return [...mm.entries()].map(([label, v]) => ({ label, v, pct: total ? v / total * 100 : 0 })).sort((a, b) => b.v - a.v); };
  const region = by('region');
  const hints = [];
  const tgtSum = Object.values(targets || {}).reduce((s, v) => s + (Number(v) || 0), 0);
  if (tgtSum > 0) {
    for (const [reg, tp] of Object.entries(targets)) {
      const act = region.find((x) => x.label === reg)?.pct || 0; const diff = Number(tp) - act;
      if (Math.abs(diff) >= 5) hints.push({ region: reg, target: Number(tp), actual: act, diffPct: diff, diffEur: diff / 100 * total, text: `${reg}: Ziel ${Number(tp).toFixed(0)} %, aktuell ${act.toFixed(1).replace('.', ',')} % → ${diff > 0 ? 'ca. ' + eur(diff / 100 * total) + ' zukaufen' : 'ca. ' + eur(-diff / 100 * total) + ' zu viel'} (oder Sparplan anpassen)` });
    }
    for (const r of region) if (!(r.label in targets) && r.pct >= 5) hints.push({ region: r.label, target: 0, actual: r.pct, diffPct: -r.pct, diffEur: -r.v, text: `${r.label}: kein Ziel festgelegt, aktuell ${r.pct.toFixed(1).replace('.', ',')} %` });
  }
  return { total, rows, type: by('type'), region, sector: by('sector'), hints, tgtSum };
}
