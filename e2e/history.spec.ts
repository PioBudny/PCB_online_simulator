// Autosave and version history (File → Version history…).
import { expect, test } from '@playwright/test';
import { addPart, menu } from './helpers';

test('version history: the autosave comes back, and an older version can be opened', async ({ page }) => {
  const part = (id: string) => page.locator(`[data-part="${id}"]`);
  const dialog = page.getByRole('dialog', { name: 'Version history' });
  const rows = dialog.getByRole('listitem');
  await page.goto('/');
  await menu(page, 'File', 'Version history');
  await expect(dialog).toContainText('There are no versions yet');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // A change made just before the page is left is not lost.
  await addPart(page, 'LED');
  await page.goto('about:blank');
  await page.goto('/');
  await expect(part('D1')).toBeVisible();

  // An example that was only looked at is not a version; a changed one is, with how it was opened.
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(part('R1')).toBeVisible();
  await menu(page, 'File', 'Version history');
  await expect(rows).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await addPart(page, 'LED');
  await expect(part('D2')).toBeVisible();
  await menu(page, 'File', 'New (empty)');
  await expect(part('R1')).toBeHidden();
  await menu(page, 'File', 'Version history');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('2 × LED');

  await rows.nth(0).getByRole('button').click();
  await expect(dialog).toBeHidden();
  await expect(part('D2')).toBeVisible();
  await menu(page, 'File', 'Version history');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Open now');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('Control+z');
  await expect(part('R1')).toBeHidden();
});

test('two tabs: each opens its own project again after a reload', async ({ page, context }) => {
  await page.goto('/');
  await addPart(page, 'LED');
  await expect(page.locator('[data-part="D1"]')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await menu(other, 'Circuits', 'Transistor switch');
  await expect(other.locator('[data-part="Q1"]')).toBeVisible();
  await other.reload();
  await expect(other.locator('[data-part="Q1"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-part="D1"]')).toBeVisible();
  await expect(page.locator('[data-part="Q1"]')).toHaveCount(0);
});
