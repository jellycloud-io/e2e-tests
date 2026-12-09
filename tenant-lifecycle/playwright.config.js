// @ts-check
const path = require('path');
const { defineConfig, devices } = require('@playwright/test');

// Local runs: read settings and secrets from .env (see .env.example). In CI they come
// from the GitHub Actions variables/secrets, and there is no .env file.
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

module.exports = defineConfig({
  testDir: './tests',
  timeout: 240_000, // sign-up + waiting for the email (up to 2 min) + Cognito check
  workers: 1, // sign-up creates real data; run serially
  retries: 0, // a retry would try to register the same email again
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }]]
    : [['list'], ['html']],
  use: {
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Video needs Playwright's ffmpeg, which is blocked on the Windows laptop ("spawn UNKNOWN").
    // Keep it in CI only; locally the trace already has screenshots of every step.
    video: process.env.CI ? 'retain-on-failure' : 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Locally use installed Edge (or set PW_CHANNEL=chrome); CI uses bundled Chromium.
        channel: process.env.CI ? undefined : process.env.PW_CHANNEL || 'msedge',
      },
    },
  ],
});
