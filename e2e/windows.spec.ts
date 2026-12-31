import { expect, test, type Locator, type Page } from '@playwright/test';
import { addPart } from './helpers';

// Windows that pop up: dragged by their titles, joined into tabs.
async function drag(page: Page, handle: Locator, x: number, y: number) {
  const r = (await handle.boundingBox())!;
  await page.mouse.move(r.x + 20, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
}

test('the Program window moves by its title, and a part window joins it as a tab', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  await addPart(page, 'Resistor');
  await page.locator('[data-part="pico1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const program = page.getByRole('region', { name: 'Program of pico1' });
  const title = program.locator('header h2');
  await drag(page, title, 200, 100);
  const moved = (await program.boundingBox())!;
  expect(moved.x).toBeLessThan(300);
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  // Near the left edge it sticks to it.
  await drag(page, title, 26, 200);
  expect((await program.boundingBox())!.x).toBe(0);

  // A part window, dropped on the title of the Program window, becomes its tab (and stays open).
  await page.locator('[data-part="resistor1"]').click({ button: 'right' });
  const part = page.locator('.inspector');
  const onto = (await title.boundingBox())!;
  await drag(page, part.locator('header h2'), onto.x + 10, onto.y + 5);
  await expect(part.getByRole('tab')).toHaveCount(2);
  await expect(program).toBeHidden();
  await part.getByRole('tab', { name: /pico1/ }).click();
  await expect(program).toBeVisible();
  await expect(part).toBeHidden();

  // A tab pulled away is its own window again.
  await drag(page, program.getByRole('tab', { name: /resistor1/ }), 900, 300);
  await expect(part).toBeVisible();
  await expect(program).toBeVisible();
  await expect(page.getByRole('tab', { name: /resistor1/ })).toHaveCount(0);
});

test('a dialog moves by its title', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Options…' }).click();
  const dialog = page.getByRole('dialog');
  const before = (await dialog.boundingBox())!;
  await drag(page, dialog.locator('header h2'), before.x + 300, before.y + 60);
  expect((await dialog.boundingBox())!.x).toBeGreaterThan(before.x + 100);
});

test('minimized windows become bars in the bottom right corner and come back where they were', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  await addPart(page, 'Resistor');
  await page.locator('[data-part="pico1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const program = page.getByRole('region', { name: 'Program of pico1' });
  await drag(page, program.locator('header h2'), 300, 150);
  const before = (await program.boundingBox())!;
  await program.getByRole('button', { name: 'Minimize' }).click();
  await expect(program).toBeHidden();

  // A part window that was not pinned stays (minimized) after clicks elsewhere.
  await page.locator('[data-part="resistor1"]').click({ button: 'right' });
  const part = page.locator('.inspector');
  await part.getByRole('button', { name: 'Minimize' }).click();
  await expect(part).toBeHidden();
  const bars = page.locator('.win-dock button');
  await expect(bars).toHaveCount(2);
  const [a, b] = [(await bars.nth(0).boundingBox())!, (await bars.nth(1).boundingBox())!];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  const stage = (await page.locator('.stage').boundingBox())!;
  expect(stage.x + stage.width - (b.x + b.width)).toBeLessThan(20);
  expect(stage.y + stage.height - (b.y + b.height)).toBeLessThan(20);

  await page.locator('.stage').click({ position: { x: 20, y: 200 } });
  await bars.filter({ hasText: 'pico1' }).click();
  await expect(program).toBeVisible();
  const after = (await program.boundingBox())!;
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
  await bars.filter({ hasText: 'resistor1' }).click();
  await expect(part).toBeVisible();
  await expect(page.locator('.win-dock')).toHaveCount(0);
});
