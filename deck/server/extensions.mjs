// Local deck extensions: extra pages that live outside this repository.
// `config/deck-extensions.json` in the home lists extension directories: { "extensions": ["/abs/dir"] }.
// A directory may hold `server.mjs` (default export: (ctx) => async (req, res, url) => handled boolean)
// and `view.tsx` (default export: { label, path, icon, Component }), bundled into the UI at build time.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Extension directories listed for a home; none when the file is absent. */
export function extensionDirs(home) {
  const file = join(home, 'config', 'deck-extensions.json');
  if (!existsSync(file)) return [];
  let list;
  try {
    list = JSON.parse(readFileSync(file, 'utf8')).extensions;
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${e.message}`);
  }
  if (!Array.isArray(list)) throw new Error(`${file} needs an "extensions" array of directories`);
  return list.map((d) => resolve(home, String(d)));
}

/** Request handlers from every extension's server module. */
export async function loadExtensions(home, ctx) {
  const handlers = [];
  for (const dir of extensionDirs(home)) {
    const file = join(dir, 'server.mjs');
    if (existsSync(file)) handlers.push(await (await import(pathToFileURL(file).href)).default({ home, ...ctx }));
  }
  return handlers;
}
