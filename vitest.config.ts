import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'packages/*/test/**/*.test.ts',
      'apps/web/server/**/*.test.ts',
      'apps/web/src/**/*.test.ts',
      'apps/worker/src/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
    environment: 'node',
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
