import { cpSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { extensionDirs } from './server/extensions.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const home = resolve(process.env.FM_HOME || join(here, '..'));

// Local extensions (see server/extensions.mjs): each directory's view.tsx is bundled as one more page.
// Their imports of react, lucide-react and the like resolve against the deck's own packages, and
// '@deck/...' reaches src/.
function deckExtensions(): Plugin {
  const dirs = extensionDirs(home);
  const views = dirs.map((d) => join(d, 'view.tsx')).filter(existsSync);
  const id = 'virtual:deck-extensions';
  return {
    name: 'deck-extensions',
    enforce: 'pre',
    config: () => ({ server: { fs: { allow: [here, ...dirs] } }, resolve: { alias: { '@deck': join(here, 'src') } } }),
    async resolveId(source, importer) {
      if (source === id) return '\0' + id;
      if (importer && dirs.some((d) => importer.startsWith(d)) && /^[^./@]|^@[^/]+\//.test(source) && !source.startsWith('@deck/')) {
        return this.resolve(source, join(here, 'src', 'main.tsx'), { skipSelf: true });
      }
    },
    // Tailwind only scans the deck's own tree, so name each extension directory as a class source.
    transform: (code, file) => (file.endsWith('/src/index.css') ? code + dirs.map((d) => `\n@source ${JSON.stringify(d)};`).join('') : undefined),
    load: (s) => (s === '\0' + id ? `${views.map((v, i) => `import v${i} from ${JSON.stringify(v)};`).join('\n')}\nexport default [${views.map((_, i) => `v${i}`).join(', ')}];` : undefined),
  };
}

// Excalidraw's fonts, served from the deck itself (its CSP allows no CDN). The CJK set is left out: 11 MB nobody draws with here.
function excalidrawFonts(): Plugin {
  const src = join(here, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts');
  return {
    name: 'excalidraw-fonts',
    closeBundle() {
      cpSync(src, join(here, 'dist/excalidraw/fonts'), { recursive: true, filter: (f) => !f.includes('Xiaolai') });
    },
    configureServer: (server) => {
      server.middlewares.use('/excalidraw/fonts', (req, res, next) => {
        const f = join(src, decodeURIComponent((req.url ?? '').split('?')[0]));
        return f.startsWith(src) && existsSync(f) ? (res.setHeader('content-type', 'font/woff2'), res.end(readFileSync(f))) : next();
      });
    },
  };
}

export default defineConfig({
  plugins: [deckExtensions(), excalidrawFonts(), react(), tailwindcss()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  // `vite` alone is only for UI work: it proxies the API to a running deck.
  server: { proxy: { '/api': 'http://127.0.0.1:4390' } },
});
