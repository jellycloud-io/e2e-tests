const { expect } = require('@playwright/test');
const { config } = require('./config');

/**
 * Helpers for the JellyCloud Console's save actions (Apply, Create Node Pool, ...).
 */

const toastsOf = (page) => page.locator('[role="alert"], [role="status"], [data-sonner-toast], .Toastify__toast');
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Clicks `button` and checks the save worked: the API request it sends (any POST/PUT/PATCH right
 * after the click) succeeds, and no error message appears. Then waits for the success message:
 * one containing `expected` if given, otherwise any message with success/saved/created/...
 * Returns { message, request }: the message shown (null if none was seen within messageTimeoutMs,
 * default 30s; the caller
 * decides) and the request "METHOD /path" (null if none was seen).
 */
async function clickAndCheckSaved(page, button, { expected, what, messageTimeoutMs = 30_000 }) {
  const saved = page
    .waitForResponse(
      (res) => res.url().startsWith(config.apiUrl) && ['POST', 'PUT', 'PATCH'].includes(res.request().method()),
      { timeout: 60_000 }
    )
    .catch(() => null);
  await button.click();

  const res = await saved;
  let request = null;
  if (res) {
    request = `${res.request().method()} ${new URL(res.url()).pathname}`;
    expect(res.ok(), `${what} request ${request} answered ${res.status()}`).toBe(true);
    console.log(`${what} request ${request}: ${res.status()}`);
  } else {
    console.log(`No save request to the API was seen within 60s after ${what}`);
  }

  const toasts = toastsOf(page);
  await expect(toasts.filter({ hasText: /error|fail|invalid|denied|unable/i }), `no error message after ${what}`).toHaveCount(0, {
    timeout: 5_000,
  });

  const text = expected ? new RegExp(escapeRegExp(expected), 'i') : /success|saved|applied|added|created|updated/i;
  const success = toasts.filter({ hasText: text }).first();
  const shown = await success.waitFor({ timeout: messageTimeoutMs }).then(() => true, () => false);
  const message = shown ? (await success.innerText()).replace(/\s+/g, ' ').trim() : null;
  console.log(message ? `Message after ${what}: "${message}"` : `No success message was seen within ${messageTimeoutMs / 1000}s after ${what}`);
  return { message, request };
}

/** Opens a page of the Console's left menu (menuitem "Navigate to <name>") and waits for its heading. */
async function openMenuPage(page, name) {
  await page.getByRole('menuitem', { name: new RegExp(`^(Navigate to )?${escapeRegExp(name)}$`) }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible({ timeout: 30_000 });
}

/** On failure: attaches a screenshot of `page` (the report's own screenshot shows another page). */
async function attachScreenshot(testInfo, page, name) {
  const shot = await page.screenshot({ fullPage: true }).catch(() => null);
  if (shot) await testInfo.attach(name, { body: shot, contentType: 'image/png' });
}

/** A URL without its query and fragment (they can carry tokens). */
const plainUrl = (u) => {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`;
  } catch {
    return String(u).split(/[?#]/)[0];
  }
};

/**
 * Watches the page for what can explain a sign-out: API calls refused (401/403), page and iframe
 * navigations, page script errors. Call right after creating the page; pass the result to
 * explainIfSignedOut. Nothing secret is kept (URLs without their query, error messages only).
 */
function watchAuthErrors(page) {
  const started = Date.now();
  const at = () => `${Math.round((Date.now() - started) / 1000)}s`;
  const seen = { refused: [], navigations: [], scriptErrors: [] };
  page.on('response', (res) => {
    if ([401, 403].includes(res.status()) && res.url().startsWith(config.apiUrl)) {
      seen.refused.push(`${at()} ${res.request().method()} ${new URL(res.url()).pathname} -> ${res.status()}`);
    }
  });
  page.on('framenavigated', (frame) => {
    seen.navigations.push(`${at()} ${frame === page.mainFrame() ? 'page' : 'iframe'} -> ${plainUrl(frame.url())}`);
  });
  page.on('pageerror', (err) => seen.scriptErrors.push(`${at()} ${String(err.message).split('\n')[0]}`));
  return seen;
}

/**
 * If the page, or an iframe in it, shows the sign-in form, the Console signed the user out in the
 * middle of the test: returns an error that says so, where, and what happened before (refused API
 * calls, navigations, script errors). Else the original error.
 */
async function explainIfSignedOut(page, err, seen) {
  const frames = page.frames();
  let where = null;
  for (const frame of frames) {
    if (await frame.getByRole('button', { name: 'Sign in with Email' }).isVisible().catch(() => false)) {
      where = frame === page.mainFrame() ? `the page (${plainUrl(frame.url())})` : `an iframe (${plainUrl(frame.url())}) in the page ${plainUrl(page.url())}`;
      break;
    }
  }
  if (!where) return err;
  const last = (list, n = 15) => (list.length ? list.slice(-n).join('\n  ') : '(none)');
  const e = new Error(
    `The Console shows its sign-in form in ${where}: the user was signed out during the test.\n` +
      `What the test was doing: ${err.message.split('\n')[0]}\n` +
      `API calls refused (401/403):\n  ${last(seen.refused)}\n` +
      `Navigations (seconds since the test opened the page):\n  ${last(seen.navigations)}\n` +
      `Script errors in the page:\n  ${last(seen.scriptErrors, 10)}`
  );
  e.cause = err;
  return e;
}

module.exports = { clickAndCheckSaved, openMenuPage, attachScreenshot, escapeRegExp, watchAuthErrors, explainIfSignedOut };
