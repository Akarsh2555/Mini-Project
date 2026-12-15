import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { alias: {
    '@lab/core': resolve(__dirname, 'packages/core/src/index.ts'),
    '@lab/engine': resolve(__dirname, 'packages/engine/src/index.ts'),
    '@lab/contracts': resolve(__dirname, 'packages/contracts/src/index.ts'),
    '@lab/db': resolve(__dirname, 'packages/db/src/index.ts'),
  } },
  ssr: { noExternal: ['@lab/core', '@lab/engine', '@lab/contracts', '@lab/db'] },
  build: {
    ssr: 'packages/server/src/api-main.ts',
    outDir: 'dist/api',
    target: 'node20',
  },
});
