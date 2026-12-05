import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, contentType, createHandler, parsePort, resolvePath } from '../serve.mjs';

// serve.mjs, the local server for any system. Its path and type logic and its handler are tested
// here without opening a socket: the handler gets a made-up request and a response that records.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inRoot = (...parts) => path.join(ROOT, ...parts);

test('the default port is the one the README and start.command use', () => {
  assert.equal(DEFAULT_PORT, 4173);
});

test('the port: the default without an argument, else a whole number from 1 to 65535, else null', () => {
  assert.equal(parsePort(undefined), 4173);
  assert.equal(parsePort('8080'), 8080);
  for (const bad of ['0', '65536', '80.5', 'abc', '', '-1']) assert.equal(parsePort(bad), null, bad);
});

test('a URL path maps to the file under the folder; / and a folder ending in / mean its index.html', () => {
  assert.equal(resolvePath(ROOT, '/'), inRoot('index.html'));
  assert.equal(resolvePath(ROOT, '/src/main.js'), inRoot('src', 'main.js'));
  assert.equal(resolvePath(ROOT, '/icons/'), inRoot('icons', 'index.html'));
  assert.equal(resolvePath(ROOT, '/src/main.js?v=2#top'), inRoot('src', 'main.js'));
  assert.equal(resolvePath(ROOT, '/My%20File.js'), inRoot('My File.js'));
  // Dots inside the folder that stay inside it are fine.
  assert.equal(resolvePath(ROOT, '/src/../styles.css'), inRoot('styles.css'));
});

test('no path leads outside the folder', () => {
  for (const url of [
    '/../package.json',
    '/../../Windows/win.ini',
    '/src/../../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2E%2E%2Fsecret.txt',
    '/..%5Csecret.txt',
    '/..%2f..%2fsecret.txt',
    '/C:/Windows/win.ini',
    '//server/share/file.txt',
  ]) {
    const resolved = resolvePath(ROOT, url);
    assert.ok(resolved === null || resolved.startsWith(ROOT + path.sep), `${url} -> ${resolved}`);
  }
  assert.equal(resolvePath(ROOT, '/../package.json'), null);
  assert.equal(resolvePath(ROOT, '/%2e%2e/secret.txt'), null);
  // Backslashes (a separator on Windows) and colons (a drive, or a Windows file stream) never
  // belong to the site's paths.
  assert.equal(resolvePath(ROOT, '/..%5Csecret.txt'), null);
  assert.equal(resolvePath(ROOT, '/src%5Cmain.js'), null);
  assert.equal(resolvePath(ROOT, '/C:/Windows/win.ini'), null);
  assert.equal(resolvePath(ROOT, '/index.html:stream'), null);
});

test('bad encodings, NUL bytes, dot files and dot folders are refused', () => {
  assert.equal(resolvePath(ROOT, '/%E0%A4%A'), null);
  assert.equal(resolvePath(ROOT, '/index.html%00.js'), null);
  assert.equal(resolvePath(ROOT, '/.git/config'), null);
  assert.equal(resolvePath(ROOT, '/.env'), null);
  assert.equal(resolvePath(ROOT, '/src/.hidden.js'), null);
  assert.equal(resolvePath(ROOT, 'index.html'), null); // not a path from the root
  assert.equal(resolvePath(ROOT, ''), null);
  assert.equal(resolvePath(ROOT, null), null);
});

test('each file the page loads gets its type; anything else is plain bytes', () => {
  assert.equal(contentType('index.html'), 'text/html; charset=utf-8');
  assert.equal(contentType('src/main.js'), 'text/javascript; charset=utf-8');
  assert.equal(contentType('serve.mjs'), 'text/javascript; charset=utf-8');
  assert.equal(contentType('styles.css'), 'text/css; charset=utf-8');
  assert.equal(contentType('package.json'), 'application/json; charset=utf-8');
  assert.equal(contentType('manifest.webmanifest'), 'application/manifest+json; charset=utf-8');
  assert.equal(contentType('icons/icon-192.png'), 'image/png');
  assert.equal(contentType('icons/icon.svg'), 'image/svg+xml');
  assert.equal(contentType('ICONS/ICON.PNG'), 'image/png');
  assert.equal(contentType('README.md'), 'application/octet-stream');
  assert.equal(contentType('LICENSE'), 'application/octet-stream');
});

// ---- The handler, on a made-up file system.
function fakeFs(files) {
  return {
    async readFile(file) {
      if (Object.hasOwn(files, file)) return Buffer.from(files[file]);
      const error = new Error(`ENOENT: ${file}`);
      error.code = Object.keys(files).some((name) => name.startsWith(file + path.sep)) ? 'EISDIR' : 'ENOENT';
      throw error;
    },
  };
}

function recorder() {
  const response = {
    status: null,
    headers: {},
    body: null,
    writeHead(status, headers = {}) {
      response.status = status;
      response.headers = { ...headers };
      return response;
    },
    end(body = null) {
      response.body = body === null ? null : Buffer.from(body).toString('utf8');
    },
  };
  return response;
}

async function request(handler, method, url) {
  const response = recorder();
  await handler({ method, url }, response);
  return response;
}

const FILES = {
  [inRoot('index.html')]: '<!doctype html><title>Crypto Wall</title>',
  [inRoot('src', 'main.js')]: 'export {};',
  [inRoot('icons', 'icon.svg')]: '<svg/>',
};

test('a file is served with its type and no caching', async () => {
  const handler = createHandler(ROOT, { fs: fakeFs(FILES) });
  const page = await request(handler, 'GET', '/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.body, '<!doctype html><title>Crypto Wall</title>');
  const script = await request(handler, 'GET', '/src/main.js');
  assert.equal(script.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(script.body, 'export {};');
  const icon = await request(handler, 'GET', '/icons/icon.svg');
  assert.equal(icon.headers['content-type'], 'image/svg+xml');
});

test('HEAD sends the headers alone', async () => {
  const handler = createHandler(ROOT, { fs: fakeFs(FILES) });
  const head = await request(handler, 'HEAD', '/src/main.js');
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(head.headers['content-length'], String(Buffer.byteLength('export {};')));
  assert.equal(head.body, null);
});

test('a missing file, a folder, or a path out of the folder is a 404', async () => {
  const handler = createHandler(ROOT, { fs: fakeFs(FILES) });
  for (const url of ['/nope.js', '/src', '/../package.json', '/.git/config']) {
    const response = await request(handler, 'GET', url);
    assert.equal(response.status, 404, url);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['content-type'], 'text/plain; charset=utf-8');
  }
});

test('other methods are refused', async () => {
  const handler = createHandler(ROOT, { fs: fakeFs(FILES) });
  const response = await request(handler, 'POST', '/');
  assert.equal(response.status, 405);
  assert.equal(response.headers.allow, 'GET, HEAD');
});

test('a read that fails for another reason is a 500, never a crash', async () => {
  const handler = createHandler(ROOT, {
    fs: {
      async readFile() {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    },
  });
  const response = await request(handler, 'GET', '/');
  assert.equal(response.status, 500);
});

test('the real folder: index.html is served from disk', async () => {
  const response = await request(createHandler(ROOT), 'GET', '/');
  assert.equal(response.status, 200);
  assert.match(response.body, /<title>Crypto Wall<\/title>/);
});
