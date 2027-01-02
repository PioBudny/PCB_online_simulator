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

test('a window is resized by its edge', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const program = page.getByRole('region', { name: 'Program of A1' });
  const a = (await program.boundingBox())!;
  await page.mouse.move(a.x + 2, a.y + 2);
  await page.mouse.down();
  await page.mouse.move(a.x - 98, a.y - 48, { steps: 4 });
  await page.mouse.up();
  const b = (await program.boundingBox())!;
  expect(Math.round(b.width - a.width)).toBe(100);
  expect(Math.round(b.height - a.height)).toBe(50);
});

test('the program window docks beside the board, keeps what was typed, widens and floats again', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.locator('section.program');
  const code = win.getByRole('textbox', { name: 'Arduino sketch' });
  await code.fill('// not uploaded yet');
  await win.getByRole('button', { name: 'Dock to the side' }).click();
  const panel = page.getByRole('complementary', { name: 'Program' });
  await expect(panel.locator('section.program')).toBeVisible();
  await expect(code).toHaveValue('// not uploaded yet');
  const width = async () => (await panel.boundingBox())!.width;
  await page.waitForTimeout(400); // slides in
  const before = await width();
  await page.getByRole('separator', { name: 'Panel width' }).press('ArrowLeft');
  await expect.poll(width).toBeGreaterThan(before);
  // Nothing is cut off at the side.
  expect(await win.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Hide program' }).click();
  await expect(win).toBeHidden();
  await page.getByRole('button', { name: 'Show program' }).click();
  await expect(code).toHaveValue('// not uploaded yet');
  await win.getByRole('button', { name: 'Make it a window again' }).click();
  await expect(panel).toHaveCount(0);
  await expect(win).toHaveClass(/floating/);
  await expect(code).toHaveValue('// not uploaded yet');
});

test('the Program window moves by its title, and a part window joins it as a tab', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  await addPart(page, 'Resistor');
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const program = page.getByRole('region', { name: 'Program of A1' });
  const title = program.locator('header h2');
  await drag(page, title, 200, 100);
  const moved = (await program.boundingBox())!;
  expect(moved.x).toBeLessThan(300);
  expect(await page.evaluate(() => String(getSelection()))).toBe('');
  // Near the left edge it sticks to it.
  await drag(page, title, 26, 200);
  expect((await program.boundingBox())!.x).toBe(0);

  // A part window, dropped on the title of the Program window, becomes its tab (and stays open).
  await page.locator('[data-part="R1"]').click({ button: 'right' });
  const part = page.locator('.inspector');
  const onto = (await title.boundingBox())!;
  await drag(page, part.locator('header h2'), onto.x + 10, onto.y + 5);
  await expect(part.getByRole('tab')).toHaveCount(2);
  await expect(program).toBeHidden();
  await part.getByRole('tab', { name: /A1/ }).click();
  await expect(program).toBeVisible();
  await expect(part).toBeHidden();

  // A tab pulled away is its own window again.
  await drag(page, program.getByRole('tab', { name: /R1/ }), 900, 300);
  await expect(part).toBeVisible();
  await expect(program).toBeVisible();
  await expect(page.getByRole('tab', { name: /R1/ })).toHaveCount(0);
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
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const program = page.getByRole('region', { name: 'Program of A1' });
  await drag(page, program.locator('header h2'), 300, 150);
  const before = (await program.boundingBox())!;
  await program.getByRole('button', { name: 'Minimize' }).click();
  await expect(program).toBeHidden();

  // A part window that was not pinned stays (minimized) after clicks elsewhere.
  await page.locator('[data-part="R1"]').click({ button: 'right' });
  const part = page.locator('.inspector');
  await part.getByRole('button', { name: 'Minimize' }).click();
  await expect(part).toBeHidden();
  const bars = page.locator('.win-dock button');
  await expect(bars).toHaveCount(2);
  const [a, b] = [(await bars.nth(0).boundingBox())!, (await bars.nth(1).boundingBox())!];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  const stage = (await page.locator('.stage').boundingBox())!;
  const layers = (await page.getByRole('group', { name: 'Layers' }).boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(layers.x); // beside the box of layers, not over it
  expect(stage.y + stage.height - (b.y + b.height)).toBeLessThan(20);

  await page.locator('.stage').click({ position: { x: 20, y: 200 } });
  await bars.filter({ hasText: 'A1' }).click();
  await expect(program).toBeVisible();
  const after = (await program.boundingBox())!;
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
  await bars.filter({ hasText: 'R1' }).click();
  await expect(part).toBeVisible();
  await expect(page.locator('.win-dock')).toHaveCount(0);
});
