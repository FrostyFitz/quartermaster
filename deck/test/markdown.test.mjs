// The Markdown component must render GFM but never let authored HTML or script URLs through.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const deck = join(dirname(fileURLToPath(import.meta.url)), '..');

async function renderer() {
  const outfile = join(mkdtempSync(join(tmpdir(), 'qm-md-')), 'm.mjs');
  await build({
    stdin: {
      contents: "import { renderToStaticMarkup } from 'react-dom/server'; import { createElement } from 'react'; import { Markdown } from './src/components/Markdown.tsx'; export default (t) => renderToStaticMarkup(createElement(Markdown, { text: t }));",
      resolveDir: deck, loader: 'js',
    },
    bundle: true, platform: 'node', format: 'esm', outfile, jsx: 'automatic', logLevel: 'silent',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  return (await import(pathToFileURL(outfile))).default;
}

test('renders GFM and opens links safely', async () => {
  const render = await renderer();
  const html = render('# Hi\n\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[ok](https://example.com)');
  assert.match(html, /<h1>Hi<\/h1>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /<table>/);
  assert.match(html, /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">ok<\/a>/);
});

test('a script tag and a javascript: link do not survive rendering', async () => {
  const render = await renderer();
  const html = render('<script>alert(1)</script><img src=x onerror="alert(2)">\n\n[x](javascript:alert(3))');
  assert.doesNotMatch(html, /<script|<img[^>]*onerror|javascript:/i);
});
