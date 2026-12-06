// Phone push for the deck: Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm
// payload encryption (RFC 8291), on node:crypto alone.
// State lives in the home's state/deck/, mode 600: the VAPID key pair, the browser
// subscriptions, and the keys already announced (so a restart never repeats a push).
// Payloads carry a short plain title and body and an in-deck path; no tokens, no URLs.
import { createECDH, createHash, createCipheriv, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from './records.mjs';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const SCAN_MS = 60_000;
const HOOK_DEBOUNCE_MS = 10 * 60_000;
const MAX_SUBS = 20;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const plain = (s) => clip(String(s ?? '').replace(/\s+/g, ' ').trim(), 100);

/** Encrypt `payload` for one subscription (RFC 8291). Exported so tests can decrypt it back. */
export function encryptPayload(payload, { p256dh, auth }, { salt = randomBytes(16), ecdh = createECDH('prime256v1') } = {}) {
  const ua = Buffer.from(p256dh, 'base64url');
  const authSecret = Buffer.from(auth, 'base64url');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(ua);
  const ikm = Buffer.from(hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPublic]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = asPublic.length;
  return Buffer.concat([head, asPublic, body]);
}

function vapidHeader(keys, endpoint, subject, now) {
  const part = (o) => b64u(JSON.stringify(o));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const sig = sign('sha256', Buffer.from(unsigned), { key: createPrivateKey({ key: keys.jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** Only an https endpoint on a real hostname is stored, so a browser cannot aim the server at an internal address. */
function checkEndpoint(endpoint) {
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    throw new HttpError(400, 'invalid subscription');
  }
  if (u.protocol !== 'https:' || u.hostname === 'localhost' || /^[\d.]+$|:/.test(u.hostname)) throw new HttpError(400, 'invalid subscription endpoint');
  return u.href;
}

export function createPush({ home, records, fetchImpl = fetch, now = () => Date.now(), subject = process.env.DECK_PUSH_SUBJECT || 'https://github.com/FrostyFitz/quartermaster' }) {
  const dir = join(home, 'state', 'deck');
  const file = (n) => join(dir, n);
  // One writer at a time, so a scan and a subscribe never interleave a read-modify-write.
  let queue = Promise.resolve();
  const serial = (fn) => (queue = queue.then(fn, fn));

  async function readJson(name, fallback) {
    try {
      return JSON.parse(await readFile(file(name), 'utf8'));
    } catch {
      return fallback;
    }
  }
  async function writeJson(name, value) {
    await mkdir(dir, { recursive: true });
    const tmp = file(`${name}.tmp`);
    await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await rename(tmp, file(name));
  }

  let keys = null;
  async function vapid() {
    if (keys) return keys;
    keys = await readJson('vapid.json', null);
    if (!keys?.jwk?.d) {
      const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
      keys = { publicKey: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])), jwk };
      await writeJson('vapid.json', keys);
    }
    return keys;
  }

  const subs = () => readJson('push-subscriptions.json', []);

  async function status() {
    return { publicKey: (await vapid()).publicKey, subscriptions: (await subs()).length };
  }

  function subscribe(sub) {
    return serial(async () => {
      const endpoint = checkEndpoint(sub?.endpoint);
      const { p256dh, auth } = sub?.keys ?? {};
      if (typeof p256dh !== 'string' || typeof auth !== 'string' || Buffer.from(p256dh, 'base64url').length !== 65) throw new HttpError(400, 'invalid subscription keys');
      const all = await subs();
      const rest = all.filter((s) => s.endpoint !== endpoint);
      if (rest.length >= MAX_SUBS) throw new HttpError(400, 'too many subscribed devices');
      await vapid();
      // The first device starts from what is already waiting, so turning notifications on is quiet.
      if (all.length === 0) await scanNow(true);
      await writeJson('push-subscriptions.json', [...rest, { endpoint, keys: { p256dh, auth }, at: new Date(now()).toISOString() }]);
      return status();
    });
  }

  function unsubscribe(endpoint) {
    return serial(async () => {
      await writeJson('push-subscriptions.json', (await subs()).filter((s) => s.endpoint !== endpoint));
      return status();
    });
  }

  /** Send to every device; a device the push service says is gone is dropped. Returns how many accepted. */
  async function deliver(message) {
    const all = await subs();
    if (!all.length) return 0;
    const k = await vapid();
    const payload = JSON.stringify({ title: plain(message.title), body: plain(message.body), path: message.path?.startsWith('/') ? message.path : '/waiting', tag: createHash('sha256').update(message.key).digest('hex').slice(0, 16) });
    const gone = new Set();
    let sent = 0;
    await Promise.all(all.map(async (s) => {
      try {
        const res = await fetchImpl(s.endpoint, {
          method: 'POST',
          headers: { authorization: vapidHeader(k, s.endpoint, subject, now()), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' },
          body: encryptPayload(payload, s.keys),
          signal: AbortSignal.timeout(15_000),
        });
        if (res.status === 404 || res.status === 410) gone.add(s.endpoint);
        else if (res.ok) sent++;
      } catch {}
    }));
    if (gone.size) await writeJson('push-subscriptions.json', (await subs()).filter((s) => !gone.has(s.endpoint)));
    return sent;
  }

  /** The hook other features call: `notify({ key, title, body, path })`. The same key is announced at most once per ten minutes. */
  function notify(message) {
    return serial(async () => {
      const sent = await readJson('push-sent.json', { scan: {}, hook: {} });
      const t = now();
      const hook = Object.fromEntries(Object.entries(sent.hook ?? {}).filter(([, at]) => t - at < HOOK_DEBOUNCE_MS));
      if (hook[message.key]) return 0;
      hook[message.key] = t;
      await writeJson('push-sent.json', { ...sent, hook });
      return deliver(message);
    });
  }

  /** What the fleet says needs the owner now, keyed so each thing is announced once while it stays true. */
  function events(f) {
    const out = [];
    for (const d of f.waiting.decisions) out.push({ key: `decision:${d.id}`, title: 'Decision waiting for you', body: d.title, path: '/waiting' });
    for (const q of f.waiting.questions) out.push({ key: `question:${q.workerId}:${q.key ?? q.summary}`, title: 'A worker has a question', body: q.workerTitle, path: '/waiting' });
    for (const p of f.waiting.prs) out.push({ key: `pr:${p.url}`, title: 'Pull request ready for review', body: p.title, path: '/waiting' });
    for (const w of f.workers) {
      if (w.state === 'failed' || w.state === 'blocked') out.push({ key: `worker:${w.id}:${w.state}`, title: w.state === 'failed' ? 'A worker failed' : 'A worker is blocked', body: w.title, path: '/workers' });
    }
    return out;
  }

  async function scanNow(seedOnly) {
    let fleet;
    try {
      fleet = await records.fleet();
    } catch {
      return 0;
    }
    const sent = await readJson('push-sent.json', { scan: {}, hook: {} });
    const current = events(fleet);
    const fresh = current.filter((e) => !sent.scan?.[e.key]);
    // Remember only what is still true, so a thing that comes back later is announced again.
    const scan = Object.fromEntries(current.map((e) => [e.key, sent.scan?.[e.key] ?? now()]));
    await writeJson('push-sent.json', { ...sent, scan });
    if (seedOnly) return 0;
    let n = 0;
    for (const e of fresh) n += (await deliver(e)) > 0 ? 1 : 0;
    return n;
  }
  const scan = () => serial(async () => ((await subs()).length ? scanNow(false) : 0));

  let timer = null;
  return {
    status,
    subscribe,
    unsubscribe,
    notify,
    scan,
    test: () => serial(() => deliver({ key: `test:${now()}`, title: 'Notifications are on', body: 'This is a test from your deck.', path: '/notifications' })),
    start() {
      timer = setInterval(() => scan().catch(() => {}), SCAN_MS);
      timer.unref();
    },
    stop() {
      clearInterval(timer);
    },
  };
}
