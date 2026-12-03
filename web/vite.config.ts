/// <reference types="vitest/config" />
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// base: './' lets the built app run from any folder or GitHub Pages sub-path.
// Short commit id sent with each error report (lib/clientErrors.ts). GitHub Actions sets GITHUB_SHA; local builds say "dev".
const sha = String((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GITHUB_SHA ?? '');

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(sha ? sha.slice(0, 7) : 'dev') },
  // errorReport.test.ts reads the Edge Function copy of errorReport.ts to check both copies match.
  server: { fs: { allow: ['.', '../supabase/functions/_shared'] } },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'brand/*.png'],
      manifest: {
        name: 'Coho Drive', short_name: 'Coho Drive',
        description: 'Coho Drive: dockets, km and timesheets for Coho drivers (proof of concept)',
        theme_color: '#141319', background_color: '#ffffff', display: 'standalone',
        start_url: './', icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: { navigateFallback: 'index.html', maximumFileSizeToCacheInBytes: 5_000_000 },
    }),
  ],
  test: { environment: 'jsdom', globals: true, include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
