// Minimaler SMTP-Client (SMTPS/465, STARTTLS/587 oder unverschluesselt nur im LAN) mit PDF-Anhang.
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

class Conn {
  constructor(sock) { this.attach(sock); }
  attach(sock) {
    this.sock = sock; this.buf = ''; this.waiters = []; this.err = null;
    sock.setEncoding('utf8');
    sock.on('data', (d) => { this.buf += d; this.flush(); });
    sock.on('error', (e) => { this.err = e; this.waiters.splice(0).forEach((w) => w.reject(e)); });
    sock.on('close', () => { const e = this.err || new Error('Verbindung vom Mailserver geschlossen'); this.waiters.splice(0).forEach((w) => w.reject(e)); });
  }
  flush() {
    while (this.waiters.length) {
      const lines = this.buf.split('\r\n'); let end = -1;
      for (let i = 0; i < lines.length - 1; i++) if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) { end = i; break; }
      if (end < 0) return;
      const resp = lines.slice(0, end + 1); this.buf = lines.slice(end + 1).join('\r\n');
      this.waiters.shift().resolve({ code: Number(resp[end].slice(0, 3)), text: resp.join('\n') });
    }
  }
  read() { return new Promise((resolve, reject) => { if (this.err) return reject(this.err); this.waiters.push({ resolve, reject }); this.flush(); }); }
  async cmd(line, ok, hide) {
    if (line != null) this.sock.write(line + '\r\n');
    const r = await this.read();
    if (!ok.includes(r.code)) throw new Error(`SMTP ${hide ? '(Anmeldung)' : line ? line.split(' ')[0] : 'Begrüßung'}: ${r.text.slice(0, 200)}`);
    return r;
  }
}

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap = (s) => s.replace(/.{1,76}/g, '$&\r\n');
const encWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addrs = (s) => String(s || '').split(/[,;\s]+/).map((x) => x.trim()).filter((x) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(x));

export function buildMessage({ from, to, subject, text, attachments = [] }) {
  const bnd = 'b' + crypto.randomBytes(12).toString('hex');
  const domain = String(from).split('@')[1] || 'localhost';
  const head = [
    `From: ${from}`, `To: ${addrs(to).join(', ')}`, `Subject: ${encWord(subject)}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(10).toString('hex')}@${domain}>`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${bnd}"`,
  ];
  const parts = [`--${bnd}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(b64(text))}`];
  for (const a of attachments) {
    const name = String(a.name).replace(/["\r\n]/g, '');
    parts.push(`--${bnd}\r\nContent-Type: ${a.type || 'application/octet-stream'}; name="${encWord(name)}"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${encWord(name)}"\r\n\r\n${wrap(a.data.toString('base64'))}`);
  }
  return head.join('\r\n') + '\r\n\r\n' + parts.join('\r\n') + `\r\n--${bnd}--\r\n`;
}

/** cfg: { host, port, security: 'tls'|'starttls'|'none', user, pass, from, to, insecure } */
export async function sendMail(cfg, { subject, text, attachments = [], to }) {
  const rcpt = addrs(to || cfg.to);
  if (!cfg.host || !cfg.from || !rcpt.length) throw new Error('Mailserver, Absender oder Empfänger fehlt.');
  const port = Number(cfg.port) || (cfg.security === 'tls' ? 465 : 587);
  const tlsOpts = { servername: cfg.host, rejectUnauthorized: !cfg.insecure, minVersion: 'TLSv1.2' };
  const sock = await new Promise((resolve, reject) => {
    const s = cfg.security === 'tls' ? tls.connect({ host: cfg.host, port, ...tlsOpts }) : net.connect({ host: cfg.host, port });
    s.setTimeout(30000, () => s.destroy(new Error('Zeitüberschreitung beim Mailserver')));
    s.once(cfg.security === 'tls' ? 'secureConnect' : 'connect', () => resolve(s)); s.once('error', reject);
  });
  const c = new Conn(sock);
  try {
    await c.cmd(null, [220]);
    let ehlo = await c.cmd('EHLO comdirect-console', [250]);
    if (cfg.security === 'starttls') {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Mailserver bietet kein STARTTLS an.');
      await c.cmd('STARTTLS', [220]);
      sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close');
      const t = await new Promise((resolve, reject) => { const x = tls.connect({ socket: sock, ...tlsOpts }); x.once('secureConnect', () => resolve(x)); x.once('error', reject); });
      t.setTimeout(30000, () => t.destroy(new Error('Zeitüberschreitung beim Mailserver')));
      c.attach(t);
      ehlo = await c.cmd('EHLO comdirect-console', [250]);
    }
    if (cfg.user) {
      if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) await c.cmd('AUTH PLAIN ' + Buffer.from(`\0${cfg.user}\0${cfg.pass || ''}`, 'utf8').toString('base64'), [235], true);
      else { await c.cmd('AUTH LOGIN', [334]); await c.cmd(b64(cfg.user), [334], true); await c.cmd(b64(cfg.pass || ''), [235], true); }
    }
    await c.cmd(`MAIL FROM:<${cfg.from}>`, [250]);
    for (const r of rcpt) await c.cmd(`RCPT TO:<${r}>`, [250, 251]);
    await c.cmd('DATA', [354]);
    const msg = buildMessage({ from: cfg.from, to: rcpt.join(','), subject, text, attachments }).replace(/\r\n\./g, '\r\n..');
    await c.cmd(msg + '\r\n.', [250]);
    try { await c.cmd('QUIT', [221]); } catch { /* egal */ }
    return { ok: true, to: rcpt };
  } finally { c.sock.destroy(); }
}
