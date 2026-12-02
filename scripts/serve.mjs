import { createServer } from 'node:http';
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.wasm': 'application/wasm',
  '.gz': 'application/gzip', '.bcmap': 'application/octet-stream' };
export function staticServer({ prefix = '/', folder = 'dist' } = {}) {
  const root = resolve(folder);
  return createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (!path.startsWith(prefix) || !['HEAD', 'GET'].includes(req.method)) throw Error('route');
      const requested = resolve(root, path.slice(prefix.length) || 'index.html');
      if (!requested.startsWith(root + sep)) throw Error('path');
      const info = await stat(requested);
      if (!info.isFile()) throw Error('file');
      res.writeHead(200, {
        'Content-Type': mime[extname(requested)] ?? 'application/octet-stream',
        'Content-Length': info.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
      });
      if (req.method === 'HEAD') res.end();
      else createReadStream(requested).on('error', () => res.destroy()).pipe(res);
    } catch { res.writeHead(404).end('Not found'); }
  });
}
if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = staticServer();
  server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => console.log(`ShiftScan: http://127.0.0.1:${server.address().port}/`));
}
