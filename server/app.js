import http from 'node:http';
import https from 'node:https';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzip, gzipSync, constants } from 'node:zlib';
import { promisify } from 'node:util';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './context.js';
import { createApi } from './api.js';

const gzipP = promisify(gzip);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const MAX_BODY = 4 * 1024 * 1024;

const SECURITY = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'cross-origin-opener-policy': 'same-origin',
};

/** Read the whole app into memory once: small, fast, and only listed files can ever be served. */
function loadStatic() {
  const files = new Map();
  const add = (url, body, type) => {
    const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`;
    const squash = !['.woff2', '.png'].includes(type);
    files.set(url, { body, type: TYPE[type], etag, gz: squash && gzipSync(body, { level: 9 }),
      br: squash && brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }) });
  };
  for (const [dir, base] of [['web', '/'], ['shared', '/shared/']]) {
    for (const f of readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })) {
      const type = extname(f.name);
      if (!f.isFile() || !TYPE[type]) continue;
      const full = join(f.parentPath, f.name);
      add(base + relative(join(ROOT, dir), full).split(sep).join('/'), readFileSync(full), type);
    }
  }
  // The service worker stores exactly this set of files, so the app opens with no connection.
  const list = [...files.keys()].filter((u) => u !== '/sw.js').sort();
  const version = createHash('sha256').update(list.map((u) => u + files.get(u).etag).join()).digest('hex').slice(0, 12);
  const sw = files.get('/sw.js').body.toString().replace('__VERSION__', version).replace("['__FILES__']", JSON.stringify(list));
  add('/sw.js', Buffer.from(sw), '.js');
  files.set('/', files.get('/index.html'));
  return files;
}

export function createApp(ctx, { tls = null, trustProxy = false } = {}) {
  const secure = !!tls || trustProxy;
  const api = createApi(ctx, { secureCookie: secure });
  const files = loadStatic();

  async function readBody(req) {
    const parts = []; let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, 'too_big');
      parts.push(c);
    }
    let v;
    try { v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { throw new HttpError(400, 'bad_request'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'bad_request');
    return v;
  }
  async function sendJson(req, res, status, value) {
    const isText = typeof value === 'string';
    let body = Buffer.from(isText ? value : JSON.stringify(value));
    if (!isText) res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    if (body.length > 800 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      body = await gzipP(body);
      res.setHeader('content-encoding', 'gzip');
    }
    res.writeHead(status, { 'content-length': body.length }).end(body);
  }

  async function onRequest(req, res) {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
    try {
      let url;
      try { url = new URL(req.url, 'http://x'); } catch { throw new HttpError(400, 'bad_request'); }
      const ip = (trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
      if (url.pathname.startsWith('/api/')) {
        const out = await api.handle({ req, res, url, ip, readBody: () => readBody(req) });
        if (!res.headersSent) await sendJson(req, res, 200, out ?? {});
        return;
      }
      const f = files.get(url.pathname);
      if (!f || !['GET', 'HEAD'].includes(req.method)) throw new HttpError(404, 'not_found');
      res.setHeader('etag', f.etag);
      res.setHeader('cache-control', 'no-cache');
      res.setHeader('vary', 'accept-encoding');
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304).end(); return; }
      const ae = req.headers['accept-encoding'] ?? '';
      const [enc, body] = f.br && /\bbr\b/.test(ae) ? ['br', f.br] : f.gz && /\bgzip\b/.test(ae) ? ['gzip', f.gz] : [null, f.body];
      if (enc) res.setHeader('content-encoding', enc);
      res.writeHead(200, { 'content-type': f.type, 'content-length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      if (!(e instanceof HttpError)) ctx.log(`Error on ${req.method} ${req.url?.split('?')[0]}: ${e.stack}`);
      if (res.headersSent) { res.destroy(); return; }
      const known = e instanceof HttpError;
      if (!req.complete) res.setHeader('connection', 'close');
      await sendJson(req, res, known ? e.status : 500, { error: known ? e.code : 'server_error', ...e.extra });
    }
  }
  const server = tls ? https.createServer({ ...tls, minVersion: 'TLSv1.2' }, onRequest) : http.createServer(onRequest);
  server.requestTimeout = 30 * 6e4; // slow links need patience
  server.headersTimeout = 6e4;
  return { server, setupCode: api.setupCode };
}
