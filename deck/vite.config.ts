import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  // `vite` alone is only for UI work: it proxies the API to a running deck.
  server: { proxy: { '/api': 'http://127.0.0.1:4390' } },
});
