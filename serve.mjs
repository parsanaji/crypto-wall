// The local server, for any system: `node serve.mjs [port]` (or `npm start`) serves the folder this
// file is in on http://localhost:4173, bound to 127.0.0.1 so only this computer reaches it. Node's
// built-ins only. It exists because `python -m http.server` on Windows refuses some of the page's
// ~40 module requests, and then the page never starts.
//
// Every response says `cache-control: no-store`, so a reload always runs the newest code. A path
// never leads outside the folder, nor to a dot file or folder (.git and the like); a missing file is
// a 404. resolvePath, contentType, parsePort and createHandler are exported for the tests, which
// never open a socket; the server itself starts only when this file is run.
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PORT = 4173;
const HOST = '127.0.0.1';

const TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
});
const OTHER_TYPE = 'application/octet-stream';

// A file's Content-Type, by its extension.
export function contentType(filePath) {
  return TYPES[path.extname(String(filePath)).toLowerCase()] ?? OTHER_TYPE;
}

// The port from the command line: the default without one, else a whole number from 1 to 65535,
// else null.
export function parsePort(arg) {
  if (arg === undefined) return DEFAULT_PORT;
  if (!/^\d+$/.test(String(arg))) return null;
  const port = Number(arg);
  return port >= 1 && port <= 65535 ? port : null;
}

// The file a URL path asks for, as an absolute path inside `root`, or null. `/` and any path ending
// in `/` mean that folder's index.html; the query and the fragment are dropped. Refused: anything
// that is not a path from the root, a bad %-encoding, a NUL byte, a backslash or a colon (on Windows
// a separator, a drive or a file stream; none is in the site's paths), a path that ends up outside
// the folder once its dots are resolved, and any dot file or dot folder inside it.
export function resolvePath(root, urlPath) {
  if (typeof urlPath !== 'string' || !urlPath.startsWith('/')) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (/[\0\\:]/.test(decoded)) return null;
  const base = path.resolve(root);
  const file = path.join(base, decoded.endsWith('/') ? `${decoded}index.html` : decoded);
  const relative = path.relative(base, file);
  if (relative === '' || path.isAbsolute(relative)) return null;
  // Resolved, the path has no `..` left inside it: one at the start means outside the folder, and a
  // dot at the start of any part is a dot file or folder.
  if (relative.split(path.sep).some((part) => part.startsWith('.'))) return null;
  return file;
}

const MISSING = new Set(['ENOENT', 'EISDIR', 'ENOTDIR', 'ENAMETOOLONG']);

function sendText(response, status, text, headers = {}) {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  response.end(text);
}

// The request handler: GET and HEAD for the files under `root`. The file system is injected for the
// tests (only readFile is used).
export function createHandler(root, { fs = { readFile } } = {}) {
  const base = path.resolve(root);
  return async function handle(request, response) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      sendText(response, 405, 'Method not allowed\n', { allow: 'GET, HEAD' });
      return;
    }
    const file = resolvePath(base, request.url);
    if (file === null) {
      sendText(response, 404, 'Not found\n');
      return;
    }
    let body;
    try {
      body = await fs.readFile(file);
    } catch (error) {
      if (MISSING.has(error?.code)) sendText(response, 404, 'Not found\n');
      else sendText(response, 500, 'Could not read the file\n');
      return;
    }
    response.writeHead(200, {
      'content-type': contentType(file),
      'content-length': String(body.length),
      'cache-control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  };
}

// Run as a program (not imported by the tests): serve this file's folder.
const here = fileURLToPath(import.meta.url);
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === here) {
  const port = parsePort(process.argv[2]);
  if (port === null) {
    console.error('Usage: node serve.mjs [port]   (a port from 1 to 65535; 4173 when left out)');
    process.exit(2);
  }
  const handle = createHandler(path.dirname(here));
  const server = http.createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) sendText(response, 500, 'Server error\n');
      else response.end();
    });
  });
  server.on('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${port} is in use by another program. Stop it, or run: node serve.mjs <another port>`
        : `The server could not start: ${error.message}`,
    );
    process.exit(1);
  });
  server.listen(port, HOST, () => {
    console.log(`Crypto Wall: http://localhost:${port}  (Ctrl+C stops it)`);
  });
}
