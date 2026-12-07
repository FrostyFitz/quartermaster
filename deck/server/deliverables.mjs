// Deliverables shelf: every file Quartermaster sends the captain, registered by
// bin/fm-deliver.sh as one JSON line in <data>/deliverables.jsonl.
//
// The deck serves a file only by the id of a registered entry, never by a path from the
// request. The stored path is a real path; it is resolved again on every read and must
// still be the same regular file, so a file that was moved, deleted or swapped for a link
// elsewhere is shown as missing and never served.
import { constants } from 'node:fs';
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { HttpError } from './records.mjs';

const ID = /^[0-9a-f]{12}$/;
// Types the page can preview in place; anything else is download-only.
const PREVIEW = {
  '.png': ['image/png', 'image'], '.jpg': ['image/jpeg', 'image'], '.jpeg': ['image/jpeg', 'image'],
  '.webp': ['image/webp', 'image'], '.gif': ['image/gif', 'image'],
  '.pdf': ['application/pdf', 'pdf'],
  '.md': ['text/plain; charset=utf-8', 'markdown'], '.markdown': ['text/plain; charset=utf-8', 'markdown'],
};
const MAX_MARKDOWN_PREVIEW = 1024 * 1024;

export function createDeliverables({ home, env = {} }) {
  const dataDir = env.FM_DATA_OVERRIDE ?? process.env.FM_DATA_OVERRIDE ?? join(home, 'data');
  const registry = join(dataDir, 'deliverables.jsonl');

  async function entries() {
    let text;
    try {
      text = await readFile(registry, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const out = [];
    for (const line of text.split('\n')) {
      try {
        const e = JSON.parse(line);
        if (ID.test(e.id) && typeof e.path === 'string' && typeof e.title === 'string') out.push(e);
      } catch {}
    }
    // Newest first; the file order breaks ties, later lines being newer.
    return out.map((e, i) => [e, i]).sort((a, b) => (b[0].registered - a[0].registered) || (b[1] - a[1])).map(([e]) => e);
  }

  /** The registered file's current size, or null when it is gone or no longer the registered file. */
  async function present(e) {
    try {
      if ((await realpath(e.path)) !== e.path) return null;
      const s = await stat(e.path);
      return s.isFile() ? s.size : null;
    } catch {
      return null;
    }
  }

  async function list() {
    const items = [];
    for (const e of await entries()) {
      const size = await present(e);
      items.push({
        id: e.id,
        title: e.title,
        project: typeof e.project === 'string' ? e.project : '',
        name: basename(e.path),
        size: size ?? e.size ?? 0,
        registered: e.registered,
        missing: size === null,
        preview: PREVIEW[extname(e.path).toLowerCase()]?.[1] ?? null,
      });
    }
    return { items };
  }

  /** Resolve a registered id to a file to stream. `inline` previews only the types the page can show. */
  async function file(id, { inline = false } = {}) {
    if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(404, 'no such deliverable');
    const e = (await entries()).find((x) => x.id === id);
    if (!e) throw new HttpError(404, 'no such deliverable');
    // Open once and serve that descriptor: a swap after this point cannot change which file is streamed.
    const gone = new HttpError(410, 'this file has been moved or deleted');
    let fh, size;
    try {
      fh = await open(e.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const [s, at, real] = await Promise.all([fh.stat(), stat(e.path), realpath(e.path)]);
      if (!s.isFile() || real !== e.path || s.dev !== at.dev || s.ino !== at.ino) throw gone;
      size = s.size;
    } catch (err) {
      await fh?.close();
      throw err instanceof HttpError ? err : gone;
    }
    const preview = PREVIEW[extname(e.path).toLowerCase()];
    if (inline && !preview) { await fh.close(); throw new HttpError(415, 'this file type has no preview; download it instead'); }
    if (inline && preview[1] === 'markdown' && size > MAX_MARKDOWN_PREVIEW) { await fh.close(); throw new HttpError(413, 'too large to preview; download it instead'); }
    const name = basename(e.path).replace(/[^\x20-\x7e]|["\\]/g, '_');
    return {
      size,
      stream: () => fh.createReadStream(),
      type: inline ? preview[0] : 'application/octet-stream',
      disposition: inline ? 'inline' : `attachment; filename="${name}"`,
      pdf: inline && preview[1] === 'pdf',
    };
  }

  return { list, file };
}
