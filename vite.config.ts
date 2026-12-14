import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { resolve } from 'node:path';

// One classic-script, fully inlined file: ES-module bundles cannot load from file://
// (architecture doc, gap #3), and Virtual Labs embeds the page in an iframe.
export default defineConfig(({ mode }) => ({
  root: resolve(__dirname, 'packages/ui'),
  base: './',
  define: { __LAB_HOSTED__: mode === 'hosted' },
  resolve: {
    alias: {
      '@lab/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@lab/engine': resolve(__dirname, 'packages/engine/src/index.ts'),
    },
  },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    target: 'es2019',
    outDir: resolve(__dirname, mode === 'hosted' ? 'dist/hosted' : 'dist/simulation'),
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    reportCompressedSize: true,
    rollupOptions: { output: { inlineDynamicImports: true, format: 'iife' } },
  },
}));
