import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { getPage } from './build/getPage';
import { i18nChunks } from './build/i18nChunks';
import { privacyPage } from './build/privacyPage';
import { tokensCss } from './src/theme/cssVars';

const shared = fileURLToPath(new URL('../src', import.meta.url));
const TOKENS_ID = 'virtual:tokens.css';

// Palette comes from src/theme/tokens.ts (the mobile palette is canonical); no second copy exists.
// Emitted as a real CSS file so the production CSP can stay style-src 'self'.
const tokens = (): Plugin => ({
  name: 'trekcents-tokens',
  resolveId: (id) => (id === TOKENS_ID ? `\0${TOKENS_ID}` : null),
  load: (id) => (id === `\0${TOKENS_ID}` ? tokensCss() : null),
});

export default defineConfig({
  plugins: [
    react(),
    tokens(),
    i18nChunks(),
    privacyPage({
      'privacy.html': fileURLToPath(new URL('../PRIVACY_POLICY.md', import.meta.url)),
      'support.html': fileURLToPath(new URL('../SUPPORT.md', import.meta.url)),
    }),
    getPage(),
  ],
  resolve: { alias: { '@shared': shared } },
  // The same per-build feature list as the app (src/config/features.ts), e.g. EXPO_PUBLIC_FEATURES=advancedSplits.
  define: { 'process.env.EXPO_PUBLIC_FEATURES': JSON.stringify(process.env.EXPO_PUBLIC_FEATURES ?? '') },
  server: { fs: { allow: ['..'] }, proxy: { '/v1': 'http://localhost:8787', '/api': 'http://localhost:8787' } },
  build: { sourcemap: false, target: 'es2022' },
  test: { environment: 'jsdom', setupFiles: ['./test/setup.ts'], css: false, include: ['test/**/*.test.{ts,tsx}'] },
});
