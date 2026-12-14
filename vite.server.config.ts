import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { alias: {
    '@lab/core': resolve(__dirname, 'packages/core/src/index.ts'),
    '@lab/engine': resolve(__dirname, 'packages/engine/src/index.ts'),
  } },
  build: {
    ssr: 'packages/server/src/main.ts',
    outDir: 'dist/server',
    target: 'node20',
  },
});
