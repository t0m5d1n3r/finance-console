// Synthetic demo data (fictional accounts, transactions and depot) used by DEMO_MODE and the tests
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function makeData(today = new Date()) {
  const tx = []; let ref = 1;
  const add = (d, amount, name, info, extra = {}) => tx.push({ reference: 'R' + ref++, bookingStatus: 'BOOKED', bookingDate: d, valutaDate: d, amount: { value: String(amount), unit: 'EUR' }, [amount < 0 ? 'creditor' : 'remitter']: { holderName: name, iban: extra.iban || '' }, remittanceInfo: '01' + info, transactionType: { key: extra.type || 'TRANSFER', text: extra.typeText || 'Übertrag / Überweisung' }, directDebitMandateId: extra.mandate, directDebitCreditorId: extra.creditor });
  for (let i = 13; i >= 0; i--) {
    const base = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const ym = `${base.getFullYear()}-${pad(base.getMonth() + 1)}`;
    const day = (n) => { const d = `${ym}-${pad(n)}`; return d <= iso(today) ? d : null; };
    const D = (n) => day(n);
    if (D(1)) add(D(1), 3500, 'Arbeitgeber GmbH', 'Gehalt ' + ym, { iban: 'DE11' });
    if (D(2)) add(D(2), -1200, 'Hausverwaltung Schmidt', 'Miete Wohnung', { iban: 'DE22', mandate: 'M1', creditor: 'DE98ZZZ0001', type: 'DIRECT_DEBIT', typeText: 'Lastschrift' });
    if (D(5)) add(D(5), i <= 1 ? -13.99 : -12.99, 'Netflix International B.V.', 'Netflix Abo', { iban: 'NL33', mandate: 'M2', creditor: 'NL98ZZZ0002', type: 'DIRECT_DEBIT', typeText: 'Lastschrift' });
    if (D(7)) add(D(7), -10.99, 'Spotify AB', 'Spotify Premium', { iban: 'SE44', mandate: 'M3', creditor: 'SE98ZZZ0003', type: 'DIRECT_DEBIT', typeText: 'Lastschrift' });
    for (const n of [3, 10, 17, 24]) if (D(n)) add(D(n), -(60 + n), 'REWE Markt GmbH', 'REWE SAGT DANKE', { type: 'CARD', typeText: 'Kartenverfügung' });
    if (D(12)) add(D(12), -250, 'Kita Sonnenschein e.V.', 'Elternbeitrag Kita', { iban: 'DE55' });
    if (D(20) && i % 3 === 0) add(D(20), 45.5, 'comdirect bank AG', 'Dividendengutschrift iShares Core MSCI World WKN A0RPWH', { typeText: 'Kupon/Dividende' });
    if (D(15) && i === 5) add(D(15), -1450, 'Elektro Meier GmbH', 'Rechnung 2025-118 Elektroinstallation', { iban: 'DE66' });
    if (D(16) && i === 3) add(D(16), -100, 'UNICEF', 'Spende Weihnachten', { iban: 'DE77' });
    if (D(18) && i === 2) add(D(18), -850, 'Finanzamt Musterstadt', 'Einkommensteuer Vorauszahlung', { iban: 'DE88' });
    if (D(19) && i === 4) {
      add(D(19), -186.4, 'Hausverwaltung Schmidt', 'Nebenkostenabrechnung 2025 Nachzahlung', { iban: 'DE22' });
      add(D(19), -210.5, 'Techniker Krankenkasse', 'Beitrag freiwillige Versicherung', { iban: 'DE31' });
      add(D(19), 1450, 'Landeskreditbank Elterngeldstelle', 'Elterngeld Bewilligung', { iban: 'DE32' });
      add(D(19), -58, 'DB Vertrieb GmbH', 'Deutschlandticket Abo', { iban: 'DE33' });
      add(D(19), -899, 'MediaMarkt', 'Unterhaltungselektronik Fernseher', { iban: 'DE34' });
      add(D(19), -500, 'Bitpanda GmbH', 'Einzahlung', { iban: 'AT35' });
      add(D(19), -320, 'Freie Waldorfschule Musterstadt', 'Schulgeld Mai', { iban: 'DE36' });
      add(D(19), -650, 'Max Mustermann', 'Unterhalt Mai', { iban: 'DE37' });
    }
    if (D(28)) add(D(28), -4.9, 'comdirect bank AG', 'Kontoführungsentgelt', { typeText: 'Abschluss' });
  }
  // neue Lastschrift + Doppelabbuchung kuerzlich
  const r1 = iso(new Date(today.getTime() - 10 * 864e5)), r2 = iso(new Date(today.getTime() - 9 * 864e5));
  add(r1, -29.9, 'FitX Deutschland GmbH', 'Mitgliedsbeitrag', { iban: 'DE99', mandate: 'M9', creditor: 'DE98ZZZ0099', type: 'DIRECT_DEBIT', typeText: 'Lastschrift' });
  add(r1, -79.0, 'Stadtwerke Muster', 'Abschlag Strom', { iban: 'DE12', mandate: 'M8', creditor: 'DE98ZZZ0088', type: 'DIRECT_DEBIT', typeText: 'Lastschrift' });
  add(r2, -79.0, 'Stadtwerke Muster', 'Abschlag Strom', { iban: 'DE12', mandate: 'M8', creditor: 'DE98ZZZ0088', type: 'DIRECT_DEBIT', typeText: 'Lastschrift' });
  tx.sort((a, b) => b.bookingDate.localeCompare(a.bookingDate));
  const accounts = [{ accountId: 'ACC1', account: { accountId: 'ACC1', accountDisplayId: '1234567', iban: 'DE00111122223333444455', accountType: { text: 'Girokonto' } }, balance: { value: '4200.50', unit: 'EUR' }, balanceEUR: { value: '4200.50', unit: 'EUR' }, availableCashAmount: { value: '4200.50', unit: 'EUR' } },
    { accountId: 'ACC2', account: { accountId: 'ACC2', accountDisplayId: '7654321', iban: 'DE00999988887777666655', accountType: { text: 'Tagesgeld PLUS' } }, balance: { value: '8000', unit: 'EUR' }, balanceEUR: { value: '8000', unit: 'EUR' }, availableCashAmount: { value: '8000', unit: 'EUR' } }];
  const positions = [
    { positionId: 'P1', wkn: 'A0RPWH', quantity: { value: '120', unit: 'XXX' }, currentValue: { value: '11500', unit: 'EUR' }, purchaseValue: { value: '9000', unit: 'EUR' }, profitLossPurchaseAbs: { value: '2500', unit: 'EUR' }, profitLossPrevDayAbs: { value: '35', unit: 'EUR' }, currentPrice: { price: { value: '95.83', unit: 'EUR' } }, instrument: { name: 'iShares Core MSCI World UCITS ETF', isin: 'IE00B4L5Y983', wkn: 'A0RPWH', staticData: { instrumentType: 'ETF' } } },
    { positionId: 'P2', wkn: 'A111X9', quantity: { value: '200', unit: 'XXX' }, currentValue: { value: '3000', unit: 'EUR' }, purchaseValue: { value: '3200', unit: 'EUR' }, profitLossPurchaseAbs: { value: '-200', unit: 'EUR' }, profitLossPrevDayAbs: { value: '-5', unit: 'EUR' }, currentPrice: { price: { value: '15', unit: 'EUR' } }, instrument: { name: 'iShares Core MSCI EM IMI UCITS ETF', isin: 'IE00BKM4GZ66', wkn: 'A111X9', staticData: { instrumentType: 'ETF' } } },
    { positionId: 'P3', wkn: '716460', quantity: { value: '10', unit: 'XXX' }, currentValue: { value: '1800', unit: 'EUR' }, purchaseValue: { value: '1500', unit: 'EUR' }, profitLossPurchaseAbs: { value: '300', unit: 'EUR' }, profitLossPrevDayAbs: { value: '12', unit: 'EUR' }, currentPrice: { price: { value: '180', unit: 'EUR' } }, instrument: { name: 'SAP SE', isin: 'DE0007164600', wkn: '716460', staticData: { instrumentType: 'SHARE' } } },
  ];
  const y = today.getFullYear();
  const docs = [
    { documentId: 'D1', name: `Finanzreport Nr. 11 per ${pad(1)}.11.${y}`, dateCreation: `${y}-11-02`, mimeType: 'application/pdf', advertisement: false },
    { documentId: 'D2', name: 'Dividendengutschrift iShares Core MSCI World', dateCreation: `${y}-09-20`, mimeType: 'application/pdf', advertisement: false },
    { documentId: 'D3', name: 'Werbung: Neue Konditionen', dateCreation: `${y}-10-01`, mimeType: 'application/pdf', advertisement: true },
    { documentId: 'D4', name: `Jahressteuerbescheinigung ${y - 1}`, dateCreation: `${y}-02-15`, mimeType: 'application/pdf', advertisement: false },
    { documentId: 'D5', name: 'Wertpapierabrechnung Kauf SAP SE', dateCreation: `${y}-03-10`, mimeType: 'application/pdf', advertisement: false },
  ];
  return { tx, accounts, positions, docs };
}
const MINI_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
export function fakeCd(data) {
  const ok = (json) => ({ ok: true, status: 200, json, messages: [] });
  return {
    loggedIn: true, calls: 0,
    async call(method, path, opts = {}) {
      this.calls++;
      const q = opts.query || {};
      if (path.endsWith('/accounts/balances') && path.includes('clients')) return ok({ values: data.accounts });
      let m;
      if ((m = path.match(/accounts\/(\w+)\/transactions/))) {
        if (q.transactionState === 'NOTBOOKED') return ok({ values: [] });
        let v = m[1] === 'ACC1' ? data.tx : [];
        if (q['min-bookingDate']) v = v.filter((t) => t.bookingDate >= q['min-bookingDate']);
        if (q['max-bookingDate']) v = v.filter((t) => t.bookingDate <= q['max-bookingDate']);
        const first = Number(q['paging-first'] || 0), cnt = Number(q['paging-count'] || 20);
        return ok({ values: v.slice(first, first + cnt), paging: { index: first, matches: v.length } });
      }
      if (path.endsWith('/clients/user/v3/depots')) return ok({ values: [{ depotId: 'DEP1', depotDisplayId: '999' }] });
      if (path.includes('/positions')) return ok({ values: data.positions });
      if (path.includes('/messages/clients/user/v2/documents')) { const first = Number(q['paging-first'] || 0), cnt = Number(q['paging-count'] || 20); return ok({ values: data.docs.slice(first, first + cnt), paging: { matches: data.docs.length } }); }
      if ((m = path.match(/\/messages\/v2\/documents\/(\w+)/))) return { ok: true, status: 200, buf: Buffer.concat([MINI_PDF, Buffer.from(m[1])]) };
      return { ok: false, status: 404, json: {}, messages: [] };
    },
  };
}
