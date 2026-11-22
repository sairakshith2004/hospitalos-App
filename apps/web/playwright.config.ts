import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig } from '@playwright/test';

/**
 * Browser end-to-end tests: the compiled server (apps/api/dist) serving the built web app
 * (apps/web/dist) against the hospitalos_test database only, on a spare loopback port, driven in
 * the installed Google Chrome. Run `npm run build` first. Synthetic data only.
 */
const root = fileURLToPath(new URL('../..', import.meta.url));
// Read the root .env without putting it into this process (the server gets only what it needs).
const dotenv = parseEnv(readFileSync(`${root}.env`, 'utf8'));
const PORT = 4180;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${String(PORT)}`,
    channel: 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node dist/server.js',
    cwd: `${root}apps/api`,
    url: `http://127.0.0.1:${String(PORT)}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      // The API only accepts hospitalos_test with NODE_ENV=test (its own guard).
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      LOG_LEVEL: 'warn',
      RATE_LIMIT_MAX: '100000',
      DATABASE_URL: dotenv.TEST_DATABASE_URL ?? '',
      DATABASE_ALLOWED_NAMES: 'hospitalos_test',
      RESET_CODE_PEPPER: dotenv.RESET_CODE_PEPPER ?? '',
      WEB_ROOT: `${root}apps/web/dist`,
      PATH: process.env.PATH ?? '',
    },
  },
});
