/**
 * A unique id for every tenant a test creates (used in its email, company and tenant name).
 * Digits only, and nothing is stored on disk, so it works on ephemeral CI runners too:
 *  - GitHub Actions: the run id GitHub gives every workflow run (GITHUB_RUN_ID, never reused)
 *    followed by the 2-digit attempt number (GITHUB_RUN_ATTEMPT), e.g. 1234567890 + 01.
 *  - Locally: the current UTC date and time, e.g. 20261209143005.
 *  - RUN_ID, if set, is used as is.
 * A second tenant in the same run gets "+2", "+3", ... appended.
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

function getRunId() {
  createdInThisProcess += 1;
  const base = baseRunId();
  return createdInThisProcess === 1 ? base : `${base}+${createdInThisProcess}`;
}

module.exports = { getRunId };
