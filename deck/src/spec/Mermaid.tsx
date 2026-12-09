// Renders Mermaid source as an inline SVG. The library loads on first use (it is large) and runs
// in its strict security mode, so a diagram cannot carry script or raw HTML.
import { useEffect, useId, useState } from 'react';

type MermaidApi = typeof import('mermaid').default;
let loaded: Promise<MermaidApi> | null = null;
let lastTheme = '';
const load = (dark: boolean) => {
  loaded ??= import('mermaid').then((m) => m.default);
  return loaded.then((mermaid) => {
    const theme = dark ? 'dark' : 'default';
    if (theme !== lastTheme) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
      lastTheme = theme;
    }
    return mermaid;
  });
};

export function Mermaid({ source }: { source: string }) {
  const id = 'mmd' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const [out, setOut] = useState<{ svg?: string; error?: string }>({});
  useEffect(() => {
    let live = true;
    // A half-typed diagram fails to parse; keep showing the last good one under the error.
    const t = setTimeout(async () => {
      try {
        const mermaid = await load(document.documentElement.getAttribute('data-mode') === 'dark');
        const { svg } = await mermaid.render(id, source);
        if (live) setOut({ svg });
      } catch (e) {
        document.getElementById('d' + id)?.remove();
        if (live) setOut((o) => ({ svg: o.svg, error: e instanceof Error ? e.message.split('\n')[0] : String(e) }));
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [source, id]);
  return (
    <div>
      {out.error && <p role="alert" className="mb-2 rounded-md bg-danger-subtle px-2.5 py-1.5 text-[12.5px] text-danger-text">Diagram does not parse: {out.error}</p>}
      {out.svg ? <div className="overflow-auto rounded-md bg-bg-hover/30 p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: out.svg }} /> : !out.error && <div className="h-24 animate-pulse rounded-md bg-bg-hover/30" />}
    </div>
  );
}
