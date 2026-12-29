import { defineConfig } from '@playwright/test';

// Timing specs run last and alone, so other specs' load cannot distort their numbers.
// A single-file run also starts the e2e project first; add --no-deps to skip it.
export default defineConfig({
  testDir: 'test/e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  projects: [
    { name: 'e2e', testIgnore: 'perf.spec.ts' },
    { name: 'perf', testMatch: 'perf.spec.ts', dependencies: ['e2e'], workers: 1 },
  ],
});
