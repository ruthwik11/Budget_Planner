import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5180,
    strictPort: true,
    // the API runs as its own process in dev (npm run dev starts both)
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Vite's dynamic-import preload helper must live in a shell chunk, not wherever it is first used
          if (id.includes('vite/preload-helper')) return 'vendor';
          if (!id.includes('node_modules')) return;
          if (/[\/](react|react-dom|react-router|scheduler)[\/]/.test(id)) return 'react';
          if (/[\/](framer-motion|motion-dom|motion-utils|gsap|lenis)[\/]/.test(id)) return 'motion';
          if (/[\/](recharts|d3-[^\/]+|victory-vendor|lodash)[\/]/.test(id)) return 'charts';
          if (/[\/](react-hook-form|zod|@hookform)[\/]/.test(id)) return 'forms';
          if (/[\/]lucide-react[\/]/.test(id)) return 'icons';
          // shared tiny deps (zustand etc.) get their own chunk; otherwise Rollup hoists them into the
          // lazy three chunk and the app shell would preload all of three.js on first paint
          if (/[\/](zustand|use-sync-external-store|@babel[\/]runtime|tslib)[\/]/.test(id)) return 'vendor';
          // 3D stack: only ever loaded by lazy scenes, never by the app shell
          if (/[\/](postprocessing|@react-three[\/]postprocessing)[\/]/.test(id)) return 'three-fx';
          if (/[\/](three|three-stdlib|@react-three|troika-[^\/]+|camera-controls|maath|meshline|detect-gpu|its-fine|suspend-react)[\/]/.test(id)) return 'three';
        },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
});
