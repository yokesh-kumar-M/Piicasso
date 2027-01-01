import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react({ include: /src\/.*\.[jt]sx?$/ })],

  server: {
    fs: { allow: ['.', '../sdk'] },
    proxy: {
      '/healthz': 'http://127.0.0.1:8790',
      '/openapi.yaml': 'http://127.0.0.1:8790',
      '/v1/': 'http://127.0.0.1:8790',
    },
    headers: { 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' },
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    open: false,
  },

  build: {
    outDir: 'build',
    sourcemap: false,
    rolldownOptions: {
      input: { main: 'index.html', console: 'console.html' },
    },
  },
});
