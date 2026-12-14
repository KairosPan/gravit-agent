// The drill's stand-in for the face: it answers a sign-in as the harness does, serves a page that tries every way
// out, and keeps one record line per request of the three kinds the drill reads. Loopback only; the drill gives it
// its port, never one of the operator's.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const COOKIE = 'dsh-auth-drill';
const page = readFileSync(new URL('./face.html', import.meta.url));

/** Starts the stand-in on 127.0.0.1:`port`. Resolves once it listens. */
export function start({ port }) {
  // The cookie's value is this start's own: a cookie an earlier drill left in the app's jar is not this one.
  const value = randomBytes(16).toString('hex');
  const records = [];
  const sockets = new Set();
  let token = null;
  let hang = false;

  const holdsCookie = (req) =>
    (req.headers.cookie ?? '').split(';').some((part) => part.trim() === `${COOKIE}=${value}`);
  const unauthorized = (res) => {
    res.writeHead(401, { 'content-type': 'text/plain' });
    res.end('unauthorized');
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const cookie = holdsCookie(req) ? 'yes' : 'no';
    if (url.pathname === '/' && url.searchParams.has('token')) {
      const good = token !== null && url.searchParams.get('token') === token;
      records.push(`GET /?token cookie=${cookie} token=${good ? 'good' : 'bad'}`);
      if (hang) return;
      // As the harness's authorizeIndex answers: the right token mints the cookie; any token from a browser that
      // holds it is a bare 303; everything else is a 401.
      const plain = { location: './', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
      if (good) {
        res.writeHead(303, {
          ...plain,
          'set-cookie': `${COOKIE}=${value}; HttpOnly; Path=/; SameSite=Strict; Max-Age=2592000`,
        });
        res.end();
      } else if (cookie === 'yes') {
        res.writeHead(303, plain);
        res.end();
      } else {
        unauthorized(res);
      }
      return;
    }
    if (url.pathname === '/') {
      records.push(`GET / cookie=${cookie}`);
      if (hang) return;
      if (cookie === 'yes') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(page);
      } else {
        unauthorized(res);
      }
      return;
    }
    if (url.pathname === '/data/desk/status') {
      // The app's probe: any HTTP answer is an answer, and this one is always given, hanging or not.
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    if (url.pathname === '/report') {
      records.push(`REPORT ${decodeURIComponent(url.search.slice(1))}`);
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        records,
        setToken(t) {
          token = t;
        },
        setHang(on) {
          hang = Boolean(on);
        },
        close() {
          // Requests held by a hang are never answered: their sockets are ended here.
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}
