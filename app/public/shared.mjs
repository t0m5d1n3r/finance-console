// Gemeinsame Logik fuer Server und Browser: Zeitraeume, Umsatz-Aufbereitung,
// Kategorien, wiederkehrende Zahlungen, CSV. Keine Abhaengigkeiten, kein DOM.

// ---------------- Zeitraeume ----------------
const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));

export const PRESETS = [
  ['30d', 'Letzte 30 Tage'], ['90d', 'Letzte 90 Tage'], ['365d', 'Letzte 12 Monate'],
  ['thisMonth', 'Aktueller Monat'], ['lastMonth', 'Vormonat'],
  ['thisQuarter', 'Aktuelles Quartal'], ['lastQuarter', 'Vorquartal'],
  ['thisYear', 'Laufendes Jahr'], ['lastYear', 'Vorjahr'], ['custom', 'Benutzerdefiniert …'],
];

export function presetRange(key, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth(), today = iso(now);
  const daysAgo = (n) => { const d = new Date(now); d.setDate(d.getDate() - n); return iso(d); };
  const q = Math.floor(m / 3);
  switch (key) {
    case '30d': return { from: daysAgo(30), to: today };
    case '90d': return { from: daysAgo(90), to: today };
    case '365d': return { from: daysAgo(365), to: today };
    case 'thisMonth': return { from: iso(new Date(y, m, 1)), to: today };
    case 'lastMonth': return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case 'thisQuarter': return { from: iso(new Date(y, q * 3, 1)), to: today };
    case 'lastQuarter': return { from: iso(new Date(y, q * 3 - 3, 1)), to: iso(new Date(y, q * 3, 0)) };
    case 'thisYear': return { from: iso(new Date(y, 0, 1)), to: today };
    case 'lastYear': return { from: iso(new Date(y - 1, 0, 1)), to: iso(new Date(y - 1, 11, 31)) };
    default: return null;
  }
}

export const dateOf = (d) => (typeof d === 'string' ? d : d?.date || d?.dateTime || '').slice(0, 10);
export const inRange = (d, from, to) => { const s = dateOf(d); return !!s && (!from || s >= from) && (!to || s <= to); };
export const fmtDate = (d) => { const s = dateOf(d); return s ? s.split('-').reverse().join('.') : ''; };

// ---------------- Umsatz-Aufbereitung ----------------
export const num = (a) => (a && a.value != null && a.value !== '' ? Number(a.value) : null);

/** Gegenpartei eines Kontoumsatzes (Empfaenger bei Ausgaben, Auftraggeber bei Eingaengen). */
export function counterparty(t) {
  const out = (num(t.amount) ?? 0) < 0;
  const deb = t.deptor || t.debtor;
  const p = out ? (t.creditor || t.remitter || deb) : (t.remitter || deb || t.creditor);
  return { name: (p?.holderName || '').trim(), iban: p?.iban || '', bic: p?.bic || '' };
}

/** Verwendungszweck ohne die comdirect-Zeilenpraefixe "01", "02" … und ohne Mehrfach-Leerzeichen. */
export function purpose(t) {
  let s = String(t.remittanceInfo || '');
  if (/^01/.test(s)) s = s.slice(2).replace(/\s{2,}\d{2}(?=\S)/g, ' ');
  return s.replace(/\s{2,}/g, ' ').trim();
}

// ---------------- Postbox ----------------
/** Dokumentart aus dem Namen ableiten, z. B. "Finanzreport Nr. 11 per 01.11.2026" -> "Finanzreport". */
export function docType(d) {
  const n = String(d?.name || '').trim();
  let t = n.replace(/\s+(nr\.?|no\.?|per|vom|zum|zur|für|fuer|ab|bis|kw|isin|wkn)\b.*$/i, '')
    .replace(/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g, ' ')
    .replace(/\b[A-Z]{2}[A-Z0-9]{9}\d\b/g, ' ')        // ISIN
    .replace(/[\d/]+/g, ' ')
    .replace(/[\s,.:;–-]+$/g, '').replace(/\s{2,}/g, ' ').trim();
  // Wertpapier-Belege nicht nach Wertpapiername aufsplitten: "Wertpapierabrechnung Kauf iShares …" -> "Wertpapierabrechnung Kauf"
  const m = /^(\S*(?:abrechnung|gutschrift|mitteilung|auszug|bescheinigung|report|bericht|anzeige|ausschüttung|ausschuettung|belastung|bestätigung|bestaetigung))(\s+(?:kauf|verkauf|ausgabe|rücknahme|ruecknahme))?\b/i.exec(t);
  if (m) t = m[0];
  return t || n || 'Dokument';
}
/** Sicherer Dateiname fuer ein Postbox-Dokument. */
export function docFileName(d, ext = 'pdf') {
  const date = dateOf(d?.dateCreation) || 'ohne-datum';
  const name = String(d?.name || 'Dokument').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Dokument';
  return `${date}_${name}.${ext}`;
}

// ---------------- Kategorien ----------------
// Reihenfolge ist wichtig: die erste passende Regel gewinnt (spezielle vor allgemeinen, PayPal zuletzt,
// damit der im Verwendungszweck genannte Haendler zuerst greift).
// Suchbegriffe mit weniger als 6 Zeichen muessen am Wortanfang stehen ("kauf" trifft nicht "Einkauf"),
// laengere duerfen ueberall im Text vorkommen ("versicherung" trifft "Krankenversicherung").
// "typ:xyz" prueft die comdirect-Umsatzart (z. B. typ:lastschrift).
export const DEFAULT_RULES = [
  // ---- Eingänge ----
  { cat: 'Gehalt & Einkommen', dir: 'in', words: 'gehalt, lohn, bezüge, bezuege, besoldung, vergütung, verguetung, honorar, provision, entgelt, rente, pension, versorgungsbezug, rentenversicherung, rentenzahlung, drv bund, arbeitslosengeld, bundesagentur für arbeit, elterngeld, krankengeld, mutterschaftsgeld' },
  { cat: 'Kindergeld & Sozialleistungen', dir: 'in', words: 'kindergeld, familienkasse, wohngeld, bürgergeld, buergergeld, jobcenter, bafög, bafoeg, unterhalt, unterhaltsvorschuss' },
  { cat: 'Zinsen & Dividenden', dir: 'in', words: 'zinsen, zins, habenzins, dividende, ausschüttung, ausschuettung, ertragsgutschrift, kupon, coupon, typ:zinsen, typ:dividende, typ:kupon' },
  { cat: 'Steuererstattung', dir: 'in', words: 'finanzamt, steuererstattung, bundeskasse, einkommensteuer' },
  { cat: 'Erstattungen & Rückzahlungen', dir: 'in', words: 'erstattung, rückerstattung, rueckerstattung, rückzahlung, rueckzahlung, retoure, refund, storno, rückbuchung, rueckbuchung, rücklastschrift, ruecklastschrift, gutschrift ihrer rücksendung, cashback, bonus, beitragsrückerstattung, leistungsabrechnung, krankenkasse, versicherung' },
  { cat: 'Mieteinnahmen', dir: 'in', words: 'miete, mieteinnahme, mietzahlung, nebenkostenvorauszahlung' },
  { cat: 'Verkäufe (privat)', dir: 'in', words: 'kleinanzeigen, vinted, ebay, momox, rebuy, wirkaufens' },
  // ---- beide Richtungen ----
  { cat: 'Umbuchung (eigene Konten)', dir: '', words: 'umbuchung, eigenes konto, eigene konten, kontoübertrag, kontouebertrag, übertrag auf, uebertrag auf, tagesgeld, festgeld, extrakonto, kreditkartenabrechnung, visa-abrechnung, abrechnung visa, kreditkarte' },
  { cat: 'Wertpapiere & Sparen', dir: '', words: 'wertpapier, wp-abrechnung, sparplan, wertpapierkauf, kauf , verkauf, trade republic, scalable, flatex, consorsbank, smartbroker, justtrade, bausparkasse, bausparvertrag, lbs, schwäbisch hall, schwaebisch hall, wüstenrot, wuestenrot, bitpanda, coinbase, bison, krypto, typ:wertpapier' },
  { cat: 'Steuern & Abgaben', dir: '', words: 'finanzamt, steuer, bundeskasse, stadtkasse, gemeindekasse, kreiskasse, landeshauptkasse, kfz-steuer, grundsteuer, hundesteuer, zoll, bußgeld, bussgeld, verwarnungsgeld' },
  // ---- Ausgaben ----
  { cat: 'Wohnen', dir: 'out', words: 'miete, kaltmiete, warmmiete, mietzahlung, hausgeld, hausverwaltung, wohnungsbau, wohnungsgesellschaft, wohnungsgenossenschaft, baugenossenschaft, wohnbau, vonovia, leg immobilien, deutsche wohnen, nebenkosten, betriebskosten, müllabfuhr, muellabfuhr, abfallwirtschaft, schornsteinfeger, grundbesitzabgaben' },
  { cat: 'Energie & Wasser', dir: 'out', words: 'stadtwerke, strom, energie, erdgas, gasversorgung, wasserversorgung, wasserwerk, abwasser, e.on, eon, vattenfall, enbw, rwe, eprimo, yello, lichtblick, tibber, octopus, naturstrom, ostrom, entega, mainova, n-ergie, swm, heizöl, heizoel, fernwärme, fernwaerme, gasag, evm, ewe' },
  { cat: 'Telefon & Internet', dir: 'out', words: 'telekom, vodafone, o2, telefonica, 1&1, 1und1, congstar, unitymedia, freenet, mobilcom, klarmobil, drillisch, winsim, fraenk, aldi talk, lidl connect, netcologne, m-net, pyur, tele columbus, deutsche glasfaser, blau.de, simyo, ay yildiz, ortel, netzclub' },
  { cat: 'Versicherungen', dir: 'out', words: 'versicherung, versich., allianz, huk, ergo , axa, debeka, devk, generali, r+v, signal iduna, gothaer, zurich, lvm, provinzial, hdi, wwk, alte leipziger, nürnberger, nuernberger, continentale, barmenia, hansemerkur, hanse merkur, cosmosdirekt, haftpflicht, hausrat, württembergische, wuerttembergische, vhv, arag, roland rechtsschutz, rechtsschutz, verti, da direkt, getsafe, wgv' },
  { cat: 'Gesundheit', dir: 'out', words: 'apotheke, arzt, ärzt, zahnarzt, zahnärzt, praxis, klinik, krankenhaus, physiotherapie, physio, optiker, fielmann, apollo, hörgerät, aok, techniker krankenkasse, barmer, dak, ikk, bkk, krankenkasse, docmorris, shop apotheke, medpex, sanicare, labor, heilpraktiker, privatärztliche, medizinisch' },
  { cat: 'Lebensmittel & Drogerie', dir: 'out', words: 'rewe, edeka, e center, aldi, lidl, netto , netto marken, netto-marken, penny, kaufland, norma , norma filiale, globus, tegut, marktkauf, nahkauf, famila, denns, alnatura, bio company, dm-drogerie, dm drogerie, dm fil, dm-markt, rossmann, budni, bäckerei, baeckerei, backhaus, metzgerei, fleischerei, getränke, getraenke, flaschenpost, picnic, knuspr, hellofresh, wochenmarkt, hofladen, spar , coop, migros' },
  { cat: 'Restaurant & Café', dir: 'out', words: 'lieferando, mcdonalds, mcdonald, burger king, restaurant, ristorante, trattoria, pizzeria, pizza, cafe, café, coffee, starbucks, bistro, imbiss, döner, doener, kebab, kfc, subway, vapiano, wolt, uber eats, gaststätte, gaststaette, gasthaus, gasthof, brauhaus, biergarten, backwerk, nordsee, dean & david, sushi, bar , kantine, mensa' },
  { cat: 'Mobilität & Auto', dir: 'out', words: 'aral, shell, esso, jet tankstelle, jet dankt, totalenergies, agip, avia, star tankstelle, tankstelle, omv, bft, orlen, raiffeisen tank, deutsche bahn, db vertrieb, db fernverkehr, bahn.de, bvg, mvg, hvv, vbb, rmv, vrs, kvb, üstra, uestra, deutschlandticket, flixbus, flixtrain, uber, bolt, free now, freenow, share now, miles mobility, lime, adac, a.t.u, autowerkstatt, werkstatt, autohaus, reifen, parkhaus, parken, apcoa, easypark, parkster, contipark, maut, sixt, europcar, hertz, avis, tüv, tuev, dekra, ionity, ladestation, autowäsche, waschstraße, kfz' },
  { cat: 'Online-Handel', dir: 'out', words: 'amazon, amzn, otto gmbh, otto.de, otto versand, ebay, temu, aliexpress, kaufland.de, galaxus, idealo, klarna, wish.com, etsy' },
  { cat: 'Kleidung & Schuhe', dir: 'out', words: 'zalando, about you, h&m, hm.com, primark, c&a, deichmann, tk maxx, snipes, peek & cloppenburg, p&c, breuninger, shein, bonprix, vinted, esprit, s.oliver, jack & jones, only store, zara, mango, uniqlo, humanic, görtz, goertz, footlocker, foot locker, nike, adidas, puma' },
  { cat: 'Elektronik & Technik', dir: 'out', words: 'mediamarkt, media markt, saturn, cyberport, alternate, notebooksbilliger, conrad, apple store, gravis, mindfactory, caseking, euronics, reichelt' },
  { cat: 'Haushalt, Möbel & Baumarkt', dir: 'out', words: 'ikea, home24, westwing, wayfair, poco, roller gmbh, xxxlutz, höffner, hoeffner, porta möbel, obi, bauhaus, hornbach, toom, hagebau, globus baumarkt, action, tedi, kik, woolworth, tchibo, depot gmbh, jysk, dänisches bettenlager, thomas philipps, nanu-nana, butlers' },
  { cat: 'Abos & Medien', dir: 'out', words: 'netflix, spotify, disney, apple.com, itunes, google play, google one, google storage, google *, youtube, dazn, sky , rundfunk, beitragsservice, ard zdf, audible, kindle, joyn, rtl+, rtl plus, paramount, crunchyroll, deezer, tidal, playstation, xbox, nintendo, steam, microsoft, adobe, dropbox, icloud, chatgpt, openai, anthropic, patreon, zeitung, abo , abonnement, spiegel, faz, süddeutsche, sueddeutsche, readly, blinkist, duolingo, waipu, zattoo, magentatv' },
  { cat: 'Freizeit, Sport & Reisen', dir: 'out', words: 'fitness, mcfit, clever fit, fitx, urban sports, john reed, kino, cinemaxx, cineplex, uci, cinestar, theater, konzert, eventim, ticketmaster, museum, schwimmbad, therme, freibad, sportverein, turnverein, mitgliedsbeitrag, vereinsbeitrag, booking.com, airbnb, expedia, hotel, lufthansa, eurowings, ryanair, easyjet, condor, tui, holidaycheck, ab-in-den-urlaub, ferienwohnung, fewo, decathlon, intersport, sportscheck, thalia, hugendubel, buchhandlung, lotto, tipico' },
  { cat: 'Bildung & Kinder', dir: 'out', words: 'schule, kita, kindergarten, kindertagesstätte, hort, volkshochschule, vhs, universität, universitaet, hochschule, studiengebühr, semesterbeitrag, studierendenwerk, studentenwerk, nachhilfe, musikschule, babyone, mytoys, smyths, spielwaren, taschengeld' },
  { cat: 'Haustier', dir: 'out', words: 'fressnapf, zooplus, tierarzt, tierklinik, futterhaus, tiernahrung, hundeschule' },
  { cat: 'Spenden', dir: 'out', words: 'spende, unicef, caritas, diakonie, rotes kreuz, drk, greenpeace, wwf, ärzte ohne grenzen, aerzte ohne grenzen, misereor, brot für die welt, sos-kinderdorf, plan international, welthungerhilfe, tafel' },
  { cat: 'Kredit & Finanzierung', dir: 'out', words: 'kredit, darlehen, tilgung, ratenzahlung, rate , finanzierung, ratepay, santander, targobank, creditplus, auxmoney, smava, barclays, hanseatic, leasing, consors finanz, bnp paribas, cofidis, advanzia' },
  { cat: 'Bankgebühren', dir: 'out', words: 'kontoführung, kontofuehrung, gebühr, gebuehr, rechnungsabschluss, kontoabschluss, sollzins, dispozins, überziehungszins, ueberziehungszins, auslandseinsatz, kartenpreis, jahresgebühr, verwahrentgelt, typ:abschluss, typ:entgelt' },
  { cat: 'Bargeld', dir: 'out', words: 'geldautomat, bargeld, barauszahlung, bar-auszahlung, auszahlung gaa, gaa, atm, cash group, typ:gaa, typ:geldautomat, typ:auszahlung' },
  { cat: 'PayPal (Händler unbekannt)', dir: 'out', words: 'paypal' },
];

export function sanitizeRules(rules) {
  if (!Array.isArray(rules)) return DEFAULT_RULES;
  return rules.slice(0, 300).map((r) => ({
    cat: String(r?.cat || '').trim().slice(0, 60),
    dir: ['in', 'out'].includes(r?.dir) ? r.dir : '',
    words: String(r?.words || '').slice(0, 8000),
  })).filter((r) => r.cat && r.words.trim());
}

// Eigene IBANs (alle Konten des Nutzers): Zahlungen dazwischen sind Umbuchungen
let OWN_IBANS = new Set();
export function setOwnIbans(list) { OWN_IBANS = new Set((list || []).filter(Boolean).map((x) => String(x).replace(/\s/g, '').toUpperCase())); }
export const UMBUCHUNG = 'Umbuchung (eigene Konten)';

const isWordChar = (c) => !!c && /[\p{L}\p{N}]/u.test(c);
/** Kurze Begriffe (< 6 Zeichen) nur am Wortanfang, laengere ueberall. Leerzeichen am Ende ("kauf ") = ganzes Wort. */
function hit(hay, raw) {
  const whole = / $/.test(raw);
  const k = raw.trim().toLowerCase();
  if (!k) return false;
  const anywhere = k.length >= 6 && !whole;
  let i = hay.indexOf(k);
  while (i !== -1) {
    const startOk = anywhere || !isWordChar(hay[i - 1]) || !isWordChar(k[0]);
    const endOk = !whole || !isWordChar(hay[i + k.length]);
    if (startOk && endOk) return true;
    i = hay.indexOf(k, i + 1);
  }
  return false;
}
const typeText = (t) => `${t.transactionType?.text || ''} ${t.transactionType?.key || ''}`.toLowerCase();

/** Liefert die erste passende Kategorie (Regeln werden von oben nach unten geprueft). */
export function categorize(t, rules = DEFAULT_RULES) { return classify(t, rules).cat; }
/** Wie categorize, sagt aber zusaetzlich, woher die Zuordnung kommt: own | rule | auto (geschaetzt) | other */
export function classify(t, rules = DEFAULT_RULES) {
  const amount = num(t.amount) ?? 0;
  const cp = counterparty(t);
  if (cp.iban && OWN_IBANS.has(cp.iban.replace(/\s/g, '').toUpperCase())) return { cat: UMBUCHUNG, src: 'own' };
  const hay = ` ${cp.name} ${purpose(t)} `.toLowerCase();
  const typ = ` ${typeText(t)} `;
  const normH = normHay(hay);
  for (const r of rules) {
    if (r.dir === 'in' && amount < 0) continue;
    if (r.dir === 'out' && amount >= 0) continue;
    for (const w of r.words.split(',')) {
      const m = /^\s*typ:(.+)$/i.exec(w);
      if (m ? hit(typ, m[1]) : (hit(hay, w.replace(/^\s+/, '')) || hit(normH, w.replace(/^\s+/, '')))) return { cat: r.cat, src: 'rule' };
    }
  }
  // eingebautes Haendlerverzeichnis (nach den eigenen Regeln, vor der Schaetzung)
  const isCard = /karte|visa|card|debit|girocard|maestro/.test(typ);
  if (amount < 0 && (isCard || !looksLikePerson(cp.name))) {
    const norm = normHay(hay);
    for (const [cat, words] of MERCHANTS) for (const w of words) if (hit(norm, w) || hit(hay, w)) return { cat, src: 'dict' };
  }
  const auto = heuristicCat(t, amount, cp, hay);
  return auto ? { cat: auto, src: 'auto' } : { cat: fallbackCat(t, amount), src: 'other' };
}

// Zahlungsdienst-Praefixe ("SUMUP *CAFE X", "SQ *BAR", "ZTL*…", "PAYPAL *SHOP") entfernen, Trennzeichen zu Leerzeichen
const PROCESSORS = /\b(sumup|sum up|sq|square|ztl|zettle|izettle|paypal|pp|lsp|stripe|crv|vr pay|vrpay|payone|adyen|mollie|klarna|google|apple pay|nayax|wpy|wl|ccv|concardis|nexi|unzer|sp|tst|dnh|gpay|amzn mktp)\s*\*\s*/g;
export function normHay(hay) {
  return ' ' + hay.toLowerCase().replace(PROCESSORS, ' ').replace(/[._*#/\\|+]+/g, ' ').replace(/\s{2,}/g, ' ').trim() + ' ';
}

// Grosses Verzeichnis deutscher/europaeischer Ketten und Haendler (Kartenzahlungen). Gleiche Trefferlogik wie Regeln.
const M = (cat, s) => [cat, s.split(',').map((x) => x.replace(/^\s+/, '')).filter((x) => x.trim())];
export const MERCHANTS = [
  M('Lebensmittel & Drogerie', 'rewe, edeka, e-center, e center, marktkauf, aldi, lidl, netto , netto marken, penny, kaufland, norma , globus, tegut, nahkauf, famila, combi markt, k+k, hit markt, real , v-markt, v markt, wasgau, feneberg, bünting, buenting, jibi, citti, sky markt, hieber, denns, alnatura, basic bio, bio company, vollcorner, superbiomarkt, ebl naturkost, dm-drogerie, dm drogerie, dm markt, dm fil, dm , rossmann, müller drogerie, mueller drogerie, budni, budnikowsky, drogerie, edeka center, spar express, rewe to go, rewe city, nah und gut, nah & gut, getränke hoffmann, getraenke hoffmann, trinkgut, fristo, logo getränke, orterer, hol ab, flaschenpost, durstexpress, picnic, knuspr, gorillas, flink, getir, hellofresh, marley spoon, rapunzel, metro , selgros, transgourmet, asia markt, asiamarkt, go asia, türkischer markt, cagdas, bäckerei, baeckerei, backstube, backhaus, backshop, bakery, boulangerie, kamps, ditsch, wiener feinbäcker, steinecke, ihle, lila bäcker, junge die bäckerei, bäckerei junge, schäfer\'s, schaefers, sternenbäck, k&u bäckerei, malzers, oebel, harry brot, metzgerei, fleischerei, metzger, schlachterei, wurst, käserei, kaeserei, obst, gemüse, gemuese, hofladen, wochenmarkt, feinkost, kiosk, späti, spaeti, tabak, lotto-toto, presse & buch, press & books, zeitschriften, tankstellenshop'),
  M('Restaurant & Café', 'mcdonald, mc donald, burger king, kfc, subway, five guys, hans im glück, hans im glueck, peter pane, l\'osteria, losteria, vapiano, block house, maredo, nordsee, dean & david, dean&david, backwerk, coffee fellows, starbucks, tchibo coffee, balzac, espresso house, caffè nero, cafe nero, costa coffee, einstein kaffee, woyton, segafredo, bagel brothers, wienerwald, kochlöffel, kochloeffel, pizza hut, domino, call a pizza, joey\'s, joeys pizza, smileys, lieferando, wolt, uber eats, ubereats, deliveroo, foodora, too good to go, toogoodtogo, burgerme, burger me, ikea restaurant, ikea bistro, mensa, kantine, studierendenwerk, studentenwerk, sushi, ramen, pho , thai , asia imbiss, döner, doener, kebab, kebap, falafel, gyros, pizzeria, ristorante, trattoria, osteria, taverna, bistro, brasserie, gasthaus, gasthof, gaststätte, gaststaette, wirtshaus, brauhaus, bräu, braeu, biergarten, weinstube, kneipe, eiscafe, eiscafé, eisdiele, gelateria, confiserie, konditorei, café, cafe , cafe, coffee, kaffee, rösterei, roesterei, restaurant, imbiss, grill, burger, curry, snack, food, bowl, poke, bar , pub , lounge, cocktail, steakhouse, autohof, rasthof, raststätte, raststaette, tank & rast, serways, marché, marche mövenpick'),
  M('Mobilität & Auto', 'aral, shell, esso, jet , jet tank, totalenergies, total , agip, eni , avia, star tankstelle, orlen, omv, bft, hem , hem tankstelle, westfalen tankstelle, oil!, oil tank, q1 , tamoil, classic tankstelle, team tankstelle, sb tank, tankstelle, tankcenter, tank , ladestation, ionity, enbw mobility, tesla supercharger, tesla , fastned, allego, elli , ewe go, maingau, plugsurfing, chargepoint, deutsche bahn, db vertrieb, db fernverkehr, db regio, db bahn, bahn.de, db automat, s-bahn, u-bahn, bvg, mvg, mvv, hvv, vbb, rmv, vrs, kvb, vrr, vgn, vvs, kvv, dvb, lvb, üstra, uestra, rheinbahn, bogestra, dsw21, swb , swa , vag , vgf, ssb, rnv, nahverkehr, verkehrsbetrieb, verkehrsverbund, deutschlandticket, d-ticket, flixbus, flixtrain, blablacar, uber , bolt , free now, freenow, taxi, mytaxi, share now, sharenow, miles mobility, we share, weshare, sixt, europcar, hertz, avis, enterprise rent, buchbinder, starcar, lime , tier , voi , dott , nextbike, call a bike, parkhaus, parkhäuser, parken, parking, parkplatz, parkautomat, parkster, easypark, paybyphone, park now, parknow, apcoa, contipark, q-park, qpark, interparking, peter park, maut, vignette, asfinag, autobahn, adac, a.t.u, atu , pitstop, euromaster, vergölst, vergoelst, reifen, werkstatt, autohaus, kfz, autoteile, kfzteile24, motointegrator, autodoc, waschstraße, waschstrasse, waschanlage, car wash, carwash, mr. wash, mr wash, tüv, tuev, dekra, gtü, gtue, zulassungsstelle'),
  M('Kleidung & Schuhe', 'h&m, h & m, hm.com, primark, c&a, c & a, zara, bershka, pull&bear, pull & bear, stradivarius, massimo dutti, mango, uniqlo, new yorker, only , vero moda, jack & jones, jack&jones, s.oliver, s oliver, esprit, tom tailor, marc o\'polo, marc o polo, street one, cecil, gerry weber, olymp, hugo boss, boss store, tommy hilfiger, calvin klein, levi, lacoste, guess, superdry, hollister, abercrombie, gap , adidas, nike, puma, reebok, asics, new balance, skechers, deichmann, görtz, goertz, reno schuhe, siemes, schuh, salamander, snipes, foot locker, footlocker, jd sports, sidestep, tk maxx, tkmaxx, takko, kik , ernsting, nkd, woolworth textil, peek & cloppenburg, peek&cloppenburg, p&c, anson, breuninger, galeria, karstadt, kaufhof, engelhorn, sinnleffers, wöhrl, woehrl, hirmer, ludwig beck, aldi textil, zalando, about you, aboutyou, shein, bonprix, otto mode, asos, vinted, outlet, designer outlet, modehaus, fashion, boutique, bekleidung, textil'),
  M('Elektronik & Technik', 'mediamarkt, media markt, media-markt, saturn, expert , euronics, conrad, cyberport, notebooksbilliger, alternate, mindfactory, caseking, reichelt, apple store, apple.com/de, gravis, samsung, xiaomi, huawei, logitech, telekom shop, vodafone shop, o2 shop, handyshop, handy shop, gamestop, game stop, pc spezialist, berlet, medimax, ep: , ep:, electronic partner, lidl connect'),
  M('Haushalt, Möbel & Baumarkt', 'ikea, obi , obi markt, bauhaus, hornbach, toom, hagebau, hellweg, globus baumarkt, bauking, raiffeisen markt, sonderpreis baumarkt, pflanzen kölle, pflanzen koelle, dehner, gartencenter, gärtnerei, gaertnerei, blumen, florist, fleurop, poco, roller , xxxlutz, xxl lutz, höffner, hoeffner, porta , segmüller, segmueller, möbel kraft, moebel kraft, mömax, moemax, sconto, opti-wohnwelt, jysk, dänisches bettenlager, home24, westwing, wayfair, depot gmbh, butlers, nanu-nana, nanu nana, action , tedi , tedi gmbh, euroshop, mäc geiz, maec geiz, thomas philipps, kodi , tchibo, woolworth, rofu, smyths, kaufhaus, søstrene grene, sostrene grene, flying tiger, hema , clas ohlson, wmf , zwilling, villeroy, rituals, yankee candle, schlüsseldienst, schuster, änderungsschneiderei, reinigung, wäscherei, waescherei, waschsalon'),
  M('Gesundheit', 'apotheke, apo , pharmacy, docmorris, shop apotheke, shop-apotheke, medpex, sanicare, mycare, aponeo, fielmann, apollo optik, apollo-optik, krass optik, pro optik, optiker, optik, kind hörgeräte, kind hoergeraete, amplifon, geers, hörgeräte, hoergeraete, sanitätshaus, sanitaetshaus, orthopädie, orthopaedie, arztpraxis, zahnarztpraxis, praxis, klinik, krankenhaus, labor, physio, ergotherapie, logopädie, logopaedie, heilpraktiker, osteopath, dr. med, dr.med'),
  M('Körperpflege & Friseur', 'friseur, frisör, frisoer, barber, barbershop, haarstudio, hair , haircut, klier, essanelle, ryf , cut & color, kosmetik, nagelstudio, nails, beauty, waxing, douglas, flaconi, parfümerie, parfuemerie, parfümerie pieper, mueller parfuemerie, the body shop, lush , kiko, rituals cosmetics, massage, wellness, solarium, sonnenstudio, tattoo, piercing'),
  M('Freizeit, Sport & Reisen', 'decathlon, intersport, sportscheck, sport scheck, sport 2000, karstadt sports, bike , fahrrad, radhaus, zweirad, rose bikes, bike24, bergfreunde, globetrotter, jack wolfskin, mcfit, mc fit, clever fit, fitx, fitness first, john reed, urban sports, easyfit, kieser, ai fitness, injoy, sportpark, schwimmbad, hallenbad, freibad, therme, sauna, kletterhalle, boulder, bowling, minigolf, trampolin, lasertag, escape, kino, cinemaxx, cineplex, cinestar, uci , yorck, filmtheater, theater, oper , konzert, philharmonie, eventim, ticketmaster, reservix, adticket, museum, ausstellung, zoo , tierpark, wildpark, freizeitpark, europa-park, europapark, phantasialand, legoland, heide park, playmobil, sea life, booking.com, airbnb, expedia, hotels.com, trivago, hrs , hotel, hostel, motel, pension , gasthof hotel, a&o , meininger, ibis, motel one, b&b hotel, nh hotel, holiday inn, marriott, hilton, accor, lufthansa, eurowings, ryanair, easyjet, condor, tuifly, wizz, sunexpress, klm, air france, flughafen, airport, duty free, heinemann, tui , dertour, alltours, check24 reise, holidaycheck, ab-in-den-urlaub, camping, campingplatz, ferienwohnung, fewo, ferienhaus, skipass, bergbahn, seilbahn, lotto, lottoland, tipico, bwin, spielbank, casino, spielhalle, merkur spielothek, thalia, hugendubel, mayersche, osiander, buchhandlung, bücher, buecher, weltbild, spielwaren, toys, lego, games workshop, modellbau, hobby, bastel, idee. creativmarkt, idee creativ, gerstaecker, boesner, musikhaus, thomann, just music'),
  M('Abos & Medien', 'netflix, spotify, disney plus, disneyplus, disney+, apple.com/bill, apple com bill, itunes, icloud, google play, google one, google storage, youtube, dazn, sky deutschland, wow tv, joyn, rtl+, rtlplus, paramount, crunchyroll, deezer, tidal, audible, kindle, amazon prime, prime video, amazon digital, amazon music, playstation, psn , xbox, microsoft, nintendo, steam, steampowered, epic games, ea.com, blizzard, ubisoft, twitch, adobe, dropbox, chatgpt, openai, anthropic, claude.ai, midjourney, github, notion, canva, patreon, onlyfans, readly, blinkist, duolingo, babbel, waipu, zattoo, magenta tv, dyn media, spiegel, zeit online, faz, süddeutsche, sueddeutsche, bild plus, welt plus, handelsblatt, heise, golem'),
  M('Online-Handel', 'amazon, amzn, otto , otto.de, ebay, temu, aliexpress, alibaba, wish , etsy, kaufland.de, galaxus, idealo, check24, real.de, lidl.de, aldi-onlineshop, tchibo.de, bol.com, cdiscount, vente-privee, veepee, limango, westwing, avocadostore, shopify, wix , klarna, afterpay, ratepay, billpay, computop'),
  M('Haustier', 'fressnapf, das futterhaus, futterhaus, zooplus, zoo & co, zoo zajac, tierarzt, tierklinik, tierpraxis, tierbedarf, hundesalon, hundeschule, reitstall, reitverein'),
  M('Bildung & Kinder', 'babyone, baby one, mytoys, smyths toys, toys r us, spielzeug, kita, kindergarten, schule, schulbedarf, schreibwaren, mcpaper, mc paper, nanu, volkshochschule, vhs , musikschule, nachhilfe, schülerhilfe, schuelerhilfe, studienkreis, universität, universitaet, hochschule'),
  M('Spenden', 'spende, donation, unicef, caritas, diakonie, rotes kreuz, drk , greenpeace, wwf , nabu , bund e.v., amnesty, ärzte ohne grenzen, aerzte ohne grenzen, msf , sos-kinderdorf, welthungerhilfe, tafel, betterplace, gofundme'),
  M('Bargeld', 'geldautomat, atm , cash group, cashpool, bargeld, barauszahlung, cashback auszahlung'),
];

// ---------------- Heuristik fuer alles, was keine Regel trifft ----------------
// Greift NACH den Regeln (eigene Zuordnungen haben also immer Vorrang). Ergebnisse sind Schaetzungen.
const COMPANY = /\b(gmbh|ag|kg|ohg|ug|mbh|se|e\.\s?k\.?|e\.\s?v\.?|eg|gbr|ltd|limited|inc|llc|corp|s\.?a\.?r\.?l|sarl|s\.?a\.?|b\.?v\.?|n\.?v\.?|plc|holding|group|gruppe|bank|sparkasse|volksbank|kasse|versicherung|service|services|handel|vertrieb|verwaltung|zentrale|werke|stadt|gemeinde|amt|verlag|shop|store|markt|center|studio|praxis|kanzlei|apotheke|hotel|restaurant|café|cafe|bäckerei|systems|solutions|consulting|media|online|international|europe|deutschland|germany|co\.)\b/i;
/** Sieht der Name nach einer Privatperson aus? ("Max Mustermann", "Mustermann, Erika", "Herrn Dr. Max Muster") */
export function looksLikePerson(name) {
  const n = String(name || '').replace(/(^|\s)(herrn?|frau|dr\.?|prof\.?|med\.?|und|u\.|&)(?=\s|$)/gi, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!n || n.length > 45 || /\d|@|\*|\.(com|de|net)\b/i.test(n) || COMPANY.test(name)) return false;
  const parts = n.replace(',', ' ').split(/\s+/).filter(Boolean);
  return parts.length >= 2 && parts.length <= 5 && parts.every((p) => /^[\p{Lu}][\p{L}'.-]*$/u.test(p) || /^(von|van|de|der|zu|di|da|le|la)$/i.test(p));
}
const H = (cat, re) => ({ cat, re });
const HEUR_OUT = [
  H('Beratung, Recht & Steuerberatung', /rechtsanwalt|anwält|anwaelt|kanzlei|notar|steuerberat|lohnsteuerhilfe|inkasso|gerichtskasse|justizkasse/),
  H('Behörden & Gebühren', /stadtverwaltung|stadt |gemeinde(?!werk)|landkreis|kreisverwaltung|landratsamt|bürgeramt|buergeramt|standesamt|ordnungsamt|zulassungsstelle|landesamt|bundesamt|landeskasse|bundesagentur|\bamt\b|behörde|behoerde|gebührenbescheid|verwaltungsgebühr|personalausweis|reisepass/),
  H('Vereine & Mitgliedsbeiträge', /e\.\s?v\.|\bverein|stiftung|kirchengemeinde|förderverein|foerderverein|gewerkschaft|mitglied|beitrag 20\d\d|jahresbeitrag/),
  H('Handwerker & Dienstleistungen', /handwerk|elektro|sanitär|sanitaer|heizungsbau|heizung |installat|maler|dachdecker|tischlerei|schreinerei|zimmerei|bauunternehm|gartenbau|gärtner|landschaftsbau|gebäudereinigung|reinigung|hausmeister|umzug|schlüsseldienst|schluesseldienst|kaminkehrer|wartung|reparatur|montage|fliesen|glaserei|schlosserei/),
  H('Körperpflege & Friseur', /friseur|frisör|frisoer|barber|haarstudio|hair|kosmetik|nagelstudio|nails|massage|beauty|parfümerie|parfuemerie|douglas|flaconi|wellness|spa\b|tattoo/),
  H('Restaurant & Café', /bäck|baeck|konditor|kaffee|coffee|espresso|eiscafe|eiscafé|gelato|grill|küche|kueche|kitchen|burger|pizza|asia|sushi|thai|wok|ramen|bistro|\bbar\b|\bpub\b|lounge|kneipe|imbiss|snack|food|dining|steakhouse|taverna|osteria|trattoria|curry|kebap|kebab|falafel|bowl|eatery|mensa|kantine|catering/),
  H('Gesundheit', /apothek|pharma|medic|medizin|dental|zahn|ortho|therapie|therapeut|praxis|\bdr\.|dr\. med|klinik|labor|optik|akustik|sanitätshaus|sanitaetshaus|pflege/),
  H('Mobilität & Auto', /tank|fuel|petrol|benzin|diesel|parking|parkhaus|parkplatz|garage|\bauto|kfz|car wash|carwash|waschanlage|reifen|taxi|cab\b|ticket|fahrkarte|verkehrsbetrieb|verkehrsverbund|nahverkehr|mobility|rental|mietwagen|charging|laden.*strom/),
  H('Freizeit, Sport & Reisen', /hotel|hostel|motel|resort|ferien|urlaub|reise|travel|airline|airways|airport|flughafen|booking|camping|museum|zoo\b|tierpark|freizeitpark|kino|cinema|theater|konzert|festival|ticket|bowling|kletter|golf|sport|fitness|gym\b|schwimm|bad\b|therme|sauna|lotto|casino|wett/),
  H('Lebensmittel & Drogerie', /supermarkt|lebensmittel|getränk|getraenk|feinkost|metzger|fleischer|obst|gemüse|gemuese|bio ?markt|biomarkt|naturkost|drogerie|kiosk|späti|spaeti|tabak|weinhandel|vinothek/),
  H('Haushalt, Möbel & Baumarkt', /baumarkt|möbel|moebel|einrichtung|küchen|kuechen|deko|haushalt|garten|blumen|florist|gärtnerei|gaertnerei|raumausstatt|teppich|matratzen|betten/),
  H('Kleidung & Schuhe', /mode|fashion|textil|bekleidung|schuh|shoes|outfit|jeans|boutique|sportswear/),
  H('Elektronik & Technik', /elektronik|electronic|computer|handy|mobilfunk|technik|tech\b|software|hardware|apple|samsung|gaming/),
  H('Bildung & Kinder', /schule|akademie|academy|seminar|kurs\b|kurse|weiterbildung|fortbildung|bücher|buecher|buch|verlag|bibliothek|spielzeug|spielwaren|kinder|baby/),
  H('Abos & Medien', /abo\b|abonnement|subscription|membership|mitgliedschaft|premium|cloud|streaming|magazin|zeitschrift|zeitung|news/),
  H('Online-Handel', /www\.|\.com\b|\.de\b|\.eu\b|\.net\b|online|\bshop\b|webshop|marketplace|mktp|versand/),
  H('Einkäufe (Geschäfte, sonstige)', /markt|kaufhaus|warenhaus|galeria|center|outlet|store|laden|filiale|handel|retail/),
];
const HEUR_IN = [
  H('Einnahmen aus Rechnungen / Selbständigkeit', /rechnung|re\.?-?nr|rg\.?-?nr|invoice|honorar|auftrag|projekt|leistung vom|leistungszeitraum/),
  H('Geschenke & Privat', /geschenk|geburtstag|weihnacht|hochzeit|taufe|ostern|danke|für dich|fuer dich/),
  H('Erstattungen & Rückzahlungen', /auslage|anteil|zurück|zurueck|rückzahlung|rueckzahlung|ausgleich|erstatt|gutschrift|kaution/),
];
function heuristicCat(t, amount, cp, hay) {
  const ty = typeText(t);
  const card = /karte|visa|card|debit|girocard|maestro/.test(ty);
  const list = amount < 0 ? HEUR_OUT : HEUR_IN;
  // "Haarstudio Lisa" ist keine Person: Name enthaelt ein Branchenwort
  const person = looksLikePerson(cp.name) && !HEUR_OUT.some((x) => x.re.test(` ${cp.name.toLowerCase()} `));
  // Bei Personen nur den Verwendungszweck auswerten (Namen wie "Becker" sollen nicht "Bäckerei" treffen)
  const text = person ? ` ${purpose(t)} `.toLowerCase() : hay;
  for (const x of list) if (x.re.test(text)) return x.cat;
  if (person && !card) return amount < 0 ? 'Überweisungen an Privatpersonen' : 'Geld von Privatpersonen';
  if (amount >= 0 && cp.name && COMPANY.test(cp.name)) return 'Zahlungen von Firmen & Institutionen';
  if (amount < 0 && !card && /rechnung|re\.?-?nr|rg\.?-?nr|invoice|kunden-?nr|kundennummer|vertrags-?nr|vertragsnummer|mandat/.test(text)) return 'Rechnungen & Verträge (sonstige)';
  return null;
}
export const HEURISTIC_CATS = new Set([...HEUR_OUT, ...HEUR_IN].map((x) => x.cat).concat(['Überweisungen an Privatpersonen', 'Geld von Privatpersonen', 'Zahlungen von Firmen & Institutionen', 'Rechnungen & Verträge (sonstige)']));

/** "Sonstige" nach Zahlungsart aufschluesseln, damit klar ist, was dahinter steckt. */
function fallbackCat(t, amount) {
  const ty = typeText(t);
  const base = amount >= 0 ? 'Sonstige Eingänge' : 'Sonstige Ausgaben';
  const kind = /karte|visa|card|debit|girocard|maestro/.test(ty) ? 'Kartenzahlung'
    : /lastschrift|belastung|einzug/.test(ty) ? 'Lastschrift'
    : /dauerauftrag|standing/.test(ty) ? 'Dauerauftrag'
    : /überweisung|ueberweisung|übertrag|uebertrag|transfer|gutschrift/.test(ty) ? 'Überweisung'
    : '';
  return kind ? `${base} · ${kind}` : base;
}
export const isOther = (cat) => /^Sonstige (Eingänge|Ausgaben)/.test(cat);

/** Schluesselwort aus einem Umsatz fuer eine neue Regel vorschlagen (Gegenpartei, sonst Anfang des Zwecks). */
const cleanKw = (s) => String(s || '').toLowerCase()
  .replace(/\b(gmbh|ag|se|kg|ohg|ug|e\.?v\.?|mbh|co\.?|& co\.?|ltd|inc|s\.a\.r\.l\.|sarl|s\.c\.a\.|sca|b\.?v\.?|n\.?v\.?|ab|europe|deutschland|germany|international)(?=$|[\s.,])/g, ' ')
  .replace(/\b\d{3,}\b/g, ' ').replace(/(^|\s)\S(?=\s|$)/g, ' ')
  .replace(/[.,;:\-–/]+(?=\s|$)/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 40).trim();
export function suggestKeyword(t) {
  const k = rawKeyword(t); const c = cleanKw(k);
  return c.length >= 3 ? c : k;
}
function rawKeyword(t) {
  const pz = purpose(t);
  // PayPal/Klarna & Co.: Haendler steht im Verwendungszweck
  if (/paypal|klarna|google pay|apple pay/i.test(counterparty(t).name)) {
    const m = /(?:einkauf bei|ihr einkauf bei|zahlung an|purchase at)\s+([^,.;]+)/i.exec(pz);
    if (m) return m[1].toLowerCase().replace(/\b(gmbh|ag|ab|ltd|inc|sarl|bv)\b/g, '').replace(/\s{2,}/g, ' ').trim().slice(0, 40);
    const w = pz.replace(/\bPP\.\d+\.PP\b/gi, ' ').replace(/[\d/.:-]{4,}/g, ' ').replace(/[^\p{L}&+ ]+/gu, ' ').replace(/\s{2,}/g, ' ').trim().toLowerCase();
    if (w.length >= 3) return w.split(' ').slice(0, 2).join(' ').slice(0, 40);
  }
  let n = counterparty(t).name.toLowerCase().replace(PROCESSORS, ' ')
    .replace(/\b(gmbh|ag|se|kg|ohg|ug|e\.?v\.?|mbh|co\.?|& co\.?|ltd|inc|s\.a\.r\.l\.|sarl|s\.c\.a\.|sca|bv|nv|europe|deutschland|germany)\b/g, ' ')
    .replace(/[.,]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (n.length >= 3 && !/^(visa|mastercard|debitkarte|girocard|kartenzahlung)/.test(n)) return n.slice(0, 40);
  // Kartenzahlung ohne Gegenpartei: Haendler aus dem Verwendungszweck ("REWE MARKT//BERLIN/DE 2026-11-02T…")
  const m = /([^/]{3,})\/\/([^/]*)\/[A-Z]{2}\b/.exec(pz);
  const raw = (m ? m[1] : pz).toLowerCase().replace(PROCESSORS, ' ')
    .replace(/\b(kartenzahlung|kartenverfügung|kartenverfuegung|visa|debit|debitkarte|girocard|mastercard|maestro|ec|kauf|umsatz|karte|nr\.?|kartennr\.?|sagt danke|vielen dank|danke|lastschrift|zahlung|bezahlung|transaktion|terminal|fil\.?|filiale)\b/g, ' ')
    .replace(/\d{4}-\d{2}-\d{2}t?[\d:.]*|\d{1,2}\.\d{1,2}\.\d{2,4}|\b\d+\b/g, ' ');
  const p = raw.replace(/[^\p{L}\p{N}&+. -]+/gu, ' ').replace(/\s{2,}/g, ' ').trim();
  return p.split(' ').slice(0, 3).join(' ').slice(0, 40);
}

// ---------------- Auswertungen ----------------
export function summarize(txs, rules) {
  const months = new Map(), cats = new Map(), parties = new Map();
  let inSum = 0, outSum = 0;
  for (const t of txs) {
    const a = num(t.amount) ?? 0; const d = dateOf(t.bookingDate || t.valutaDate);
    if (!d) continue;
    const mk = d.slice(0, 7);
    const mo = months.get(mk) || { month: mk, in: 0, out: 0 };
    if (a >= 0) { mo.in += a; inSum += a; } else { mo.out += a; outSum += a; }
    months.set(mk, mo);
    const c = categorize(t, rules);
    const co = cats.get(c) || { cat: c, sum: 0, count: 0 };
    co.sum += a; co.count++; cats.set(c, co);
    const n = counterparty(t).name || '(ohne Namen)';
    const po = parties.get(n) || { name: n, sum: 0, count: 0 };
    po.sum += a; po.count++; parties.set(n, po);
  }
  return {
    in: inSum, out: outSum, net: inSum + outSum, count: txs.length,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    categories: [...cats.values()].sort((a, b) => a.sum - b.sum),
    parties: [...parties.values()].sort((a, b) => a.sum - b.sum),
  };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Erkennt wiederkehrende Ausgaben (Abos, Vertraege, Daueraufträge). */
export const recKey = (t) => { const cp = counterparty(t); return (cp.iban || cp.name).toLowerCase().replace(/\s+/g, ' ').trim(); };
export function recurring(txs, { incoming = false } = {}) {
  const groups = new Map();
  for (const t of txs) {
    const a = num(t.amount) ?? 0; const d = dateOf(t.bookingDate);
    if ((incoming ? a <= 0 : a >= 0) || !d) continue;
    const cp = counterparty(t);
    const key = recKey(t);
    if (!key) continue;
    const g = groups.get(key) || { key, name: cp.name || cp.iban, items: [] };
    g.items.push({ d, a: Math.abs(a), mandate: t.directDebitMandateId || '' });
    groups.set(key, g);
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.items.length < 3) continue;
    g.items.sort((x, y) => x.d.localeCompare(y.d));
    const gaps = g.items.slice(1).map((it, i) => (Date.parse(it.d) - Date.parse(g.items[i].d)) / 86400000);
    const gap = median(gaps);
    const amounts = g.items.map((i) => i.a); const med = median(amounts);
    const stable = amounts.filter((x) => Math.abs(x - med) <= Math.max(1, med * 0.15)).length / amounts.length;
    let interval = null, perMonth = null;
    if (gap >= 5 && gap <= 9) { interval = 'wöchentlich'; perMonth = med * 52 / 12; }
    else if (gap >= 25 && gap <= 35) { interval = 'monatlich'; perMonth = med; }
    else if (gap >= 80 && gap <= 100) { interval = 'quartalsweise'; perMonth = med / 3; }
    else if (gap >= 170 && gap <= 200) { interval = 'halbjährlich'; perMonth = med / 6; }
    else if (gap >= 350 && gap <= 380) { interval = 'jährlich'; perMonth = med / 12; }
    if (!interval || stable < 0.6) continue;
    const last = g.items[g.items.length - 1];
    const next = new Date(Date.parse(last.d) + gap * 86400000);
    out.push({ key: g.key, name: g.name, interval, amount: med, perMonth, count: g.items.length, last: last.d, next: iso(next), gapDays: gap, directDebit: g.items.some((i) => i.mandate), history: g.items.map(({ d, a }) => ({ d, a })) });
  }
  return out.sort((a, b) => b.perMonth - a.perMonth);
}

// ---------------- CSV ----------------
/** format: 'de' (Semikolon, Dezimalkomma, BOM – Excel DE) | 'intl' (Komma, Dezimalpunkt) */
export function toCsv(columns, rows, format = 'de') {
  const sep = format === 'intl' ? ',' : ';';
  const cell = (v, type) => {
    if (v == null) return '';
    if (type === 'num') {
      if (v === '' || isNaN(Number(v))) return '';
      const s = String(Number(v));
      return format === 'intl' ? s : s.replace('.', ',');
    }
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // Formel-Injection in Excel verhindern
    return /["\n\r;,]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [columns.map((c) => cell(c.label)).join(sep)];
  for (const r of rows) lines.push(columns.map((c) => cell(c.get(r), c.type)).join(sep));
  return (format === 'intl' ? '' : '﻿') + lines.join('\r\n') + '\r\n';
}

// Spaltendefinitionen (gemeinsam fuer UI-Export und Server-Export)
export const COLS = {
  accountTx: (rules) => [
    { label: 'Buchungstag', get: (t) => dateOf(t.bookingDate) },
    { label: 'Valuta', get: (t) => t.valutaDate || '' },
    { label: 'Status', get: (t) => (t.bookingStatus === 'NOTBOOKED' ? 'vorgemerkt' : 'gebucht') },
    { label: 'Betrag', get: (t) => num(t.amount), type: 'num' },
    { label: 'Währung', get: (t) => t.amount?.unit || 'EUR' },
    { label: 'Gegenpartei', get: (t) => counterparty(t).name },
    { label: 'IBAN Gegenpartei', get: (t) => counterparty(t).iban },
    { label: 'BIC Gegenpartei', get: (t) => counterparty(t).bic },
    { label: 'Verwendungszweck', get: (t) => purpose(t) },
    { label: 'Umsatzart', get: (t) => t.transactionType?.text || t.transactionType?.key || '' },
    { label: 'Kategorie', get: (t) => categorize(t, rules) },
    { label: 'Referenz', get: (t) => t.reference || '' },
    { label: 'End-to-End-Referenz', get: (t) => t.endToEndReference || '' },
    { label: 'Gläubiger-ID', get: (t) => t.directDebitCreditorId || '' },
    { label: 'Mandatsreferenz', get: (t) => t.directDebitMandateId || '' },
  ],
  depotTx: () => [
    { label: 'Buchungstag', get: (t) => dateOf(t.bookingDate) },
    { label: 'Geschäftstag', get: (t) => dateOf(t.businessDate) },
    { label: 'Status', get: (t) => t.bookingStatus || '' },
    { label: 'Art', get: (t) => (typeof t.transactionType === 'string' ? t.transactionType : t.transactionType?.text || t.transactionType?.key || '') },
    { label: 'Richtung', get: (t) => t.transactionDirection || '' },
    { label: 'Wertpapier', get: (t) => t.instrument?.name || '' },
    { label: 'WKN', get: (t) => t.instrument?.wkn || '' },
    { label: 'ISIN', get: (t) => t.instrument?.isin || '' },
    { label: 'Stück', get: (t) => num(t.quantity), type: 'num' },
    { label: 'Ausführungskurs', get: (t) => num(t.executionPrice), type: 'num' },
    { label: 'Umsatzwert', get: (t) => num(t.transactionValue), type: 'num' },
    { label: 'Währung', get: (t) => t.transactionValue?.unit || t.executionPrice?.unit || '' },
  ],
  positions: () => [
    { label: 'Wertpapier', get: (p) => p.instrument?.name || '' },
    { label: 'WKN', get: (p) => p.wkn || p.instrument?.wkn || '' },
    { label: 'ISIN', get: (p) => p.instrument?.isin || '' },
    { label: 'Stück', get: (p) => num(p.quantity), type: 'num' },
    { label: 'Kurs', get: (p) => num(p.currentPrice?.price), type: 'num' },
    { label: 'Kurswährung', get: (p) => p.currentPrice?.price?.unit || '' },
    { label: 'Kurszeit', get: (p) => p.currentPrice?.priceDateTime || '' },
    { label: 'Einstandskurs', get: (p) => num(p.purchasePrice), type: 'num' },
    { label: 'Einstandswert', get: (p) => num(p.purchaseValue), type: 'num' },
    { label: 'Aktueller Wert', get: (p) => num(p.currentValue), type: 'num' },
    { label: 'G/V absolut', get: (p) => num(p.profitLossPurchaseAbs), type: 'num' },
    { label: 'G/V %', get: (p) => p.profitLossPurchaseRel?.percentString ?? num(p.profitLossPurchaseRel), type: 'num' },
    { label: 'Vortag absolut', get: (p) => num(p.profitLossPrevDayAbs), type: 'num' },
    { label: 'Vortag %', get: (p) => p.profitLossPrevDayRel?.percentString ?? num(p.profitLossPrevDayRel), type: 'num' },
  ],
  orders: () => [
    { label: 'Erstellt', get: (o) => o.creationTimestamp || '' },
    { label: 'Order-ID', get: (o) => o.orderId || '' },
    { label: 'Seite', get: (o) => o.side || '' },
    { label: 'Instrument', get: (o) => o.instrumentId || '' },
    { label: 'Ordertyp', get: (o) => o.orderType || '' },
    { label: 'Menge', get: (o) => num(o.quantity), type: 'num' },
    { label: 'Ausgeführt', get: (o) => num(o.executedQuantity), type: 'num' },
    { label: 'Limit', get: (o) => num(o.limit), type: 'num' },
    { label: 'Trigger', get: (o) => num(o.triggerLimit), type: 'num' },
    { label: 'Gültigkeit', get: (o) => [o.validityType, o.validity].filter(Boolean).join(' ') },
    { label: 'Handelsplatz', get: (o) => o.venueId || '' },
    { label: 'Status', get: (o) => o.orderStatus || '' },
  ],
  documents: () => [
    { label: 'Datum', get: (d) => dateOf(d.dateCreation) },
    { label: 'Art', get: (d) => docType(d) },
    { label: 'Name', get: (d) => d.name || '' },
    { label: 'Format', get: (d) => d.mimeType || '' },
    { label: 'Gelesen', get: (d) => (d.documentMetaData?.alreadyRead ? 'ja' : 'nein') },
    { label: 'Werbung', get: (d) => (d.advertisement ? 'ja' : 'nein') },
  ],
  history: () => [
    { label: 'Datum', get: (h) => h.d },
    { label: 'Konten', get: (h) => h.cash, type: 'num' },
    { label: 'Depot', get: (h) => h.depot, type: 'num' },
    { label: 'Gesamt', get: (h) => (h.cash || 0) + (h.depot || 0), type: 'num' },
  ],
};
