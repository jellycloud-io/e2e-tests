const { test, expect } = require('@playwright/test');
const { signIn } = require('../utils/auth');
const { clickAndCheckSaved, openMenuPage, attachScreenshot, escapeRegExp, watchAuthErrors, explainIfSignedOut } = require('../utils/console-ui');

/**
 * BUSINESS ACTION "create node pool": signs in as the tenant's user, opens Node Pools,
 * + Add -> Add Node Pool, and fills "New Node Pool Configuration" with `pool`
 * (utils/node-pool-settings.js):
 *   Node Pool name, Select cloud (the onboarded provider), Compartments (the first one),
 *   Continent, Deployment Region (Select all -> Confirm), Type (CPU), Select Instance Family (the
 *   first family: "Select VM", then its machine with "<vcpu> vCPU"), Quota min / max, Warm nodes,
 *   Capacity Type.
 * Then Save Node Pool -> "JellyCloud manages your clusters scaling" -> Create Node Pool, and checks
 * it worked: the save request succeeds, the panel and the popup close, a success message appears.
 * Returns { machineName, family, vcpu, ramGb, regions, message }: the machine chosen (e.g.
 * "VM.Standard.E5.Flex-2-24" of "E5 Flexible (AMD EPYC 9J14 Genoa)", 4 vCPU, 24 GB), the regions in
 * their delivery order, and the success message.
 */
async function createNodePool({ browser }, tenant, pool) {
  return test.step(`create node pool ${pool.name} (${pool.cloud})`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const authErrors = watchAuthErrors(page);
    try {
      await test.step('sign in', () => signIn(page, { email: tenant.email, password: tenant.password }));
      await test.step('open Node Pools', () => openMenuPage(page, 'Node Pools'));

      await test.step('+ Add -> Add Node Pool', async () => {
        await page.getByRole('button', { name: /^\+?\s*Add$/ }).first().click();
        await page
          .getByRole('menuitem', { name: 'Add Node Pool' })
          .or(page.getByRole('menu').getByText('Add Node Pool', { exact: true }))
          .first()
          .click();
      });

      // The panel on the right: the block with its title and the Save Node Pool button
      const panel = page
        .locator('div')
        .filter({ has: page.getByText('New Node Pool Configuration', { exact: true }) })
        .filter({ has: page.getByRole('button', { name: 'Save Node Pool' }) })
        .last();
      await expect(panel, 'New Node Pool Configuration panel').toBeVisible({ timeout: 30_000 });

      // Opens a dropdown by its label (or placeholder) and picks an option
      const choose = async (label, placeholder, option) => {
        await panel.getByLabel(label).or(panel.getByPlaceholder(placeholder)).first().click();
        await option.click();
      };

      await test.step(`Node Pool name: ${pool.name}`, () =>
        panel.getByLabel('Node Pool name').or(panel.getByPlaceholder(/my-app/)).first().fill(pool.name)
      );

      await test.step(`Select cloud: ${pool.cloud}`, () =>
        choose('Select cloud', 'Select cloud', page.getByRole('option', { name: pool.cloud, exact: true }))
      );

      await test.step('Compartments: the first one', () =>
        choose('Compartments', 'Select compartment', page.getByRole('option').first())
      );

      await test.step(`Continent: ${pool.continent}`, () =>
        choose('Continent', 'Select continent', page.getByRole('option', { name: pool.continent, exact: true }))
      );

      await test.step('Deployment Region: Select all -> Confirm', async () => {
        await panel.getByLabel('Deployment Region').or(panel.getByPlaceholder('Select Regions')).first().click();
        // The dropdown window with "Select all" (checkbox "Select all deployment zones"; each region
        // also has its own "Select all zones in <region>") and Confirm
        const selectAll = page.getByRole('checkbox', { name: 'Select all deployment zones', exact: true });
        if (!(await selectAll.isChecked())) await selectAll.check();
        await expect(selectAll, 'all regions are selected').toBeChecked();
        await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      });

      // The regions chosen, in their delivery order (buttons "Remove <region> (<name>)")
      const regions = (await panel.getByRole('button', { name: /^Remove / }).evaluateAll((els) =>
        els.map((el) => (el.getAttribute('aria-label') || '').replace(/^Remove /, '').split(' ')[0])
      )).filter(Boolean);
      console.log(`Regions: ${regions.join(', ') || '(not read)'}`);

      await test.step(`Type: ${pool.type}`, async () => {
        const type = panel
          .getByRole('button', { name: pool.type, exact: true })
          .or(panel.getByRole('tab', { name: pool.type, exact: true }))
          .or(panel.getByRole('radio', { name: pool.type, exact: true }))
          .first();
        await type.click();
      });

      const machine = await test.step(`Select Instance Family: the first family, its "${pool.vcpu} vCPU" machine`, async () => {
        // The families (group "Instance configuration") load after cloud, regions and type are
        // chosen: JellyCloud asks the cloud for its machine shapes, so allow time. Each family is a
        // button "<family> ... Select VM"; clicking its "Select VM" opens the family's machines.
        const families = panel.getByRole('group', { name: 'Instance configuration' });
        const firstFamily = families.getByRole('button', { name: /Select VM$/ }).first();
        await expect(firstFamily, 'the instance families are shown').toBeVisible({ timeout: 90_000 });
        const family = (await firstFamily.getByRole('heading').first().innerText().catch(() => '')).trim();
        await firstFamily.getByText('Select VM', { exact: true }).click();

        // The machine: the row with the "<vcpu> vCPU" chip (its label, list item, option or button)
        const chip = families.getByText(new RegExp(`^\\s*${pool.vcpu} vCPU\\s*$`)).first();
        await expect(chip, `a machine with ${pool.vcpu} vCPU in ${family || 'the first family'}`).toBeVisible({ timeout: 30_000 });
        const row = chip
          .locator("xpath=ancestor::*[self::label or self::li or self::button or @role='radio' or @role='option' or @role='button' or @role='menuitemradio'][1]")
          .first();
        await row.click();

        // Chosen: Capacity Type is enabled only once a machine is selected
        await expect(
          panel.getByRole('radio', { name: new RegExp(`^${escapeRegExp(pool.capacity)}`) }),
          'a machine is selected (Capacity Type becomes available)'
        ).toBeEnabled({ timeout: 15_000 });

        // The machine's name: the row's first line that isn't a chip (e.g. "VM.Standard.E5.Flex-2-24"),
        // and its RAM chip (e.g. "24 GB RAM")
        const text = await row.innerText();
        const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
        const machineName = lines.find((l) => !/^\d+(\.\d+)?\s*(vCPU|GB)/.test(l)) || `${pool.vcpu} vCPU`;
        const ram = text.match(/(\d+(?:\.\d+)?)\s*GB RAM/);
        return { machineName, family, vcpu: pool.vcpu, ramGb: ram ? Number(ram[1]) : null };
      });
      console.log(`Machine: ${machine.machineName}${machine.family ? ` (${machine.family})` : ''}`);

      await test.step(`Quota min ${pool.min}, max ${pool.max}, warm nodes ${pool.warm}`, async () => {
        // The labels end with the required mark "*" ("Quota - min instances *"), so the whole name
        // is matched with an optional "*": "Warm nodes" also has an info button "About warm nodes"
        const field = (label) => panel.getByLabel(new RegExp(`^\\s*${escapeRegExp(label)}\\s*\\*?\\s*$`));
        await field('Quota - min instances').fill(pool.min);
        await field('Quota - max instances').fill(pool.max);
        await field('Warm nodes').fill(pool.warm);
      });

      await test.step(`Capacity Type: ${pool.capacity}`, () =>
        panel.getByRole('radio', { name: new RegExp(`^${escapeRegExp(pool.capacity)}`) }).check()
      );

      const { message } = await test.step('Save Node Pool -> Create Node Pool: it worked', async () => {
        const save = panel.getByRole('button', { name: 'Save Node Pool' });
        await expect(save, 'Save Node Pool is enabled once every required field is filled').toBeEnabled();
        await save.click();

        const popup = page.getByRole('dialog').filter({ hasText: 'JellyCloud manages your clusters scaling' });
        await expect(popup, 'popup "JellyCloud manages your clusters scaling"').toBeVisible({ timeout: 15_000 });
        const result = await clickAndCheckSaved(page, popup.getByRole('button', { name: 'Create Node Pool' }), {
          expected: pool.successText,
          what: 'Create Node Pool',
          // The message can take 30 s or more
          messageTimeoutMs: pool.messageWaitSec * 1000,
        });

        await expect(popup, 'the popup is closed').toBeHidden({ timeout: 30_000 });
        await expect(page.getByText('New Node Pool Configuration', { exact: true }), 'the panel is closed').toBeHidden({
          timeout: 30_000,
        });
        if (!result.message) throw new Error('No success message was seen after Create Node Pool');
        return result;
      });

      return { ...machine, regions, message };
    } catch (err) {
      await attachScreenshot(test.info(), page, 'Node Pools page when it failed');
      throw await explainIfSignedOut(page, err, authErrors);
    } finally {
      await context.close();
    }
  });
}

module.exports = { createNodePool };
