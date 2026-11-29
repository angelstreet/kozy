import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// The dev server proxies to the API, which has no sign-in without CLERK_SECRET_KEY: stay on this machine then.
// A config hook, so that it also wins over `--host` on the command line.
const localOnlyWithoutClerk = (): Plugin => ({
  name: 'kozy-local-only-without-clerk',
  config() {
    if (process.env.CLERK_SECRET_KEY) return;
    return { server: { host: '127.0.0.1' }, preview: { host: '127.0.0.1' } };
  },
});

export default defineConfig({
  plugins: [
    localOnlyWithoutClerk(),
    react(),
  ],
  build: {
    target: 'esnext',
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  base: process.env.VITE_BASE_PATH || '/kozy/',
  server: {
    port: 5174,
    proxy: {
      '/kozy/api': { target: 'http://127.0.0.1:3002', rewrite: (p) => p.replace(/^\/kozy\/api/, '/api') },
    },
  },
});
