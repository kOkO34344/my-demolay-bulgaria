import path from 'node:path';
import { defineConfig } from 'vite';

/** Shared by vite-node (generator, shape check) and vitest: `@` is the member app's source tree. */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '../apps/member/src'),
    },
  },
});
