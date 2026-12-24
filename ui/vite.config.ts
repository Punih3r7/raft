import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Relative base so the built bundle works from any sub-path or from file://.
  base: './',
  plugins: [react()],
  build: {
    // GitHub Pages serves /docs, so the production bundle lives in docs/arena.
    outDir: '../docs/arena',
    emptyOutDir: true,
  },
});
