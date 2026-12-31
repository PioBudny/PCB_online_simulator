// What the page opens with: a working example on the first visit, the visitor's own board after that.
import { expect, test } from '@playwright/test';
import { menu } from './helpers';

test.use({ storageState: { cookies: [], origins: [] } });

test('the first visit starts with a blinking LED; an emptied board stays empty', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-part="U1"]')).toBeVisible();
  await expect(page.locator('[data-part="RV1"]')).toBeVisible();
  await menu(page, 'File', 'New (empty)');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  await page.goto('about:blank');
  await page.goto('/');
  await expect(page.locator('[data-board]')).toBeVisible();
  await expect(page.locator('[data-part]')).toHaveCount(0);
});
