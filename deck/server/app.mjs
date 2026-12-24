// The deck's HTTP surface: a small JSON API over the home's records plus the built UI.
// Local by default: loopback bind, Host allow-list. A non-loopback bind is opt-in and
// refused at startup unless a token is configured; every request must then carry it.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream';
import { extname, join, normalize, sep } from 'node:path';
import { HttpError } from './records.mjs';

// pipeline() throws on a response the client has already closed; the stream still has to be closed.
const send = (res, stream) => (res.destroyed ? stream.destroy() : pipeline(stream, res, () => {}));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const WILDCARD = new Set(['0.0.0.0', '::', '[::]', '0:0:0:0:0:0:0:0']);
const COOKIE = 'qm_deck_token';
const MAX_BODY = 1536 * 1024; // a spec file may be up to 200 KB, a drawing up to 1 MB (JSON-escaped in the body)

export const isLoopback = (host) => LOOPBACK.has(host) || /^127\./.test(host);

/** Validate the bind. Throws a message the CLI prints verbatim. */
const isTailscale = (h) => {
  const m = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (m) return Number(m[1]) >= 64 && Number(m[1]) <= 127;
  return /^fd7a:115c:a1e0:/i.test(h.replace(/^\[|\]$/g, ''));
};

/** A name the deck is also reached by through `tailscale serve` (HTTPS on 443, proxied to the loopback bind). */
const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

export function resolveBind({ host = '127.0.0.1', port = 4390, token = '', noToken = false, publicHost = '' } = {}) {
  publicHost = String(publicHost).trim().toLowerCase();
  if (publicHost && !HOSTNAME.test(publicHost)) throw new Error(`invalid --public-host: ${publicHost} (give the machine's DNS name, for example box.tailnet.ts.net)`);
  if (publicHost && !token && !(noToken && publicHost.endsWith('.ts.net'))) {
    throw new Error(`refusing --public-host ${publicHost}: it needs a token (set DECK_TOKEN), or pass --no-token for a .ts.net name to let anyone on the tailnet use the deck`);
  }
  host = String(host).trim();
  if (WILDCARD.has(host)) {
    throw new Error(`refusing to bind ${host}: name one specific interface address instead of a wildcard`);
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`invalid port: ${port}`);
  if (!isLoopback(host) && !token && !(noToken && isTailscale(host))) {
    throw new Error(`refusing to bind ${host}: a non-loopback bind needs a token (set DECK_TOKEN), or pass --no-token on a Tailscale address to let anyone on the tailnet use the deck`);
  }
  return { host, port, token, publicHost };
}

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookieValue(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

const MAX_AGE = 31536000; // about a year, so iOS home-screen apps keep the sign-in

function authCookie(req, token) {
  const https = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`;
}

// Only a same-site path may be redirected to after sign-in.
function safeNext(next) {
  if (!/^\/(?![/\\])/.test(next) || /[\u0000-\u001f\u007f]/.test(next)) return '/';
  // Browsers strip tabs and newlines, so also check where the URL really resolves.
  return new URL(next, 'http://deck.invalid').origin === 'http://deck.invalid' ? next : '/';
}

const esc = (t) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function loginPage(next, error = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in - Quartermaster Deck</title>
<style>body{font:16px system-ui,sans-serif;max-width:24rem;margin:3rem auto;padding:0 1rem}label{display:block;margin:1rem 0 .25rem}input,button{font:inherit;width:100%;box-sizing:border-box;padding:.6rem}.err{color:#b00020}.hint{color:#555;font-size:.9rem}</style></head><body>
<h1>Sign in to the deck</h1>
<form method="post" action="/login">
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}<input type="hidden" name="next" value="${esc(next)}">
<label for="token">Deck token</label>
<input id="token" name="token" type="password" autocomplete="current-password" required autofocus>
<p class="hint">Signing in keeps this device signed in for a year. The token is never put in the address.</p>
<button type="submit">Sign in</button>
</form></body></html>
`;
}

async function readForm(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data);
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'body must be JSON');
  }
}

/**
 * Build the request handler. `getAllowedHosts` returns the Host header values that
 * are accepted (it depends on the port the server ended up on).
 */
export function createHandler({ records, radar, quota, extensions = [], builds, push, distDir, token = '', getAllowedHosts }) {
  async function serveStatic(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'malformed path');
    }
    const rel = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
    let file = join(distDir, rel);
    if (file !== distDir && !file.startsWith(distDir + sep)) throw new HttpError(404, 'not found');
    let body;
    try {
      body = await readFile(file);
    } catch {
      // Unknown paths that look like files are 404s; everything else is the SPA entry.
      if (extname(rel)) throw new HttpError(404, 'not found');
      file = join(distDir, 'index.html');
      try {
        body = await readFile(file);
      } catch {
        throw new HttpError(503, 'the deck UI is not built yet (run bin/fm-deck.sh start)');
      }
    }
    const hashed = /[\\/]assets[\\/]/.test(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  return async function handler(req, res) {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://deck.invalid');
      const host = (req.headers.host ?? '').toLowerCase();
      // Host allow-list: blocks DNS rebinding against a loopback-only server.
      if (!getAllowedHosts().has(host)) throw new HttpError(403, 'unexpected Host header');

      if (token) {
        const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
        const supplied = url.searchParams.get('token') ?? '';
        const cookie = cookieValue(req, COOKIE);
        if (supplied && safeEqual(supplied, token)) {
          // First visit with ?token=: remember it in a cookie and drop it from the address bar.
          res.writeHead(303, {
            location: url.pathname,
            'set-cookie': authCookie(req, token),
          });
          return res.end();
        }
        if (url.pathname === '/login' && req.method === 'POST') {
          let originHost = '';
          try {
            originHost = new URL(req.headers.origin).host.toLowerCase();
          } catch {}
          if (!originHost || originHost !== host) throw new HttpError(403, 'cross-origin request refused');
          const form = await readForm(req);
          const next = safeNext(form.get('next') ?? '');
          const given = form.get('token') ?? '';
          if (given && safeEqual(given, token)) {
            res.writeHead(303, { location: next, 'set-cookie': authCookie(req, token) });
            return res.end();
          }
          res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(loginPage(next, 'That token is not correct. Copy it again from the deck owner and re-enter it.'));
        }
        if (!((cookie && safeEqual(cookie, token)) || (bearer && safeEqual(bearer, token)))) {
          if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
            res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            return res.end(req.method === 'HEAD' ? undefined : loginPage(safeNext(url.pathname + url.search)));
          }
          res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' });
          return res.end('This deck needs its token: open the address with ?token=<token>.\n');
        }
      }

      if (req.method === 'POST' || req.method === 'PUT') {
        // A state-changing request must come from this deck's own page.
        const origin = req.headers.origin;
        let originHost = '';
        try {
          originHost = new URL(origin).host.toLowerCase();
        } catch {}
        if (!originHost || originHost !== host) throw new HttpError(403, 'cross-origin request refused');
      }

      if (url.pathname === '/api/fleet' && req.method === 'GET') return json(res, 200, await records.fleet());
      if (url.pathname === '/api/quota' && req.method === 'GET') return json(res, 200, quota ? await quota.get() : { available: false });
      if (url.pathname === '/api/builds' && req.method === 'GET' && builds) return json(res, 200, await builds.get({ refresh: url.searchParams.get('refresh') === '1' }));
      if (url.pathname.startsWith('/api/push') && push) {
        if (url.pathname === '/api/push' && req.method === 'GET') return json(res, 200, await push.status());
        if (url.pathname === '/api/push/subscribe' && req.method === 'POST') return json(res, 200, await push.subscribe(await readBody(req)));
        if (url.pathname === '/api/push/unsubscribe' && req.method === 'POST') return json(res, 200, await push.unsubscribe((await readBody(req)).endpoint));
        if (url.pathname === '/api/push/test' && req.method === 'POST') return json(res, 200, { sent: await push.test() });
        throw new HttpError(404, 'not found');
      }
      if (url.pathname === '/api/inbox' && req.method === 'GET') return json(res, 200, await records.receipts());
      if (url.pathname === '/api/messages' && req.method === 'POST') {
        const body = await readBody(req);
        return json(res, 201, await records.sendNote(body.text, body.requestId));
      }
      if (url.pathname === '/api/waiting/decision' && req.method === 'POST') {
        const b = await readBody(req);
        return json(res, 200, await records.answerDecision(b.task, b.text, b.drop === true, b.option));
      }
      if (url.pathname.startsWith('/api/radar') && radar) {
        const q = url.searchParams;
        if (url.pathname === '/api/radar' && req.method === 'GET') return json(res, 200, await radar.list({ refresh: q.get('refresh') === '1' }));
        if (url.pathname === '/api/radar/item' && req.method === 'GET') return json(res, 200, await radar.detail(q.get('repo') ?? '', q.get('kind') ?? '', Number(q.get('number'))));
        if (url.pathname === '/api/radar/summary' && req.method === 'POST') {
          const b = await readBody(req);
          return json(res, 202, await radar.requestSummary(b.repo, b.kind, b.number));
        }
        if (url.pathname === '/api/radar/issue' && req.method === 'POST') return json(res, 201, await radar.createIssue(await readBody(req)));
        if (url.pathname === '/api/radar/action' && req.method === 'POST') return json(res, 200, await radar.act(await readBody(req)));
      }
      const review = /^\/api\/reviews(?:\/([^/]+)(?:\/(ask|answer|question|finish)|\/screens\/([^/]+))?)?$/.exec(url.pathname);
      if (review) {
        const [, id, action, screenNo] = review;
        if (!id && req.method === 'GET') return json(res, 200, await records.reviews.list());
        if (id && !action && !screenNo && req.method === 'GET') return json(res, 200, await records.reviews.get(id));
        if (screenNo && req.method === 'GET') {
          const img = await records.reviews.screen(id, screenNo);
          res.writeHead(200, { 'content-type': img.type, 'cache-control': 'no-cache' });
          return res.end(img.body);
        }
        if (action === 'ask' && req.method === 'POST') return json(res, 201, await records.reviews.ask(id, await readBody(req)));
        if (action === 'answer' && req.method === 'POST') return json(res, 200, await records.reviews.answer(id, await readBody(req)));
        if (action === 'question' && req.method === 'POST') return json(res, 200, await records.reviews.answerQuestion(id, await readBody(req)));
        if (action === 'finish' && req.method === 'POST') return json(res, 200, await records.reviews.finishQuestions(id));
        throw new HttpError(405, 'method not allowed');
      }
      const team = /^\/api\/team(?:\/([^/]+)\/([^/]+)\/(\d+)(?:\/(review|comments))?)?$/.exec(url.pathname);
      if (team) {
        const [, owner, name, number, action] = team;
        if (!owner && req.method === 'GET') return json(res, 200, await records.team.list());
        const repo = `${owner}/${name}`;
        if (owner && !action && req.method === 'GET') return json(res, 200, await records.team.get(repo, Number(number)));
        if (action === 'review' && req.method === 'POST') return json(res, 200, await records.team.submitReview(repo, Number(number), await readBody(req)));
        if (action === 'comments' && req.method === 'POST') return json(res, 201, await records.team.postComment(repo, Number(number), await readBody(req)));
        throw new HttpError(405, 'method not allowed');
      }
      const spec = /^\/api\/specs(?:\/([^/]+)(?:\/(approve|approve-tests|changes|critique|test-review|conformance|layout|diagrams|review\/comments|review\/publish)|\/files\/([^/]+)|\/diagrams\/([^/]+)\/remove)?)?$/.exec(url.pathname);
      if (spec) {
        const [, id, action, file, diagram] = spec;
        if (!id && req.method === 'GET') return json(res, 200, await records.specs.list());
        if (!id && req.method === 'POST') return json(res, 201, await records.specs.create(await readBody(req)));
        if (id && !action && !file && !diagram && req.method === 'GET') return json(res, 200, await records.specs.get(id));
        if (file && req.method === 'PUT') {
          const b = await readBody(req);
          return json(res, 200, await records.specs.save(id, file, b.content, b.baseHash));
        }
        if (action === 'diagrams' && req.method === 'POST') return json(res, 201, await records.specs.addDiagram(id, await readBody(req)));
        if (action === 'layout' && req.method === 'PUT') return json(res, 200, await records.specs.saveLayout(id, await readBody(req)));
        if (diagram && req.method === 'POST') return json(res, 200, await records.specs.removeDiagram(id, diagram, await readBody(req)));
        if (action === 'approve' && req.method === 'POST') return json(res, 200, await records.specs.approve(id, await readBody(req)));
        if (action === 'approve-tests' && req.method === 'POST') return json(res, 200, await records.specs.approveTests(id, await readBody(req)));
        if (action === 'review/comments' && req.method === 'POST') return json(res, 201, await records.specs.postComment(id, await readBody(req)));
        if (action === 'review/publish' && req.method === 'POST') return json(res, 200, await records.specs.publishReview(id));
        if (action === 'changes' && req.method === 'POST') return json(res, 201, await records.specs.requestChanges(id, await readBody(req)));
        if ((action === 'test-review' || action === 'conformance') && req.method === 'POST') return json(res, 200, await records.specs.setReview(id, action, await readBody(req)));
        if (action === 'critique' && req.method === 'POST') return json(res, 201, await records.specs.requestCritique(id, await readBody(req)));
        throw new HttpError(405, 'method not allowed');
      }
      const deliv = /^\/api\/deliverables(?:\/([^/]+)\/file)?$/.exec(url.pathname);
      if (deliv && req.method === 'GET') {
        if (!deliv[1]) return json(res, 200, await records.deliverables.list());
        const f = await records.deliverables.file(deliv[1], { inline: url.searchParams.get('inline') === '1' });
        const headers = { 'content-type': f.type, 'content-length': f.size, 'content-disposition': f.disposition, 'cache-control': 'no-cache' };
        // Only a PDF preview is framed by the deck's own page; everything else keeps the global frame ban.
        if (f.pdf) {
          res.setHeader('x-frame-options', 'SAMEORIGIN');
          res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'self'");
        }
        res.writeHead(200, headers);
        return send(res, f.stream());
      }
      const proof = /^\/api\/proof\/([^/]+)(?:\/([^/]+))?$/.exec(url.pathname);
      if (proof) {
        if (req.method !== 'GET') throw new HttpError(405, 'method not allowed');
        let task, name;
        try {
          task = decodeURIComponent(proof[1]);
          name = proof[2] === undefined ? undefined : decodeURIComponent(proof[2]);
        } catch {
          throw new HttpError(404, 'no such proof file');
        }
        if (name === undefined) return json(res, 200, await records.proof.list(task));
        const f = await records.proof.file(task, name, { range: req.headers.range ?? '', download: url.searchParams.get('download') === '1' });
        res.writeHead(f.status, f.headers);
        if (!f.stream) return res.end();
        return send(res, f.stream());
      }
      if (url.pathname.startsWith('/api/')) {
        for (const handle of extensions) if (await handle(req, res, url)) return;
        throw new HttpError(404, 'not found');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
      return await serveStatic(req, res, url.pathname);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      const status = e instanceof HttpError ? e.status : 502;
      json(res, status, { error: e instanceof HttpError ? e.message : `record read failed: ${e.message}` });
    }
  };
}

/** Start listening; resolves to { server, url, close }. Port 0 picks a free port. */
export async function startServer({ records, radar, quota, extensions, builds, push, distDir, host, port, token, noToken, publicHost }) {
  const bind = resolveBind({ host, port, token, noToken, publicHost });
  let boundPort = bind.port;
  const shown = bind.host.includes(':') ? `[${bind.host}]` : bind.host;
  const getAllowedHosts = () => {
    const hosts = new Set([`${shown}:${boundPort}`]);
    if (isLoopback(bind.host)) for (const h of ['127.0.0.1', 'localhost', '[::1]']) hosts.add(`${h}:${boundPort}`);
    if (bind.publicHost) hosts.add(bind.publicHost);
    return hosts;
  };
  const server = createServer(createHandler({ records, radar, quota, extensions, builds, push, distDir, token: bind.token, getAllowedHosts }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(bind.port, bind.host, resolve);
  });
  boundPort = server.address().port;
  return {
    server,
    port: boundPort,
    url: `http://${shown}:${boundPort}/`,
    close: () => new Promise((resolve) => { push?.stop?.(); server.close(resolve); server.closeAllConnections?.(); }),
  };
}
