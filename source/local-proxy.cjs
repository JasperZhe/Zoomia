/* Local stand-in for the Cloudflare Worker, so the same code path can be
   tested before deploying: it serves the static site and forwards
   /cloud-api/* to the backend with the Origin header removed.

   usage: node source/local-proxy.cjs [port]
*/
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2] || 8902);
const UPSTREAM = 'https://zoomia.app.workbuddy.host';
const PREFIX = '/cloud-api';
const STRIP = new Set(['origin', 'host', 'cookie', 'referer']);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname.startsWith(PREFIX)) {
    try {
      // the SDK already puts /.cloud/ in the path, so forward it unchanged
      const rest = url.pathname.slice(PREFIX.length) || '/';
      const target = UPSTREAM + rest + url.search;
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (!STRIP.has(k.toLowerCase())) headers[k] = v;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);

      const up = await fetch(target, { method: req.method, headers, body, redirect: 'manual' });
      const buf = Buffer.from(await up.arrayBuffer());
      const out = {};
      up.headers.forEach((v, k) => { if (!k.toLowerCase().startsWith('access-control-')) out[k] = v; });
      res.writeHead(up.status, out);
      res.end(buf);
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'proxy_failed', detail: String(e.message || e) }));
    }
    return;
  }

  // static files, with directory-style URLs falling back to .html
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (!path.extname(file) && fs.existsSync(file + '.html')) file += '.html';
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('local proxy on http://127.0.0.1:' + PORT);
  console.log('  site   http://127.0.0.1:' + PORT + '/index.html');
  console.log('  admin  http://127.0.0.1:' + PORT + '/admin.html');
});
