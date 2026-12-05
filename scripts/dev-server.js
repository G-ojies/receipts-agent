// Local dev server: static files from public/ and /api/<name> -> api/<name>.js.
// Run: node --env-file=.env scripts/dev-server.js  (PORT defaults to 3011)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = new URL('../public/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const api = url.pathname.match(/^\/api\/([a-z-]+)$/);
  if (api) {
    try {
      const mod = await import(`../api/${api[1]}.js`);
      return await mod.default(req, res);
    } catch (e) {
      res.statusCode = 500; return res.end(String(e.stack || e));
    }
  }
  let p = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  if (!extname(p)) p += '.html';
  try {
    const body = await readFile(join(root, p));
    res.setHeader('content-type', types[extname(p)] || 'application/octet-stream');
    res.end(body);
  } catch {
    res.statusCode = 404; res.end('not found');
  }
}).listen(process.env.PORT || 3011, () => console.log(`http://localhost:${process.env.PORT || 3011}`));
