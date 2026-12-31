import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    reporters: ['default'],
    // node:sqlite fixture setup/integrity checks can be slow on this host.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
