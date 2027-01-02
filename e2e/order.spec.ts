// Ordering: numbers to buy by, versions of the board, the summary for the maker's page, the clickable assembly page.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { menu } from './helpers';

test('part numbers and a version without the LED go from the table into the files', async ({ page, context }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await menu(page, 'Edit', 'Table of parts');
  const table = page.getByRole('dialog', { name: 'Table of parts' });
  const lcsc = table.getByLabel('LCSC number of R1');
  await lcsc.fill('nonsense');
  await lcsc.press('Enter');
  await expect(table.getByRole('alert')).toContainText('C25804');
  await lcsc.fill('https://www.lcsc.com/product-detail/C25804.html');
  await lcsc.press('Enter');
  await expect(lcsc).toHaveValue('C25804');
  await table.locator('[data-version-new]').click();
  await table.locator('[data-row^="D"], [data-row^="LED"]').first().getByRole('checkbox', { name: /on the board/ }).uncheck();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/table.png` });
  await table.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.part.unfitted')).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/unfitted.png` });

  await menu(page, 'File', 'Files for production');
  const fab = page.getByRole('dialog', { name: 'Files for production' });
  await expect(fab.locator('[data-order]')).toContainText('1.6 mm');
  await expect(fab).toContainText('no LCSC number');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fab.png` });
  const saved = page.waitForEvent('download');
  await fab.locator('[data-fab$="assembly.html"]').click();
  const html = readFileSync(await (await saved).path(), 'utf8');
  const tab = await context.newPage();
  await tab.route('http://assembly.test/', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await tab.goto('http://assembly.test/');
  await expect(tab.locator('.part.none')).toHaveCount(1);
  await tab.locator('.part[data-ref="R1"]').click();
  await expect(tab.locator('tbody tr.on')).toContainText('C25804');
  await tab.locator('tbody tr.on input').check();
  if (process.env.SHOTS) await tab.screenshot({ path: `${process.env.SHOTS}/ibom.png` });
  await tab.reload();
  await expect(tab.locator('tbody input:checked')).toHaveCount(1);
});
