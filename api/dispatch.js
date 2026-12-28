const handler = require('../backend/server');

// Rewrites route /api/* or /uploads/* to a single Node function.
// Preserve original URL search parameters; never trust a forwarded auth identity.
module.exports = async function dispatch(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/dispatch') {
    const route = url.searchParams.getAll('__gogig_route');
    if (route.length !== 1 || !/^(api|uploads)\/[A-Za-z0-9._/-]+$/.test(route[0])) {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    url.pathname = '/' + route[0];
  }
  url.searchParams.delete('__gogig_route');
  req.url = url.pathname + url.search;
  const finished = new Promise(resolve => {
    res.once('finish', resolve);
    res.once('close', resolve);
  });
  await handler(req, res);
  if (!res.writableFinished && !res.destroyed) await finished;
};
