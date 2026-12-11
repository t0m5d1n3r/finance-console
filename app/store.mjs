// Verschluesselter Datenspeicher fuer Einstellungen und Vermoegensverlauf.
// Schluessel: zufaelliger 256-Bit-Datenschluessel, der im Tresor (vault.json) liegt
// und nur nach dem Entsperren im Arbeitsspeicher ist.
import crypto from 'node:crypto';
import fs from 'node:fs';

const AAD = Buffer.from('comdirect-store-v1');

export function newDataKey() { return crypto.randomBytes(32).toString('base64'); }

export function readStore(file, keyB64) {
  if (!fs.existsSync(file)) return null;
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), Buffer.from(v.iv, 'base64'));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(v.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(v.ct, 'base64')), d.final()]).toString('utf8'));
  } catch {
    return null; // nicht lesbar (z. B. nach Tresor-Neuanlage) -> neu beginnen
  }
}

export function writeStore(file, keyB64, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', Buffer.from(keyB64, 'base64'), iv);
  c.setAAD(AAD);
  const ct = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  const out = { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') };
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
