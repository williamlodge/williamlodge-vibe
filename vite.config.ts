import { defineConfig } from 'vite';

// Static build: the server only has to serve files from dist/.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  server: { host: '127.0.0.1' },
});
