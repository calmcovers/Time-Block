import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function resolveRequestFile(urlPath) {
  const cleanPath = urlPath === '/' ? '/index.html' : urlPath;

  // Serve /src/* from repo src/ so browser ES modules and Node tests share the exact same core logic.
  if (cleanPath.startsWith('/src/')) {
    const srcRoot = path.resolve(__dirname, 'src');
    const candidate = path.resolve(__dirname, '.' + cleanPath);
    return candidate.startsWith(srcRoot) ? candidate : null;
  }

  const publicRoot = path.resolve(__dirname, 'public');
  const candidate = path.resolve(publicRoot, '.' + cleanPath);
  return candidate.startsWith(publicRoot) ? candidate : null;
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const resolved = resolveRequestFile(urlPath);

  if (!resolved) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, {
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(content);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Voice Timeblock Planner running at http://${HOST}:${PORT}`);
});
