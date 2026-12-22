/**
 * page.goto with a short retry for network hiccups on the laptop (VPN / DNS): up to 3 attempts,
 * 10 s apart, only for "name not resolved" / "internet disconnected". Safe, because nothing is
 * sent to the app before the page opens. Any other error fails at once.
 */
const NETWORK_ERRORS = /ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/;

async function openPage(page, url, { attempts = 3, waitMs = 10_000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await page.goto(url);
    } catch (err) {
      if (!NETWORK_ERRORS.test(err.message)) throw err;
      if (attempt >= attempts) {
        throw new Error(`Could not open ${url} after ${attempts} attempts (${err.message.split('\n')[0]}): check your VPN / network connection`);
      }
      console.warn(`Opening ${url} failed (${err.message.match(NETWORK_ERRORS)[0]}), retrying in ${waitMs / 1000}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

module.exports = { openPage };
