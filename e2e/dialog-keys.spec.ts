// Keys pressed while a window is open act on that window only, never on the circuit under it.
import { test, expect } from '@playwright/test';
import { addPart, menu } from './helpers';

for (const [top, item, title] of [
  ['File', 'Bill of materials', 'Bill of materials'],
  ['File', 'Version history', 'Version history'],
  ['File', 'Save…', 'Save'],
  ['Options', 'Offline version', 'Offline version'],
  ['Options', 'Options…', 'Options'],
  ['Help', 'How to use', 'How to use'],
])
  test(`Delete leaves the selected part alone while the window “${title}” is open`, async ({ page }) => {
    await page.goto('/');
    await addPart(page, 'Resistor'); // a new part is selected
    const part = page.locator('[data-part]');
    await expect(part).toBeVisible();
    await menu(page, top, item);
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).focus(); // not in a text field, where Delete edits the text
    await page.keyboard.press('Delete');
    await page.keyboard.press('r');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(part).toBeVisible();
    // Closed: the part is still selected and the keys work again.
    await page.keyboard.press('Delete');
    await expect(part).toHaveCount(0);
  });
