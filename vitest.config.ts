import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@lab/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@lab/engine': resolve(__dirname, 'packages/engine/src/index.ts'),
      '@lab/contracts': resolve(__dirname, 'packages/contracts/src/index.ts'),
      '@lab/db': resolve(__dirname, 'packages/db/src/index.ts'),
    },
  },
  test: { globals: true, environment: 'node', include: ['packages/**/*.test.{ts,tsx}'] },
});
