import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    setupFiles: ['./tests/locale-setup.ts'],
    include: ['tests/**/*.test.ts'],
    environment: 'jsdom',
    maxWorkers: 1,
  },
});
