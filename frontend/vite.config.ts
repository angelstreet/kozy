import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { VitePWA } from 'vite-plugin-pwa';
import { demoBackend } from './demo-backend';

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
    demoBackend(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.svg', 'favicon.png', 'apple-touch-icon.png', 'pwa-icon-192.png', 'pwa-icon-512.png'],
      manifest: {
        name: 'Kozy - Property Management',
        short_name: 'Kozy',
        description: 'Property management dashboard',
        theme_color: '#0D7A68',
        background_color: '#FFFFFF',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/kozy/',
        scope: '/kozy/',
        icons: [
          { src: 'pwa-icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        importScripts: ['push-sw.js'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        globIgnores: ['**/demo-*'], // the demo is only downloaded by those who open it
        runtimeCaching: [
          {
            urlPattern: /\/api\//,
            handler: 'NetworkFirst',
            options: { cacheName: 'api-cache', expiration: { maxEntries: 50, maxAgeSeconds: 300 } }
          }
        ]
      }
    })
  ],
  build: {
    target: 'esnext',
    cssTarget: ['chrome100', 'safari15'], // keeps min-width media queries, which older browsers need
    rolldownOptions: { output: { chunkFileNames: (chunk) => (
      chunk.moduleIds.some((id) => /\/(backend\/src|demo\/(server|node))/.test(id)) ? 'assets/demo-[name]-[hash].js' : 'assets/[name]-[hash].js') } },
  },
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  base: process.env.VITE_BASE_PATH || '/kozy/',
  server: {
    port: 3002,
    host: true,
    allowedHosts: ['kozy.angelstreet.io', 'localhost', '65.108.14.251'],
    proxy: {
      '/kozy/api': { target: 'http://127.0.0.1:5002', rewrite: (p) => p.replace(/^\/kozy\/api/, '/api') },
    },
  },
});
