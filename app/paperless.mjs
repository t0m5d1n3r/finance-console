// Paperless-ngx REST-API (Token-Authentifizierung), ohne Abhaengigkeiten.
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';

/** cfg: { url, token, ca (PEM, optional), insecure } */
function request(cfg, method, path, { body, headers = {} } = {}) {
  const base = new URL(String(cfg.url || '').replace(/\/+$/, '') + '/');
  if (!/^https?:$/.test(base.protocol)) throw new Error('Paperless-URL muss mit http:// oder https:// beginnen.');
  const u = new URL(path.replace(/^\//, ''), base);
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, {
      method, headers: { Accept: 'application/json; version=5', Authorization: `Token ${cfg.token}`, ...headers, ...(body ? { 'Content-Length': body.length } : {}) },
      timeout: 60000, ...(u.protocol === 'https:' ? { ca: cfg.ca ? [cfg.ca] : undefined, rejectUnauthorized: !cfg.insecure } : {}),
    }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const txt = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(txt); } catch {} resolve({ status: res.statusCode, json, txt }); });
    });
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung bei Paperless')));
    req.on('error', (e) => reject(new Error('Paperless nicht erreichbar: ' + (e.code === 'SELF_SIGNED_CERT_IN_CHAIN' || e.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ? 'Zertifikat nicht vertrauenswürdig (CA hinterlegen)' : e.message))));
    if (body) req.write(body);
    req.end();
  });
}

export async function testPaperless(cfg) {
  const r = await request(cfg, 'GET', '/api/tags/?page_size=1');
  if (r.status === 401 || r.status === 403) throw new Error('Paperless lehnt das Token ab (HTTP ' + r.status + ').');
  if (r.status !== 200) throw new Error('Paperless antwortet mit HTTP ' + r.status);
  return { ok: true, tags: r.json?.count ?? null };
}

/** ID eines Tags/Dokumenttyps/Korrespondenten per Name holen oder anlegen. */
export async function ensureNamed(cfg, kind, name, cache = new Map()) {
  const k = kind + '|' + name.toLowerCase();
  if (cache.has(k)) return cache.get(k);
  const r = await request(cfg, 'GET', `/api/${kind}/?name__iexact=${encodeURIComponent(name)}`);
  if (r.status !== 200) throw new Error(`Paperless ${kind}: HTTP ${r.status}`);
  let id = r.json?.results?.[0]?.id;
  if (!id) {
    const body = Buffer.from(JSON.stringify({ name, matching_algorithm: 0 }), 'utf8');
    const c = await request(cfg, 'POST', `/api/${kind}/`, { body, headers: { 'Content-Type': 'application/json' } });
    if (c.status !== 201 && c.status !== 200) throw new Error(`Paperless ${kind} anlegen: HTTP ${c.status} ${c.txt.slice(0, 150)}`);
    id = c.json?.id;
  }
  cache.set(k, id);
  return id;
}

/** Dokument hochladen; liefert die Task-ID von Paperless. */
export async function uploadDocument(cfg, { buf, filename, mime = 'application/pdf', title, created, tags = [], documentType, correspondent }) {
  const bnd = '----cd' + crypto.randomBytes(12).toString('hex');
  const parts = [];
  const field = (name, value) => parts.push(Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'));
  parts.push(Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="document"; filename="${String(filename).replace(/["\r\n]/g, '')}"\r\nContent-Type: ${mime}\r\n\r\n`, 'utf8'), buf, Buffer.from('\r\n'));
  if (title) field('title', title);
  if (created) field('created', created);
  for (const t of tags) if (t) field('tags', t);
  if (documentType) field('document_type', documentType);
  if (correspondent) field('correspondent', correspondent);
  parts.push(Buffer.from(`--${bnd}--\r\n`));
  const r = await request(cfg, 'POST', '/api/documents/post_document/', { body: Buffer.concat(parts), headers: { 'Content-Type': `multipart/form-data; boundary=${bnd}` } });
  if (r.status !== 200) throw new Error(`Upload abgelehnt (HTTP ${r.status}): ${r.txt.slice(0, 200)}`);
  return typeof r.json === 'string' ? r.json : r.txt.replace(/"/g, '');
}
