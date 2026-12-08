const fs = require('fs');
const path = require('path');

const COUNTER_FILE = path.join(__dirname, '..', '.run-counter');

let createdInThisProcess = 0;

/**
 * Returns a new number for every tenant created (x in e2e+x@jellycloud.io).
 * - In GitHub Actions: the run number (set from github.run_number); a second
 *   tenant in the same run gets "<run number>-2".
 * - Locally: reads, increments and saves .run-counter in the project root.
 */
function getRunNumber() {
  createdInThisProcess += 1;
  if (process.env.RUN_NUMBER) {
    return createdInThisProcess === 1
      ? process.env.RUN_NUMBER
      : `${process.env.RUN_NUMBER}-${createdInThisProcess}`;
  }

  let current = 0;
  try {
    current = parseInt(fs.readFileSync(COUNTER_FILE, 'utf8'), 10) || 0;
  } catch {
    // first local run
  }
  const next = current + 1;
  fs.writeFileSync(COUNTER_FILE, String(next));
  return String(next);
}

module.exports = { getRunNumber };
