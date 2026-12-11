// Abruf kompletter Datenbestaende fuer einen Zeitraum (mit Paging, Drossel und Fallbacks).
import { inRange, dateOf } from './public/shared.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const THROTTLE_MS = 120;        // comdirect erlaubt ~10 Anfragen/s
const MAX_PAGES = 60;

export class FetchError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}

async function call(cd, path, query, opts = {}) {
  await sleep(THROTTLE_MS);
  const r = await cd.call('GET', path, { query, ...opts });
  if (r.status === 401) throw new FetchError(401, 'Nicht (mehr) mit comdirect verbunden', { reconnect: true });
  return r;
}
const fail = (r, what) => new FetchError(r.status >= 500 ? 502 : r.status, `${what}: comdirect meldet HTTP ${r.status}`, { messages: r.messages });

/**
 * Holt alle Seiten. Probiert nacheinander mehrere Abfragevarianten (z. B. mit/ohne Datumsfilter),
 * da nicht jeder Filter bei jedem Endpunkt dokumentiert ist. Ergebnis wird immer lokal nach Datum gefiltert.
 */
async function pagedFetch(cd, path, variants, { what, getDate, from, to, stopOlder = true }) {
  let variant = null, first = 0, all = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    let r;
    if (!variant) {
      for (const v of variants) {
        r = await call(cd, path, { ...v.query, 'paging-first': 0, 'paging-count': v.count });
        if (r.ok) { variant = v; break; }
        if (r.status >= 500) throw fail(r, what);
      }
      if (!variant) throw fail(r, what);
    } else {
      r = await call(cd, path, { ...variant.query, 'paging-first': first, 'paging-count': variant.count });
      if (!r.ok) throw fail(r, what);
    }
    const vals = r.json?.values || [];
    all.push(...vals);
    first += vals.length;
    const matches = r.json?.paging?.matches;
    if (!vals.length || vals.length < variant.count || (matches != null && first >= matches)) break;
    // Liste ist absteigend sortiert: sobald alle gebuchten Eintraege dieser Seite vor "from" liegen, aufhoeren
    if (stopOlder && from) {
      const dated = vals.map(getDate).filter(Boolean);
      if (dated.length && dated.every((d) => d < from)) break;
    }
  }
  return all;
}

export async function fetchAccountTx(cd, accountId, { from, to, state = 'BOTH' } = {}) {
  const path = `/banking/v1/accounts/${encodeURIComponent(accountId)}/transactions`;
  const today = new Date().toISOString().slice(0, 10);
  let booked = [], pending = [];

  // comdirect erlaubt Paging nur fuer gebuchte Umsaetze (sonst HTTP 422)
  if (state !== 'NOTBOOKED') {
    const base = { transactionState: 'BOOKED' };
    const dates = { ...(from ? { 'min-bookingDate': from } : {}), ...(to ? { 'max-bookingDate': to } : {}) };
    booked = await pagedFetch(cd, path, [
      { query: { ...base, ...dates }, count: 500 },
      { query: { ...base, ...dates }, count: 100 },
      { query: base, count: 100 },
      { query: base, count: 20 },
    ], { what: 'Kontoumsätze', getDate: (t) => dateOf(t.bookingDate), from, to });
    booked = booked.filter((t) => inRange(t.bookingDate, from, to));
  }

  // Vorgemerkte Umsaetze: ein Aufruf ohne Paging; nur relevant, wenn der Zeitraum bis heute reicht
  if (state !== 'BOOKED' && (!to || to >= today)) {
    const r = await call(cd, path, { transactionState: 'NOTBOOKED' });
    if (r.ok) pending = (r.json?.values || []).filter((t) => !t.bookingDate || inRange(t.bookingDate, from, to));
    else if (state === 'NOTBOOKED') throw fail(r, 'Vorgemerkte Umsätze');
    // bei BOTH: Vormerkungen sind optional, Fehler hier nicht fatal
  }
  return [...pending, ...booked];
}

export async function fetchDepotTx(cd, depotId, { from, to } = {}) {
  const path = `/brokerage/v3/depots/${encodeURIComponent(depotId)}/transactions`;
  const dates = { ...(from ? { 'min-bookingDate': from } : {}), ...(to ? { 'max-bookingDate': to } : {}) };
  const rows = await pagedFetch(cd, path, [
    { query: { ...dates }, count: 500 },
    { query: to ? { 'max-bookingDate': to } : {}, count: 100 },
    { query: {}, count: 100 },
    { query: {}, count: 20 },
  ], { what: 'Depotumsätze', getDate: (t) => dateOf(t.bookingDate || t.businessDate), from, to });
  return rows.filter((t) => inRange(t.bookingDate || t.businessDate, from, to));
}

export async function fetchPositions(cd, depotId) {
  const r = await call(cd, `/brokerage/v3/depots/${encodeURIComponent(depotId)}/positions`, { 'with-attr': 'instrument' });
  if (!r.ok) throw fail(r, 'Depotbestand');
  return r.json?.values || [];
}

export async function fetchOrders(cd, depotId, { from, to } = {}) {
  const r = await call(cd, `/brokerage/depots/${encodeURIComponent(depotId)}/v3/orders`, {});
  if (!r.ok) throw fail(r, 'Orders');
  return (r.json?.values || []).filter((o) => inRange(String(o.creationTimestamp || '').slice(0, 10), from, to));
}

export async function fetchAccounts(cd) {
  const r = await call(cd, '/banking/clients/user/v2/accounts/balances', {});
  if (!r.ok) throw fail(r, 'Konten');
  return r.json?.values || [];
}
export async function fetchDepots(cd) {
  const r = await call(cd, '/brokerage/clients/user/v3/depots', {});
  if (!r.ok) throw fail(r, 'Depots');
  return r.json?.values || [];
}

export async function fetchDocumentList(cd, { from, to } = {}) {
  const rows = await pagedFetch(cd, '/messages/clients/user/v2/documents', [
    { query: {}, count: 500 }, { query: {}, count: 100 }, { query: {}, count: 20 },
  ], { what: 'Postbox', getDate: (d) => dateOf(d.dateCreation), from, to });
  return rows.filter((d) => inRange(d.dateCreation, from, to));
}

export async function fetchDocument(cd, doc) {
  const mime = doc.mimeType === 'text/html' ? 'text/html' : 'application/pdf';
  await sleep(THROTTLE_MS);
  const r = await cd.call('GET', `/messages/v2/documents/${encodeURIComponent(doc.documentId)}`, { accept: mime, binary: true });
  if (r.status === 401) throw new FetchError(401, 'Nicht (mehr) mit comdirect verbunden', { reconnect: true });
  if (!r.ok) return null;
  return { buf: r.buf, ext: mime === 'text/html' ? 'html' : 'pdf' };
}
