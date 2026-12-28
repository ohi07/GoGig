const zlib = require('node:zlib');

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;

// Existing callers receive identical arrays. Clients opt in with limit/cursor.
function page(items, params, field = '') {
  const key = (name) => field ? field + '_' + name : name;
  if (!params.has(key('limit')) && !params.has(key('cursor'))) return { items };
  const raw = params.get(key('limit')) ?? String(DEFAULT_PAGE_SIZE);
  if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new Error('Invalid page limit');
  const limit = Math.min(MAX_PAGE_SIZE, Number(raw));
  const identity = (item) => String(item.id ?? item.otherId);
  let start = 0;
  const cursor = params.get(key('cursor'));
  if (cursor) {
    const seen = items.findIndex(item => identity(item) === cursor);
    if (seen < 0) throw new Error('Cursor expired; refresh the list');
    start = seen + 1;
  }
  const result = items.slice(start, start + limit);
  return { items: result, next: start + limit < items.length ? identity(result.at(-1)) : null };
}

function paginate(req, res, data) {
  if (req.method !== 'GET') return data;
  const params = new URL(req.url, 'http://localhost').searchParams;
  if (Array.isArray(data)) {
    const result = page(data, params);
    if (result.next) res.setHeader('X-Next-Cursor', result.next);
    return result.items;
  }
  if (!data || typeof data !== 'object') return data;
  // Nested lists retain their original object shape and use independent cursors.
  const result = { ...data };
  for (const field of ['jobs', 'proposals', 'comments']) {
    if (!Array.isArray(data[field])) continue;
    const part = page(data[field], params, field);
    result[field] = part.items;
    if (part.next) res.setHeader('X-Next-Cursor-' + field, part.next);
  }
  return result;
}

function encoding(header = '') {
  const accepted = new Map();
  for (const entry of header.toLowerCase().split(',')) {
    const [name, ...options] = entry.trim().split(';');
    const q = options.find(option => /^\s*q\s*=/.test(option));
    const quality = q ? Number(q.split('=')[1]) : 1;
    accepted.set(name, Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0);
  }
  const quality = name => accepted.get(name) ?? accepted.get('*') ?? 0;
  const br = quality('br'), gzip = quality('gzip');
  return br > 0 && br >= gzip ? 'br' : gzip > 0 ? 'gzip' : null;
}

function sendBuffer(res, status, headers, body) {
  const req = res.req;
  const type = headers['Content-Type'] || '';
  const compressible = /^(text\/|application\/(json|javascript))/.test(type);
  // Never compress credential issuance or payment responses.
  const sensitive = /^\/api\/(auth|payments|orders)(\/|\?|$)/.test(req.url);
  if (compressible && !sensitive) headers.Vary = 'Accept-Encoding';
  const selected = compressible && !sensitive && body.length >= 1024 && encoding(req.headers['accept-encoding']);
  const finish = (bytes, contentEncoding) => {
    if (res.destroyed) return;
    if (contentEncoding) headers['Content-Encoding'] = contentEncoding;
    headers['Content-Length'] = bytes.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : bytes);
  };
  if (!selected) return finish(body);
  const done = (error, compressed) => error ? finish(body) : finish(compressed, selected);
  if (selected === 'br') zlib.brotliCompress(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }, done);
  else zlib.gzip(body, { level: 4 }, done);
}

module.exports = { page, paginate, encoding, sendBuffer, MAX_PAGE_SIZE };
