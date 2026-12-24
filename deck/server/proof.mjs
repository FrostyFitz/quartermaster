// Proof on a PR card: the files a worker left for its task in <data>/<task>/proof/ (flat, read-only).
//
// A file is reached only by one path segment inside that folder. It is opened once with no-follow and must be
// a regular file whose real path is still inside the folder, so a link, a folder, a hidden name or a swapped
// file is never served. Text is always served as text/plain and never rendered by the browser.
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { HttpError } from './records.mjs';

const TASK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const KINDS = {
  '.png': ['image', 'image/png'], '.jpg': ['image', 'image/jpeg'], '.jpeg': ['image', 'image/jpeg'],
  '.webp': ['image', 'image/webp'], '.gif': ['image', 'image/gif'],
  '.mp4': ['video', 'video/mp4'], '.webm': ['video', 'video/webm'],
  '.txt': ['text', 'text/plain; charset=utf-8'], '.log': ['text', 'text/plain; charset=utf-8'],
  '.md': ['text', 'text/plain; charset=utf-8'], '.json': ['text', 'text/plain; charset=utf-8'],
};
const MAX_FILES = 50;
const EXCERPT_LINES = 20;
const EXCERPT_CHARS = 2000;
const EXCERPT_READ = 8192;

export function createProof({ home, env = {} }) {
  const dataDir = env.FM_DATA_OVERRIDE ?? process.env.FM_DATA_OVERRIDE ?? join(home, 'data');
  const dirOf = (task) => {
    if (typeof task !== 'string' || !TASK.test(task)) throw new HttpError(404, 'no such task');
    return join(dataDir, task, 'proof');
  };
  const kindOf = (name) => KINDS[extname(name).toLowerCase()] ?? ['other', 'application/octet-stream'];

  // A missing folder, or one that is itself a link, holds no proof.
  const isFolder = async (dir) => (await lstat(dir).catch(() => null))?.isDirectory() === true;

  async function excerpt(path, size) {
    let fh;
    try {
      fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const { buffer, bytesRead } = await fh.read(Buffer.alloc(EXCERPT_READ), 0, EXCERPT_READ, 0);
      if (buffer.subarray(0, bytesRead).includes(0)) return {};
      const text = buffer.toString('utf8', 0, bytesRead);
      const lines = text.split('\n');
      let out = lines.slice(0, EXCERPT_LINES).join('\n');
      let truncated = size > bytesRead || lines.length > EXCERPT_LINES;
      if (out.length > EXCERPT_CHARS) { out = out.slice(0, EXCERPT_CHARS); truncated = true; }
      return { excerpt: out, truncated };
    } catch {
      return {};
    } finally {
      await fh?.close();
    }
  }

  async function list(task) {
    const dir = dirOf(task);
    if (!(await isFolder(dir))) return { files: [], total: 0 };
    const names = await readdir(dir);
    const files = [];
    let total = 0;
    for (const name of names.filter((n) => !n.startsWith('.')).sort()) {
      const s = await lstat(join(dir, name)).catch(() => null);
      if (!s?.isFile()) continue;
      total += 1;
      if (files.length >= MAX_FILES) continue;
      const [kind] = kindOf(name);
      files.push({ name, kind, size: s.size, ...(kind === 'text' ? await excerpt(join(dir, name), s.size) : {}) });
    }
    return { files, total };
  }

  /** Open one proof file to stream. `range` is the request's Range header, `download` forces an attachment. */
  async function file(task, rawName, { range = '', download = false } = {}) {
    const dir = dirOf(task);
    const name = rawName;
    const missing = new HttpError(404, 'no such proof file');
    if (typeof name !== 'string' || !name || name.startsWith('.') || /[/\\\0]/.test(name)) throw missing;
    const path = join(dir, name);
    let fh;
    try {
      fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const [s, real, realDir, folder] = await Promise.all([fh.stat(), realpath(path), realpath(dir), isFolder(dir)]);
      if (!folder || !s.isFile() || real !== join(realDir, name)) throw missing;
      var size = s.size;
    } catch {
      await fh?.close();
      throw missing;
    }
    const [kind, type] = kindOf(name);
    const inline = !download && kind !== 'other';
    const headers = {
      'content-type': inline ? type : 'application/octet-stream',
      'content-disposition': inline ? 'inline' : `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"`,
      'accept-ranges': 'bytes',
      'cache-control': 'no-cache',
    };
    let start = 0;
    let end = size - 1;
    let status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (range && !m) { /* a Range we do not understand is ignored, as the spec allows */ }
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); } else { start = Math.max(size - Number(m[2]), 0); }
      if (start >= size || start > end) {
        await fh.close();
        return { status: 416, headers: { ...headers, 'content-range': `bytes */${size}`, 'content-length': 0 }, stream: null };
      }
      status = 206;
      headers['content-range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['content-length'] = end - start + 1;
    if (size === 0) {
      await fh.close();
      return { status, headers, stream: null };
    }
    return { status, headers, stream: () => fh.createReadStream({ start, end }) };
  }

  return { list, file };
}
