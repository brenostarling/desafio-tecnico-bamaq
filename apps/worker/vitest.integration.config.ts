import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/**/*.spec.ts'],
    testTimeout: 45_000,
    hookTimeout: 15_000,
    fileParallelism: false,
  },
});
