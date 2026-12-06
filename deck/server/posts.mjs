// Posts calendar: the scheduled social posts, read-only.
// Sources: post folders (<YYYY-MM-DD> <Title>/ with caption.txt and a cover or image),
// Instagram timers and their journal results (social-publisher-ig-<epoch>-<pid> units), and
// Facebook scheduled and published posts through the Graph API.
// The Facebook Page token is read from the env file here, used for the Graph calls and never
// returned, logged or written; error text is built from our own words, never the response body.
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { HttpError, run } from './records.mjs';

const GRAPH = 'https://graph.facebook.com/v27.0';
const FB_SITE = 'https://www.facebook.com';
const FB_TTL = 5 * 60_000;
const FB_FAIL_TTL = 60_000;
const ZONE = 'America/New_York';
const DAY = /^(\d{4}-\d{2}-\d{2}) (.+)$/;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm)$/i;
const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** YYYY-MM-DD in the posting time zone (the plan is one post a day at 6 PM ET). */
export const etDay = (ms) => dayFmt.format(new Date(ms));
const tz = (ms) => new Date(ms).toISOString();

/** Folders named "<YYYY-MM-DD> <Title>", with their caption and thumbnail file. */
export async function readFolders(dir) {
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.sort()) {
    const m = DAY.exec(name);
    if (!m) continue;
    let files;
    try {
      files = await readdir(join(dir, name));
    } catch {
      continue;
    }
    const caption = files.includes('caption.txt') ? (await readFile(join(dir, name, 'caption.txt'), 'utf8').catch(() => '')).trim() : '';
    const images = files.filter((f) => IMAGE.test(f)).sort();
    const thumb = images.find((f) => /^cover\./i.test(f)) ?? images[0] ?? null;
    out.push({ id: name, date: m[1], title: m[2], kind: files.some((f) => VIDEO.test(f)) ? 'Reel' : 'Image', caption, thumb });
  }
  return out;
}

/** Instagram timers still armed, keyed by the day they fire. */
export function parseTimers(out) {
  const res = [];
  for (const t of JSON.parse(out || '[]')) {
    const m = /^social-publisher-ig-(\d+)-\d+\.timer$/.exec(t.unit ?? '');
    if (m) res.push({ unit: t.unit.replace(/\.timer$/, ''), at: Number(m[1]) * 1000 });
  }
  return res;
}

/** Journal results per Instagram unit: the posted permalink line, or the failure. */
export function parseJournal(out) {
  const runs = new Map();
  for (const line of (out || '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const svc = e._SYSTEMD_USER_UNIT?.endsWith('.service') ? e._SYSTEMD_USER_UNIT : e.USER_UNIT?.endsWith('.service') ? e.USER_UNIT : null;
    const m = svc && /^social-publisher-ig-(\d+)-\d+\.service$/.exec(svc);
    if (!m) continue;
    const r = runs.get(svc) ?? { unit: svc.replace(/\.service$/, ''), at: Number(m[1]) * 1000, url: null, error: null };
    const msg = typeof e.MESSAGE === 'string' ? e.MESSAGE : '';
    const ok = /^ig: (https?:\/\/\S+)/.exec(msg);
    const bad = /^ig: FAILED - (.*)/s.exec(msg);
    if (ok) r.url = ok[1];
    else if (bad) r.error = bad[1].trim().slice(0, 300);
    else if (e.JOB_RESULT && e.JOB_RESULT !== 'done') r.error ??= `the timer's job ended: ${e.JOB_RESULT}`;
    runs.set(svc, r);
  }
  return [...runs.values()];
}

function readEnvFile(text) {
  const cfg = {};
  for (const l of text.split('\n')) {
    const i = l.indexOf('=');
    if (i > 0 && !l.trim().startsWith('#')) cfg[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return cfg;
}

/** Facebook scheduled and published Page posts, as { at, state, url, text } records. */
async function fetchFacebook({ envFile, fetchFn }) {
  let cfg;
  try {
    cfg = readEnvFile(await readFile(envFile, 'utf8'));
  } catch {
    return { error: 'Facebook is not configured on this machine' };
  }
  const token = cfg.META_PAGE_TOKEN;
  const page = cfg.META_PAGE_ID;
  if (!token || !page) return { error: 'Facebook is not configured on this machine' };
  const get = async (edge, fields) => {
    const u = new URL(`${GRAPH}/${page}/${edge}`);
    u.searchParams.set('fields', fields);
    u.searchParams.set('limit', '100');
    // The token travels in a header so it never lands in a URL, a log line or an error.
    const res = await fetchFn(u, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Facebook answered ${res.status}`);
    return (await res.json()).data ?? [];
  };
  try {
    const [sched, pub] = await Promise.all([
      get('scheduled_posts', 'id,message,scheduled_publish_time'),
      get('published_posts', 'id,message,created_time,permalink_url'),
    ]);
    const posts = [
      ...sched.filter((p) => p.scheduled_publish_time).map((p) => ({ at: p.scheduled_publish_time * 1000, state: 'scheduled', url: null, text: p.message ?? '' })),
      ...pub.map((p) => ({ at: Date.parse(p.created_time), state: 'posted', url: p.permalink_url ? new URL(p.permalink_url, FB_SITE).href : `${FB_SITE}/${p.id}`, text: p.message ?? '' })),
    ].filter((p) => Number.isFinite(p.at));
    return { posts };
  } catch (e) {
    return { error: e.name === 'TimeoutError' ? 'Facebook did not answer in time' : e.message.startsWith('Facebook answered') ? e.message : 'Facebook could not be reached' };
  }
}

/** Join folders with Instagram and Facebook records into days. Pure; `now` is epoch ms. */
export function buildCalendar({ folders, timers, runs, fb, now }) {
  const today = etDay(now);
  const byDay = new Map();
  for (const f of folders) {
    const day = byDay.get(f.date) ?? [];
    day.push(f);
    byDay.set(f.date, day);
  }
  const igFor = (date) => {
    const t = timers.filter((x) => etDay(x.at) === date);
    const r = runs.filter((x) => etDay(x.at) === date);
    const posted = r.find((x) => x.url);
    if (posted) return { state: 'posted', url: posted.url, at: tz(posted.at) };
    const failed = r.find((x) => x.error);
    if (failed) return { state: 'failed', error: failed.error, at: tz(failed.at) };
    if (t.length) return { state: 'armed', at: tz(t[0].at) };
    if (r.length) return { state: 'ran', note: 'the timer ran but logged no permalink' };
    return { state: date >= today ? 'missing' : 'none' };
  };
  const fbFor = (date) => {
    if (fb.error) return { state: 'unknown', error: fb.error };
    const p = fb.posts.filter((x) => etDay(x.at) === date);
    const posted = p.find((x) => x.state === 'posted');
    if (posted) return { state: 'posted', url: posted.url, at: tz(posted.at) };
    const sched = p.find((x) => x.state === 'scheduled');
    if (sched) return { state: 'scheduled', at: tz(sched.at) };
    return { state: date >= today ? 'missing' : 'none' };
  };
  // The plan window: from the first folder dated in the last week through the last folder.
  const dates = [...byDay.keys()].sort();
  const recent = dates.filter((d) => d >= etDay(now - 7 * 86_400_000));
  const start = recent[0];
  const end = dates.at(-1);
  const days = [];
  const all = new Set(dates);
  if (start && end) for (let ms = Date.parse(`${start}T12:00:00Z`); etDay(ms) <= end; ms += 86_400_000) all.add(etDay(ms));
  for (const date of [...all].sort()) {
    const posts = (byDay.get(date) ?? []).map((f) => ({ id: f.id, title: f.title, kind: f.kind, caption: f.caption, hasThumb: !!f.thumb }));
    const inPlan = start && end && date >= start && date <= end;
    const flag = posts.length > 1 ? 'two-posts' : !posts.length && inPlan ? 'no-post' : null;
    days.push({ date, posts, flag, fb: posts.length ? fbFor(date) : null, ig: posts.length ? igFor(date) : null });
  }
  return { today, days, facebookError: fb.error ?? null };
}

export function createPosts({
  reelsDir = join(homedir(), 'Videos', 'Reels'),
  envFile = join(homedir(), '.config', 'social-publisher', 'env'),
  exec = run,
  fetchFn = fetch,
  now = Date.now,
} = {}) {
  let fbCache = null;
  let fbAt = 0;
  let fbInflight = null;
  const facebook = () => {
    const age = now() - fbAt;
    if (fbCache && age < (fbCache.error ? FB_FAIL_TTL : FB_TTL)) return fbCache;
    fbInflight ??= fetchFacebook({ envFile, fetchFn }).then((r) => { fbCache = r; fbAt = now(); return r; }).finally(() => { fbInflight = null; });
    return fbInflight;
  };
  const optional = async (cmd, args, parse) => {
    try { return parse(await exec(cmd, args, { timeout: 15_000 })); } catch { return null; }
  };
  return {
    async calendar() {
      const [folders, timers, runs, fb] = await Promise.all([
        readFolders(reelsDir),
        optional('systemctl', ['--user', 'list-timers', '--all', '--no-pager', '--output=json'], parseTimers),
        optional('journalctl', ['--user', '-u', 'social-publisher-ig-*', '-o', 'json', '--no-pager', '--since', '-30d'], parseJournal),
        facebook(),
      ]);
      const cal = buildCalendar({ folders, timers: timers ?? [], runs: runs ?? [], fb, now: now() });
      return { ...cal, instagramError: timers && runs ? null : 'Instagram timers could not be read (systemd is not available)' };
    },
    /** A post's thumbnail, only for a folder that exists in the listing. */
    async thumb(id) {
      const f = (await readFolders(reelsDir)).find((x) => x.id === id);
      if (!f?.thumb) throw new HttpError(404, 'no thumbnail');
      const file = join(reelsDir, f.id, f.thumb);
      await stat(file);
      return { type: TYPES[file.slice(file.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream', body: await readFile(file) };
    },
  };
}
