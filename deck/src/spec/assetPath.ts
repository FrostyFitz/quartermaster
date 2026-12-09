// Excalidraw fetches its fonts from a CDN unless told where they live, and it reads this once when
// it loads, so Canvas imports this module first. The deck's CSP allows only itself; vite.config.ts
// copies the fonts to /excalidraw/fonts.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw/';
