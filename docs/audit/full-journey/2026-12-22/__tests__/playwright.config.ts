import { defineConfig, devices } from '@playwright/test';

// full-journey-audit, Synthex production, read-only (UNI-4148).
// PROD_URL and LANE choose the target and the evidence folder. retries 0: a flake is a defect.
const lane = process.env.LANE || 'lane-a';

export default defineConfig({
  testDir: '.',
  retries: 0,
  workers: 4,
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: `../evidence/${lane}/results.json` }],
  ],
  outputDir: process.env.PW_OUT || '/tmp/syn-fja-pw',
  use: {
    baseURL: process.env.PROD_URL || 'https://synthex.social',
    actionTimeout: 8_000,
    trace: 'retain-on-failure',
    // A service worker would answer requests itself, out of reach of the write block in read-only.ts.
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'tablet',
      use: { ...devices['iPad Pro 11'], browserName: 'chromium' },
    },
    {
      name: 'mobile',
      use: { ...devices['iPhone 15'], browserName: 'chromium' },
    },
  ],
});
