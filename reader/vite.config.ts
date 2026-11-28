import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, /api is proxied to a server set by MURPH_API (default: the local mock in e2e/mock-server.mjs).
const api = process.env.MURPH_API ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: api, changeOrigin: true } } },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
