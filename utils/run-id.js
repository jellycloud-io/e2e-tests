const path = require('path');
const { test } = require('@playwright/test');

/**
 * A unique id for every tenant a test creates (used in its email, company and tenant name).
 * Nothing is stored on disk, so it works on ephemeral CI runners too:
 *  - GitHub Actions: the run id GitHub gives every workflow run (GITHUB_RUN_ID, never reused)
 *    followed by the 2-digit attempt number (GITHUB_RUN_ATTEMPT), e.g. 1234567890 + 01.
 *  - Locally: the current UTC date and time, e.g. 20261209143005.
 *  - RUN_ID, if set, is used as is.
 * Then "-" and a 2-letter tag of the test file, so every test has its own data even when several
 * tests start in the same second or in the same GitHub run: the first letters of the test
 * area and of the action, e.g. tenant-full.spec.js -> "tf", invite-user-create.spec.js -> "ic".
 * Example: e2e+20261209143005-tf@jellycloud.io
 * A second tenant in the same test gets "+2", "+3", ... appended.
 */
let createdInThisProcess = 0;

function utcTimestamp(date = new Date()) {
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14); // yyyyMMddHHmmss
}

function baseRunId() {
  if (process.env.RUN_ID) return process.env.RUN_ID;
  if (process.env.GITHUB_RUN_ID) {
    return `${process.env.GITHUB_RUN_ID}${String(process.env.GITHUB_RUN_ATTEMPT || 1).padStart(2, '0')}`;
  }
  return utcTimestamp();
}

/**
 * "-tf" for tests/tenant/tenant-full.spec.js; with the variant of a per-variant project added,
 * e.g. "-of-oracle" for onboarding-full.spec.js run as --project=oracle, "-nf-oracleforeks" for
 * node-pool-full.spec.js run as --project=oracleForEks. Empty outside a test.
 */
function testTag() {
  try {
    const info = test.info();
    const parts = path.basename(info.file).replace(/\.spec\.[jt]s$/, '').split('-');
    const variant = info.project.metadata?.tag || info.project.metadata?.provider;
    return `-${parts[0][0]}${parts[parts.length - 1][0]}${variant ? `-${variant}` : ''}`.toLowerCase();
  } catch {
    return '';
  }
}

function getRunId() {
  createdInThisProcess += 1;
  const id = `${baseRunId()}${testTag()}`;
  return createdInThisProcess === 1 ? id : `${id}+${createdInThisProcess}`;
}

module.exports = { getRunId };
