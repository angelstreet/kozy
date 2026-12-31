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

// Booking websites are a second page (site.html). vercel.json does the same online.
const sitePages = (): Plugin => {
  const toSite = (req: { url?: string }, _res: unknown, next: () => void) => {
    req.url = req.url?.replace(/^(\/kozy)?\/site\/[a-z0-9-]+\/?(?=\?|$)/, (_all, base = '') => `${base}/site.html`);
    next();
  };
  return {
    name: 'kozy-site-pages',
    configureServer: (server) => { server.middlewares.use(toSite); },
    configurePreviewServer: (server) => { server.middlewares.use(toSite); },
  };
};

/** The app's manifest and service worker are for owners and cleaners, not for a guest who opens a booking website. After VitePWA. */
const siteWithoutPwa = (): Plugin => ({
  name: 'kozy-site-without-pwa',
  enforce: 'post',
  transformIndexHtml: { order: 'post', handler: (html, ctx) => (
    ctx.path.endsWith('/site.html') ? html.replace(/<link rel="manifest"[^>]*>|<script id="vite-plugin-pwa:[^>]*><\/script>/g, '') : html) },
});

export default defineConfig({
  plugins: [
    sitePages(),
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
        globIgnores: ['**/demo-*', '**/site-*', 'site.html'], // only downloaded by those who open them
        navigateFallbackDenylist: [/\/site\//, /\/api\//], // a booking website is not a page of the app
        // No API answers here: this cache does not know who is signed in. See src/lib/dataCache.ts.
      }
    }),
    siteWithoutPwa(),
  ],
  build: {
    target: 'esnext',
    cssTarget: ['chrome100', 'safari15'], // keeps min-width media queries, which older browsers need
    rolldownOptions: { input: { index: path.resolve(import.meta.dirname, 'index.html'), site: path.resolve(import.meta.dirname, 'site.html') }, output: { chunkFileNames: (chunk) => (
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
