// Context size and token usage for a Claude Code worker, read from the worker's own session transcript.
// Claude Code writes ~/.claude/projects/<working directory with every non-alphanumeric as "-">/<session>.jsonl,
// one JSON line per event; an assistant line carries message.id and message.usage. A streamed reply can
// repeat the same message.id, so the last line per id wins. Nothing here guesses: an unreadable or
// empty transcript gives null, and no price is applied, so there is no spend figure.
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const cache = new Map(); // transcript path -> { key, usage }

export const transcriptDir = (worktree, base = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')) =>
  join(base, worktree.replace(/[^A-Za-z0-9]/g, '-'));

/** Totals from transcript text: tokens in the latest turn (the context size) and tokens across every turn. */
export function usageOf(text) {
  const byId = new Map();
  let n = 0;
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) continue;
    let m;
    try { m = JSON.parse(line)?.message; } catch { continue; }
    const u = m?.usage;
    if (!u || typeof u !== 'object') continue;
    byId.set(m.id ?? `line-${n++}`, u);
  }
  if (!byId.size) return null;
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let last = null;
  for (const u of byId.values()) {
    total.input += num(u.input_tokens);
    total.output += num(u.output_tokens);
    total.cacheRead += num(u.cache_read_input_tokens);
    total.cacheWrite += num(u.cache_creation_input_tokens);
    last = u;
  }
  return {
    context: num(last.input_tokens) + num(last.cache_read_input_tokens) + num(last.cache_creation_input_tokens),
    total: total.input + total.output + total.cacheRead + total.cacheWrite,
    ...total,
    turns: byId.size,
  };
}

/** Usage of the newest session transcript for a worktree, or null when there is none or it cannot be read. */
export async function workerUsage(worktree, base) {
  if (typeof worktree !== 'string' || !worktree) return null;
  try {
    const dir = transcriptDir(worktree, base);
    const files = await Promise.all((await readdir(dir)).filter((f) => f.endsWith('.jsonl')).map(async (f) => ({ f, s: await stat(join(dir, f)) })));
    const newest = files.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs)[0];
    if (!newest) return null;
    const path = join(dir, newest.f);
    const key = `${newest.s.mtimeMs}:${newest.s.size}`;
    const hit = cache.get(path);
    if (hit?.key === key) return hit.usage;
    const usage = usageOf(await readFile(path, 'utf8'));
    cache.set(path, { key, usage });
    return usage;
  } catch {
    return null;
  }
}
