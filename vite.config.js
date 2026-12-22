import { defineConfig } from 'vite';

// Proxy kalender ForexFactory (feed-nya tidak mengizinkan akses langsung dari browser)
export default defineConfig({
  server: { proxy: { '/ff': { target: 'https://nfs.faireconomy.media', changeOrigin: true, rewrite: (p) => p.replace(/^\/ff/, '') } } },
});
