import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, ['PORT', 'LAB_API_TARGET']);
  const target = env['LAB_API_TARGET'] || `http://127.0.0.1:${env['PORT'] || 5174}`;
  return {
    root: resolve(__dirname, 'packages/ui/src/react'),
    resolve: { alias: {
      '@lab/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@lab/engine': resolve(__dirname, 'packages/engine/src/index.ts'),
      '@lab/contracts': resolve(__dirname, 'packages/contracts/src/index.ts'),
    } },
    plugins: [react()],
    server: { proxy: { '/api': { target }, '/healthz': { target }, '/readyz': { target } } },
    build: { outDir: resolve(__dirname, 'dist/app'), emptyOutDir: true, target: 'es2022' },
  };
});
