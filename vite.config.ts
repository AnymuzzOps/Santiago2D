import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkPremiumRelease } from './scripts/check-premium-release.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const premiumDirectory = fileURLToPath(new URL('./public/premium/r1', import.meta.url));
const bundledPremium = existsSync(premiumDirectory);
if (bundledPremium) checkPremiumRelease(premiumDirectory, true);

export default defineConfig({
  define: { 'import.meta.env.SANTIAGO_BUNDLED_PREMIUM': JSON.stringify(bundledPremium) },
  base: '/Santiago2D/',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/maplibre-gl/')) return 'maplibre';
          if (id.includes('/node_modules/three/') && !id.includes('/examples/')) return 'three';
        },
      },
    },
  },
});
