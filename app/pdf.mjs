// Minimaler PDF-Generator (A4, Helvetica/WinAnsi, Text, Tabellen, Balken) – ohne Abhaengigkeiten.
const PAGE_W = 595.28, PAGE_H = 841.89, M = 50;
const INK = [0.09, 0.13, 0.11], MUTED = [0.4, 0.45, 0.42], GREEN = [0.04, 0.42, 0.29], RED = [0.78, 0.16, 0.16], LINE = [0.86, 0.89, 0.87], HEAD = [0.93, 0.96, 0.94];
export const COLORS = { INK, MUTED, GREEN, RED, LINE, HEAD, YELLOW: [0.85, 0.62, 0.0], BLUE: [0.12, 0.37, 0.66] };

// Helvetica-Breiten (1/1000 em) fuer ASCII 32..126
const HW = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WIN = { 0x20ac: 0x80, 0x201a: 0x82, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2030: 0x89, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x2122: 0x99, 0x2248: 0x7e, 0x2192: 0x3e, 0x2212: 0x2d, 0x00a0: 0x20, 0x202f: 0x20 };
const SPECIAL_W = { 0xdf: 611, 0x80: 556, 0x96: 556, 0x97: 1000, 0x85: 1000, 0x84: 333, 0x93: 333, 0x94: 333, 0x95: 350, 0xb0: 400, 0xa7: 556, 0xd7: 584 };

function toWin(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const cp = ch.codePointAt(0);
    if (cp === 0x2192) { out += '->'; continue; }
    let b = cp < 128 ? cp : (cp >= 160 && cp <= 255 ? cp : WIN[cp]);
    if (b == null) b = 0x3f;
    if (b < 32 && b !== 9) continue;
    out += String.fromCharCode(b);
  }
  return out;
}
function charW(b) {
  if (b >= 32 && b <= 126) return HW[b - 32];
  if (SPECIAL_W[b]) return SPECIAL_W[b];
  if (b >= 0xc0) { const base = String.fromCharCode(b).normalize('NFD').charCodeAt(0); if (base >= 32 && base <= 126) return HW[base - 32]; }
  return 556;
}
export function textWidth(s, size, bold = false) {
  const w = toWin(s); let t = 0;
  for (let i = 0; i < w.length; i++) t += charW(w.charCodeAt(i));
  return (t * size / 1000) * (bold ? 1.06 : 1);
}
const esc = (w) => w.replace(/[\\()]/g, (c) => '\\' + c);
function fit(s, maxW, size, bold) {
  s = String(s ?? '');
  if (textWidth(s, size, bold) <= maxW) return s;
  while (s.length > 1 && textWidth(s + '…', size, bold) > maxW) s = s.slice(0, -1);
  return s + '…';
}
const f2 = (n) => Number(n).toFixed(2);

export class Pdf {
  constructor({ title = 'Bericht', footer = '' } = {}) {
    this.title = title; this.footer = footer || title; this.pages = []; this.newPage();
  }
  get width() { return PAGE_W - 2 * M; }
  newPage() { this.cur = []; this.pages.push(this.cur); this.y = PAGE_H - M; }
  ensure(h) { if (this.y - h < M + 20) this.newPage(); }
  text(x, y, s, { size = 10, bold = false, color = INK } = {}) {
    this.cur.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color.map(f2).join(' ')} rg ${f2(x)} ${f2(y)} Td (${esc(toWin(s))}) Tj ET`);
  }
  textR(xRight, y, s, o = {}) { this.text(xRight - textWidth(s, o.size || 10, o.bold), y, s, o); }
  rect(x, y, w, h, color) { this.cur.push(`${color.map(f2).join(' ')} rg ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re f`); }
  hline(y, color = LINE, w = 0.6) { this.cur.push(`${color.map(f2).join(' ')} RG ${w} w ${f2(M)} ${f2(y)} m ${f2(PAGE_W - M)} ${f2(y)} l S`); }
  space(n = 8) { this.y -= n; }

  h1(s, sub) {
    this.ensure(50);
    this.text(M, this.y - 20, s, { size: 20, bold: true, color: GREEN }); this.y -= 28;
    if (sub) { this.text(M, this.y - 10, sub, { size: 10, color: MUTED }); this.y -= 16; }
    this.hline(this.y - 4, GREEN, 1.2); this.y -= 14;
  }
  h2(s) {
    this.ensure(48);
    this.y -= 8; this.text(M, this.y - 13, s, { size: 13, bold: true, color: GREEN }); this.y -= 20;
  }
  p(s, { size = 9.5, color = MUTED, bold = false } = {}) {
    const words = String(s ?? '').split(/\s+/); let line = '';
    const lines = [];
    for (const w of words) { const t = line ? line + ' ' + w : w; if (textWidth(t, size, bold) > this.width && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line);
    for (const l of lines) { this.ensure(size + 4); this.text(M, this.y - size, l, { size, color, bold }); this.y -= size + 3.5; }
    this.y -= 3;
  }
  /** Kennzahlen-Kacheln: [{label, value, sub, color}] */
  kpis(items, perRow = 3) {
    const gap = 8, w = (this.width - gap * (perRow - 1)) / perRow, h = 48;
    for (let i = 0; i < items.length; i += perRow) {
      this.ensure(h + 8);
      items.slice(i, i + perRow).forEach((it, j) => {
        const x = M + j * (w + gap), y = this.y - h;
        this.rect(x, y, w, h, HEAD);
        this.text(x + 8, y + h - 14, fit(it.label, w - 16, 8.5), { size: 8.5, color: MUTED });
        this.text(x + 8, y + h - 31, fit(it.value, w - 16, 14, true), { size: 14, bold: true, color: it.color || INK });
        if (it.sub) this.text(x + 8, y + 7, fit(it.sub, w - 16, 8), { size: 8, color: MUTED });
      });
      this.y -= h + gap;
    }
    this.y -= 4;
  }
  /** cols: [{label, w (Anteil), align:'r'|'l'}], rows: [[...]] (Zellen: String oder {text,color,bold}) */
  table(cols, rows, { size = 8.8, total = null, empty = 'Keine Einträge' } = {}) {
    const tw = cols.reduce((s, c) => s + (c.w || 1), 0); const xs = []; let x = M;
    for (const c of cols) { xs.push(x); x += (c.w || 1) / tw * this.width; }
    const colW = (i) => (i + 1 < cols.length ? xs[i + 1] : M + this.width) - xs[i];
    const rh = size + 6.5;
    const header = () => {
      this.rect(M, this.y - rh, this.width, rh, HEAD);
      cols.forEach((c, i) => { const s = fit(c.label, colW(i) - 8, size, true); if (c.align === 'r') this.textR(xs[i] + colW(i) - 4, this.y - rh + 4.5, s, { size, bold: true }); else this.text(xs[i] + 4, this.y - rh + 4.5, s, { size, bold: true }); });
      this.y -= rh;
    };
    this.ensure(rh * 3); header();
    if (!rows.length) { this.text(M + 4, this.y - rh + 4.5, empty, { size, color: MUTED }); this.y -= rh; }
    const all = total ? [...rows, total.map((c) => (typeof c === 'object' && c ? { ...c, bold: true } : { text: c, bold: true }))] : rows;
    all.forEach((r, ri) => {
      if (this.y - rh < M + 20) { this.newPage(); header(); }
      r.forEach((cell, i) => {
        const c = typeof cell === 'object' && cell ? cell : { text: cell };
        const s = fit(c.text ?? '', colW(i) - 8, size, c.bold);
        const o = { size, bold: !!c.bold, color: c.color || INK };
        if (cols[i].align === 'r') this.textR(xs[i] + colW(i) - 4, this.y - rh + 4.5, s, o); else this.text(xs[i] + 4, this.y - rh + 4.5, s, o);
      });
      this.y -= rh;
      this.hline(this.y, total && ri === all.length - 2 ? INK : LINE, total && ri === all.length - 2 ? 0.8 : 0.4);
    });
    this.y -= 8;
  }
  /** Horizontale Balken: [{label, value, text, color}] */
  bars(items, { max } = {}) {
    const mx = max || Math.max(1, ...items.map((i) => Math.abs(i.value)));
    const lw = this.width * 0.52, tw = 60, bw = this.width - lw - tw - 12;
    for (const it of items) {
      this.ensure(16);
      this.text(M, this.y - 10, fit(it.label, lw - 6, 8.8), { size: 8.8 });
      this.rect(M + lw, this.y - 11, bw, 8, HEAD);
      this.rect(M + lw, this.y - 11, Math.max(1, Math.min(1, Math.abs(it.value) / mx) * bw), 8, it.color || GREEN);
      this.textR(M + this.width, this.y - 10, it.text ?? '', { size: 8.8, bold: true, color: it.textColor || INK });
      this.y -= 15;
    }
    this.y -= 6;
  }
  /** Saeulen fuer Monatswerte: [{label, a (pos), b (neg, Betrag)}] */
  columns(items, { height = 110, colorA = GREEN, colorB = RED } = {}) {
    this.ensure(height + 26);
    const mx = Math.max(1, ...items.map((i) => Math.max(i.a || 0, i.b || 0)));
    const base = this.y - height; const slot = this.width / Math.max(1, items.length); const w = Math.max(2, slot / 2 - 4);
    this.hline(base, LINE, 0.6);
    items.forEach((it, i) => {
      const x = M + i * slot + 3;
      if (it.a) this.rect(x, base, w, (it.a / mx) * (height - 10), colorA);
      if (it.b) this.rect(x + w + 2, base, w, (it.b / mx) * (height - 10), colorB);
      const lbl = fit(it.label, slot - 2, 7);
      this.text(M + i * slot + slot / 2 - textWidth(lbl, 7) / 2, base - 10, lbl, { size: 7, color: MUTED });
    });
    this.y = base - 20;
  }

  buffer() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(null), pages = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2_ = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    this.pages.forEach((ops, i) => {
      const foot = [`BT /F1 7.5 Tf ${MUTED.map(f2).join(' ')} rg ${f2(M)} 28 Td (${esc(toWin(this.footer))}) Tj ET`];
      const pg = `Seite ${i + 1} von ${this.pages.length}`;
      foot.push(`BT /F1 7.5 Tf ${MUTED.map(f2).join(' ')} rg ${f2(PAGE_W - M - textWidth(pg, 7.5))} 28 Td (${esc(toWin(pg))}) Tj ET`);
      const content = [...ops, ...foot].join('\n');
      const c = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2_} 0 R >> >> /Contents ${c} 0 R >>`));
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
    objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    const d = new Date(); const pd = `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}00Z`;
    const info = add(`<< /Title (${esc(toWin(this.title))}) /Producer (Finance Console) /CreationDate (${pd}) >>`);
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}
