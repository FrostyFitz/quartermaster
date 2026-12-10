// The side bar's usage view, rendered to HTML on the server with the page's own source (bundled by esbuild),
// so no browser is needed. QuotaView is the pure part of QuotaPanel: data in, markup out.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

let html;
before(async () => {
  const out = join(mkdtempSync(join(tmpdir(), 'deck-quota-panel-')), 'panel.cjs');
  await build({
    stdin: {
      contents: "import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import { QuotaView } from './QuotaPanel'; export const html = (props) => renderToStaticMarkup(createElement(QuotaView, props));",
      resolveDir: fileURLToPath(new URL('../src/components', import.meta.url)),
      loader: 'tsx',
    },
    bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', outfile: out, logLevel: 'silent',
    nodePaths: [fileURLToPath(new URL('../node_modules', import.meta.url))],
  });
  ({ html } = createRequire(import.meta.url)(out));
});

const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();

describe('QuotaView', () => {
  test('plan windows show percent used and reset time, as before', () => {
    const out = html({ loading: false, data: { available: true, plan: 'max', windows: [{ id: 'five_hour', label: 'session', percentUsed: 42, resetsAt: soon }] } });
    assert.match(out, /Claude usage · max/);
    assert.match(out, /session/);
    assert.match(out, /42% used/);
    assert.match(out, /resets in 3h/);
    assert.match(out, /role="progressbar"/);
  });

  test('a credits window shows dollars, with a bar only when there is a limit', () => {
    const limited = html({ loading: false, data: { available: true, windows: [{ id: 'extra_usage', label: 'extra usage', kind: 'credits', percentUsed: 40, resetsAt: null, spentUsd: 12, limitUsd: 30 }] } });
    assert.match(limited, /\$12\.00 of \$30\.00 spent/);
    assert.match(limited, /role="progressbar"/);
    assert.doesNotMatch(limited, /% used/);
    const open = html({ loading: false, data: { available: true, windows: [{ id: 'extra_usage', label: 'extra usage', kind: 'credits', percentUsed: null, resetsAt: null, spentUsd: 12.5, limitUsd: null }] } });
    assert.match(open, /\$12\.50 spent/);
    assert.doesNotMatch(open, /progressbar|% used/);
  });

  test('each reason has its own line, and none says only "Usage unavailable"', () => {
    const line = (reason) => html({ loading: false, data: { available: false, reason } });
    assert.match(line('signed_out'), /Sign in to Claude/);
    assert.match(line('rate_limited'), /rate limited/);
    assert.match(line('plan_limits_unreadable'), /Plan limits can(?:'|&#x27;)t be read for this login/);
    assert.match(line('no_limits'), /No plan limits on this account/);
    assert.match(line('error'), /Usage unavailable/);
    for (const r of ['signed_out', 'rate_limited', 'plan_limits_unreadable', 'no_limits']) assert.doesNotMatch(line(r), /Usage unavailable/);
  });

  test('no data reads "Reading…" while loading and "Usage unavailable" otherwise', () => {
    assert.match(html({ loading: true, data: null }), /Reading…/);
    assert.match(html({ loading: false, data: null }), /Usage unavailable/);
    assert.match(html({ loading: false, data: { available: false } }), /Usage unavailable/);
  });
});
