import { defineConfig } from 'vitest/config';
import base from './vitest.config';

export default defineConfig({
  ...(base.resolve ? { resolve: base.resolve } : {}),
  test: { ...base.test, include: ['packages/**/*.pg.ts'], fileParallelism: false, hookTimeout: 20_000, testTimeout: 30_000 },
});
