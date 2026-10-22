import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Built into the admin Worker's static assets under /app/. The admin CSP allows only same-origin script and style, so the build must emit
// external files (no inline script or style). Hash routing keeps the SPA working without a server-side fallback.
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  build: { outDir: '../public/app', emptyOutDir: true, sourcemap: false, assetsInlineLimit: 0, modulePreload: { polyfill: false } },});
