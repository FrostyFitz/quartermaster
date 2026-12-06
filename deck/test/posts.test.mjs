import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { startServer } from '../server/app.mjs';
import { buildCalendar, createPosts, etDay, parseJournal, parseTimers, readFolders } from '../server/posts.mjs';

const SECRET = 'EAAB-secret-page-token';
const at = (iso) => Date.parse(iso);
const NOW = at('2026-12-06T15:00:00Z'); // 10 AM ET on Dec 6
const root = mkdtempSync(join(tmpdir(), 'deck-posts-'));
const reels = join(root, 'Reels');
const folder = (name, files) => {
  mkdirSync(join(reels, name), { recursive: true });
  for (const [f, body] of Object.entries(files)) writeFileSync(join(reels, name, f), body);
};
folder('2026-12-05 Binder Worth', { 'caption.txt': 'old\n', 'cover.jpg': 'jpg' });
folder('2026-12-06 Condition', { 'caption.txt': 'Same card.\n', 'post.jpg': 'jpg' });
folder('2026-12-07 Grade', { 'caption.txt': 'Grade it.', 'cover.jpg': 'cover', 'a.png': 'png', 'reel.mp4': 'v' });
folder('2026-12-08 One', { 'caption.txt': 'a', 'cover.jpg': 'x' });
folder('2026-12-08 Two', { 'caption.txt': 'b', 'cover.jpg': 'x' });
folder('2026-12-10 After a gap', { 'caption.txt': 'c' });
folder('Voice Samples', { 'a.wav': 'x' });
const envFile = join(root, 'env');
writeFileSync(envFile, `META_PAGE_TOKEN=${SECRET}\nMETA_PAGE_ID=999\n`);

const timers = JSON.stringify([
  { unit: 'omarchy-backup.timer' },
  { unit: 'social-publisher-ig-1796684400-1.timer' }, // Dec 7, 6 PM ET
  { unit: 'social-publisher-ig-1796770800-2.timer' }, // Dec 8
]);
const journal = [
  { _SYSTEMD_USER_UNIT: 'social-publisher-ig-1796511600-9.service', MESSAGE: 'ig: https://www.instagram.com/reel/AAA/' },
  { _SYSTEMD_USER_UNIT: 'init.scope', USER_UNIT: 'social-publisher-ig-1796598000-8.service', JOB_RESULT: 'failed', MESSAGE: 'Failed' },
  { _SYSTEMD_USER_UNIT: 'social-publisher-ig-1796598000-8.service', MESSAGE: 'ig: FAILED - token expired' },
].map((e) => JSON.stringify(e)).join('\n');

const fbData = {
  scheduled_posts: [{ id: '1_s', message: 'Grade it.', scheduled_publish_time: Math.floor(at('2026-12-07T23:00:00Z') / 1000) }],
  published_posts: [{ id: '1_p', message: 'old', created_time: '2026-12-05T23:00:02+0000', permalink_url: '/reel/42/' }],
};
const fakeFetch = (seen) => async (url, opts) => {
  seen.push({ url: String(url), auth: opts.headers.authorization });
  return { ok: true, status: 200, json: async () => ({ data: fbData[url.pathname.split('/').pop()] }) };
};
const exec = async (cmd) => (cmd === 'systemctl' ? timers : journal);

describe('posts calendar data path', () => {
  test('folders: date-named only, cover preferred, Reel vs Image', async () => {
    const f = await readFolders(reels);
    assert.deepEqual(f.map((x) => x.id), ['2026-12-05 Binder Worth', '2026-12-06 Condition', '2026-12-07 Grade', '2026-12-08 One', '2026-12-08 Two', '2026-12-10 After a gap']);
    assert.equal(f[2].thumb, 'cover.jpg');
    assert.equal(f[2].kind, 'Reel');
    assert.equal(f[1].kind, 'Image');
    assert.equal(f[1].caption, 'Same card.');
    assert.equal(f[5].thumb, null);
  });

  test('timers and journal are parsed by unit name and message', () => {
    assert.deepEqual(parseTimers(timers).map((t) => t.at), [1796684400000, 1796770800000]);
    const runs = parseJournal(journal);
    assert.equal(runs.find((r) => r.at === 1796511600000).url, 'https://www.instagram.com/reel/AAA/');
    assert.equal(runs.find((r) => r.at === 1796598000000).error, 'token expired');
  });

  test('etDay uses the New York calendar day', () => {
    assert.equal(etDay(at('2026-12-07T03:30:00Z')), '2026-12-06');
  });

  test('calendar states, flags and the Facebook token staying server-side', async () => {
    const seen = [];
    const posts = createPosts({ reelsDir: reels, envFile, exec, fetchFn: fakeFetch(seen), now: () => NOW });
    const cal = await posts.calendar();
    const day = (d) => cal.days.find((x) => x.date === d);
    assert.deepEqual(day('2026-12-05').fb, { state: 'posted', url: 'https://www.facebook.com/reel/42/', at: '2026-12-05T23:00:02.000Z' });
    assert.equal(day('2026-12-05').ig.state, 'posted');
    assert.equal(day('2026-12-06').ig.state, 'failed');
    assert.equal(day('2026-12-06').ig.error, 'token expired');
    assert.equal(day('2026-12-06').fb.state, 'missing');
    assert.equal(day('2026-12-07').ig.state, 'armed');
    assert.equal(day('2026-12-07').fb.state, 'scheduled');
    assert.equal(day('2026-12-08').flag, 'two-posts');
    assert.equal(day('2026-12-09').flag, 'no-post');
    assert.equal(day('2026-12-10').ig.state, 'missing');
    assert.equal(day('2026-12-11'), undefined);
    assert.equal(day('2026-12-07').posts[0].caption, 'Grade it.');
    assert.ok(!JSON.stringify(cal).includes(SECRET));
    assert.ok(seen.every((s) => s.auth === `Bearer ${SECRET}` && !s.url.includes(SECRET)));

    await posts.calendar();
    assert.equal(seen.length, 2, 'Graph answers are cached across loads (two edges, one read)');
  });

  test('a Facebook failure leaves the Instagram side intact and carries no secret', async () => {
    const posts = createPosts({ reelsDir: reels, envFile, exec, fetchFn: async () => ({ ok: false, status: 190, json: async () => ({ error: { message: SECRET } }) }), now: () => NOW });
    const cal = await posts.calendar();
    assert.equal(cal.facebookError, 'Facebook answered 190');
    assert.equal(cal.days.find((d) => d.date === '2026-12-07').fb.state, 'unknown');
    assert.equal(cal.days.find((d) => d.date === '2026-12-07').ig.state, 'armed');
    assert.ok(!JSON.stringify(cal).includes(SECRET));
    const none = createPosts({ reelsDir: reels, envFile: join(root, 'absent'), exec, now: () => NOW });
    assert.equal((await none.calendar()).facebookError, 'Facebook is not configured on this machine');
  });

  test('unreadable systemd is reported, not guessed', async () => {
    const posts = createPosts({ reelsDir: reels, envFile, exec: async () => { throw new Error('no bus'); }, fetchFn: fakeFetch([]), now: () => NOW });
    const cal = await posts.calendar();
    assert.match(cal.instagramError, /systemd/);
  });

  test('buildCalendar with nothing is empty', () => {
    assert.deepEqual(buildCalendar({ folders: [], timers: [], runs: [], fb: { posts: [] }, now: NOW }).days, []);
  });

  test('API serves the calendar and thumbnails only for listed folders', async () => {
    const posts = createPosts({ reelsDir: reels, envFile, exec, fetchFn: fakeFetch([]), now: () => NOW });
    const deck = await startServer({ records: {}, posts, distDir: root, host: '127.0.0.1', port: 0 });
    try {
      const base = `http://127.0.0.1:${deck.port}/api/posts`;
      assert.equal((await (await fetch(base)).json()).today, '2026-12-06');
      const img = await fetch(`${base}/thumb/${encodeURIComponent('2026-12-07 Grade')}`);
      assert.equal(img.headers.get('content-type'), 'image/jpeg');
      assert.equal(await img.text(), 'cover');
      assert.equal((await fetch(`${base}/thumb/${encodeURIComponent('../../etc/passwd')}`)).status, 404);
      assert.equal((await fetch(`${base}/thumb/${encodeURIComponent('2026-12-10 After a gap')}`)).status, 404);
    } finally {
      await deck.close();
    }
  });
});
