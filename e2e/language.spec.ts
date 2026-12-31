// The language switch in Options, and a browser set to another language.
import { expect, test } from '@playwright/test';
import { LANGS } from '../src/lib/i18n';
import { menu } from './helpers';

test('Options switch the interface to Polish and back, and the choice is kept', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Options', 'Options…');
  await page.getByRole('dialog').getByLabel('Language').selectOption('pl');
  await expect(page.getByRole('dialog', { name: 'Opcje' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
  await page.reload();
  const panel = page.getByRole('complementary', { name: 'Elementy' });
  await panel.getByRole('button', { name: 'Rezystor', exact: true }).click();
  await panel.getByRole('button', { name: 'LED', exact: true }).click();
  await page.locator('button[title^="Problemy"]').first().click();
  await expect(page.getByText(/układ nie ma zasilania/)).toBeVisible();
  await page.getByRole('navigation', { name: 'Menu główne' }).getByRole('button', { name: 'Opcje', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Opcje…' }).click();
  await page.getByRole('dialog').getByLabel('Język / Language').selectOption('en');
  await expect(page.getByRole('dialog', { name: 'Options' })).toBeVisible();
});

test.describe('a Polish browser', () => {
  test.use({ locale: 'pl-PL' });
  test('starts in Polish', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('navigation', { name: 'Menu główne' })).toBeVisible();
  });
});

test('every language of the list can be chosen, and is there after a reload', async ({ page }) => {
  const HELP = { en: 'Help', de: 'Hilfe', es: 'Ayuda', fr: 'Aide', it: 'Aiuto', pl: 'Pomoc' };
  await page.goto('/');
  await menu(page, 'Options', 'Options…');
  for (const [lang] of LANGS) {
    await page.getByRole('dialog').locator('select:has(option[value="pl"])').selectOption(lang);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('navigation').getByRole('button', { name: HELP[lang], exact: true, includeHidden: true })).toBeVisible();
  }
  await page.getByRole('dialog').locator('select:has(option[value="pl"])').selectOption('fr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.reload();
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Aide', exact: true })).toBeVisible();
});

test('the language is also chosen at the right end of the menu bar', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Language' }).click();
  await page.getByRole('navigation').getByRole('button', { name: 'Polski' }).click();
  await expect(page.getByRole('navigation', { name: 'Menu główne' })).toBeVisible();
});

test('a long group of the Circuits menu stays inside a low window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 500 });
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Circuits', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Buses/ }).hover();
  const box = (await page.locator('.flyout').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(500);
  expect(box.x + box.width).toBeLessThanOrEqual(1024);
});
