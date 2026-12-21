import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { isolatedEnv, refuseEnvFiles } from './isolated-env';

/**
 * Whole journeys on desktop, tablet and phone (UNI-4148, full-journey-audit skill).
 *
 *   npx playwright test -c tests/e2e/journeys/playwright.config.ts
 *
 * No real database, email, AI provider or social account. Email goes to stand-in-mail.mjs. DATABASE_URL points at a
 * port nothing listens on, so a journey that needs the database is walked as an outage, never as a success.
 * It serves the production build. JOURNEYS_SKIP_BUILD=1 serves the existing one; JOURNEYS_REUSE=1 uses servers
 * already running from this config. AUDIT_EVIDENCE_DIR=<folder> also saves one screenshot per matrix cell.
 */
export const MAIL_PORT = 54497;
export const WEB_PORT = 3027;
const APP_DIR = path.resolve(import.meta.dirname, '../../..');
const placeholder = (name: string) =>
  `${name}-journey-placeholder-`.padEnd(48, 'x');
const hex = 'ab12'.repeat(16);

const JOURNEY_ENV = {
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  NODE_OPTIONS: '--max-old-space-size=8192',
  NEXT_PUBLIC_APP_URL: `http://localhost:${WEB_PORT}`,
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54498',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: placeholder('anon'),
  DATABASE_URL: 'postgresql://nobody@127.0.0.1:54499/nothing',
  DIRECT_URL: 'postgresql://nobody@127.0.0.1:54499/nothing',
  JWT_SECRET: hex,
  OAUTH_STATE_SECRET: placeholder('oauth'),
  FIELD_ENCRYPTION_KEY: hex,
  ENCRYPTION_KEY: hex,
  ENCRYPTION_KEY_V1: hex,
  RESEND_API_KEY: placeholder('mail'),
  RESEND_BASE_URL: `http://127.0.0.1:${MAIL_PORT}`,
  MARKETING_LEADS_ORG_ID: 'journey-organisation',
};

refuseEnvFiles(APP_DIR);
const reuseExistingServer = process.env.JOURNEYS_REUSE === '1';
const build =
  process.env.JOURNEYS_SKIP_BUILD === '1' ? '' : 'npm run build && ';
const chrome = devices['Desktop Chrome'];

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: '*.spec.ts',
  outputDir: path.join(APP_DIR, 'test-results/journeys'),
  fullyParallel: true,
  forbidOnly: true,
  workers: 3,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    locale: 'en-AU',
    timezoneId: 'Australia/Brisbane',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...chrome, viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'tablet',
      use: {
        ...chrome,
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
      },
    },
    {
      name: 'phone',
      use: {
        ...chrome,
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  webServer: [
    {
      command: 'node tests/e2e/journeys/stand-in-mail.mjs',
      cwd: APP_DIR,
      url: `http://127.0.0.1:${MAIL_PORT}/__health`,
      env: isolatedEnv(process.env, { STAND_IN_PORT: String(MAIL_PORT) }),
      reuseExistingServer,
      timeout: 15_000,
    },
    {
      command: `${build}npx next start -H 127.0.0.1 -p ${WEB_PORT}`,
      cwd: APP_DIR,
      url: `http://localhost:${WEB_PORT}/contact`,
      env: isolatedEnv(process.env, JOURNEY_ENV),
      reuseExistingServer,
      timeout: 1_500_000,
    },
  ],
});
