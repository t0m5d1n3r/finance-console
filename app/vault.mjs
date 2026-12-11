// ============================================================
// Verschluesselter Tresor fuer die comdirect-Zugangsdaten
// AES-256-GCM, Schluessel per scrypt aus der Master-Passphrase.
// Die Passphrase selbst wird nirgends gespeichert.
// ============================================================
import crypto from 'node:crypto';
import fs from 'node:fs';

const AAD = Buffer.from('comdirect-vault-v1');
const DEFAULT_KDF = { N: 2 ** 17, r: 8, p: 1 };      // ~128 MiB RAM, ~0,3-1 s pro Ableitung
const MAXMEM = 512 * 1024 * 1024;

function derive(passphrase, salt, kdf) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(passphrase).normalize('NFKC'), salt, 32,
      { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: MAXMEM },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export function vaultExists(file) {
  return fs.existsSync(file);
}

export async function writeVault(file, passphrase, data) {
  const salt = crypto.randomBytes(16);
  const key = await derive(passphrase, salt, DEFAULT_KDF);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  key.fill(0);
  const out = {
    v: 1,
    kdf: { alg: 'scrypt', ...DEFAULT_KDF, salt: salt.toString('base64') },
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
    updated: new Date().toISOString(),
  };
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export async function readVault(file, passphrase) {
  const v = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (v.v !== 1 || v.cipher !== 'aes-256-gcm' || v.kdf?.alg !== 'scrypt') throw new Error('VAULT_FORMAT');
  const key = await derive(passphrase, Buffer.from(v.kdf.salt, 'base64'), v.kdf);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(v.iv, 'base64'));
    d.setAAD(AAD);
    d.setAuthTag(Buffer.from(v.tag, 'base64'));
    const pt = Buffer.concat([d.update(Buffer.from(v.ct, 'base64')), d.final()]);
    const data = JSON.parse(pt.toString('utf8'));
    pt.fill(0);
    return data;
  } catch {
    throw new Error('BAD_PASSPHRASE');
  } finally {
    key.fill(0);
  }
}
