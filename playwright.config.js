// @ts-check
const path = require('path');
const { defineConfig, devices } = require('@playwright/test');
const { PROVIDERS, NODE_POOL_VARIANTS } = require('./utils/providers');

// Local runs: read settings and secrets from .env (see .env.example). In CI they come
// from the GitHub Actions variables/secrets, and there is no .env file.
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}

const browserUse = {
  ...devices['Desktop Chrome'],
  // Locally use installed Edge (or set PW_CHANNEL=chrome); CI uses bundled Chromium.
  channel: process.env.CI ? undefined : process.env.PW_CHANNEL || 'msedge',
};

module.exports = defineConfig({
  testDir: './tests',
  timeout: 30 * 60_000, // each test sets its own limit (tenant stack, cluster, ...)
  workers: 1, // the tests create real data; run serially
  retries: 0, // a retry would create the same data again
  // CI also writes a JSON report: scripts/run-summary.js mails it at the end of the run
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'playwright-report/results.json' }]]
    : [['list'], ['html']],
  use: {
    // A click or fill that finds nothing fails after 30 s instead of waiting for the test timeout
    actionTimeout: 30_000,
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Video needs Playwright's ffmpeg, which is blocked on the Windows laptop ("spawn UNKNOWN").
    // Keep it in CI only; locally the trace already has screenshots of every step.
    video: process.env.CI ? 'retain-on-failure' : 'off',
  },
  projects: [
    // Every test except the per-provider ones (onboarding, node pool)
    { name: 'chromium', testIgnore: /(onboarding|node-pool)[\\/]/, use: browserUse },
    // Onboarding: one project per provider (utils/providers.js), so the provider is part of the
    // command: playwright test onboarding-full.spec.js --project=oracle (npm run onboarding:oracle:full)
    ...Object.values(PROVIDERS).map((p) => ({
      name: p.project,
      testMatch: /onboarding[\\/].*\.spec\.js$/,
      metadata: { provider: p.project },
      use: browserUse,
    })),
    // Node pool: one project per variant (provider on a cluster kind), e.g.
    // playwright test node-pool-full.spec.js --project=oracleForEks (npm run nodePool:oracleForEks:full)
    ...Object.entries(NODE_POOL_VARIANTS).map(([name, v]) => ({
      name,
      testMatch: /node-pool[\\/].*\.spec\.js$/,
      metadata: { provider: v.provider, cluster: v.cluster, tag: name.toLowerCase() },
      use: browserUse,
    })),
  ],
});
