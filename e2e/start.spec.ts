// The first minutes: the steps on an empty board, a track from a pad of a chosen part, double clicks, the "Fix it" button,
// the search of commands and the buttons of the view.
import { expect, test } from '@playwright/test';
import { clickPad, inspector, menu, middle, openDoc, part, tracks } from './helpers';

const R = (id: string, x: number, y: number, resistance = 1000) => ({ id, type: 'resistor', x, y, rot: 0, p: { resistance } });

test('the first steps are ticked off, and an LED lights at their end', async ({ page }) => {
  await openDoc(page, {});
  const card = page.getByRole('region', { name: 'First steps' });
  for (const type of ['battery', 'resistor', 'led']) await card.locator(`[data-first="${type}"]`).click();
  await expect(card.locator('.done')).toHaveCount(2);
  const [r, d] = [await page.locator('[data-part]').nth(1).getAttribute('data-part'), await page.locator('[data-part]').nth(2).getAttribute('data-part')];
  // A click chooses the part, one on its pad begins a track; Select is in the hand again after it.
  await clickPad(page, `${r}.b`);
  await page.waitForTimeout(500);
  await clickPad(page, `${r}.b`);
  await page.mouse.move(...(await middle(page, `${d}.a`)), { steps: 4 });
  await clickPad(page, `${d}.a`);
  await expect(tracks(page)).not.toHaveCount(0);
  await expect(page.locator('[data-tool="select"]')).toHaveAttribute('aria-pressed', 'true');
  // From a pad to the battery it is a wire.
  for (const [pad, end] of [[`${r}.a`, 'pos'], [`${d}.k`, 'neg']]) {
    await page.waitForTimeout(500);
    await clickPad(page, pad);
    await page.waitForTimeout(500);
    await clickPad(page, pad);
    await page.locator(`[data-term$=".${end}"]`).click();
  }
  await expect(card.locator('.done')).toHaveCount(4);
  await card.getByRole('button', { name: 'Close' }).click();
  await menu(page, 'File', 'New (empty)');
  await expect(card).toHaveCount(0);
});

test('a double click opens the window of a part, and the program of a microcontroller', async ({ page }) => {
  await openDoc(page, { parts: [R('R1', 5, 5), { id: 'U1', type: 'pico', x: 12, y: 5, rot: 0, p: {} }] });
  await part(page, 'R1').dblclick();
  await expect(inspector(page)).toContainText('R1');
  await expect(tracks(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await part(page, 'U1').dblclick();
  await expect(page.getByRole('region', { name: 'Program of U1' })).toBeVisible();
});

test('a problem is put right by its button', async ({ page }) => {
  await openDoc(page, { parts: [R('R1', -2, 5)] });
  await page.getByRole('button', { name: 'Problems' }).click();
  await page.locator('[data-mend="inside"]').click();
  await expect(page.locator('[data-mend="inside"]')).toHaveCount(0);
  const board = (await page.locator('[data-board]').boundingBox())!, at = (await part(page, 'R1').boundingBox())!;
  expect(at.x).toBeGreaterThanOrEqual(board.x - 1);
});

test('Ctrl+K finds a command; the view is made larger and fitted again', async ({ page }) => {
  await openDoc(page, { parts: [R('R1', 5, 5)] });
  await expect(part(page, 'R1')).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.locator('[data-palette]').fill('impedance');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Track impedance' })).toBeVisible();
  await page.keyboard.press('Escape');
  const level = page.locator('[data-zoom="level"]');
  await expect(level).toHaveText('100%');
  await page.locator('[data-zoom="in"]').click();
  await expect(level).toHaveText('130%');
  await page.keyboard.press('Home');
  await expect(level).toHaveText('100%');
  await expect(page.locator('[data-undo]')).toBeDisabled();
});

test('the interface grows on screens bigger than full HD, and only there', async ({ page }) => {
  await page.goto('/');
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  for (const [width, height, px] of [[1920, 1080, 16], [2560, 1080, 18.2], [2560, 1440, 21.3]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(size).toBeCloseTo(px, 1);
  }
});
