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
  await expect(part('led1')).toBeVisible();

  // An example that was only looked at is not a version; a changed one is, with how it was opened.
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(part('d')).toBeVisible();
  await menu(page, 'File', 'Version history');
  await expect(rows).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await addPart(page, 'LED');
  await expect(part('led1')).toBeVisible();
  await menu(page, 'File', 'New (empty board)');
  await expect(part('d')).toBeHidden();
  await menu(page, 'File', 'Version history');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('2 × LED');

  await rows.nth(0).getByRole('button').click();
  await expect(dialog).toBeHidden();
  await expect(part('led1')).toBeVisible();
  await menu(page, 'File', 'Version history');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Open now');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('Control+z');
  await expect(part('d')).toBeHidden();
});

test('a page loaded again before its link has followed the last change keeps the change', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/#./);
  await page.evaluate(() => (history.replaceState = () => {})); // (the link stays behind)
  await addPart(page, 'LED');
  await expect(page.locator('[data-part="led1"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-part="led1"]')).toBeVisible();
});
