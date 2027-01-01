// Comfortable editing: copies, many things changed at once, the table of parts, names, corners of wires, labels on the mouse.
import { expect, test, type Page } from '@playwright/test';
import { at, clickAt, inspector, menu, openDoc, part, tracks } from './helpers';

const R = (id: string, x: number, y: number, fp?: string) => ({ id, type: 'resistor', x, y, rot: 0, p: { resistance: 1000 }, ...(fp && { fp }) });
const sym = (page: Page, id: string) => page.locator(`[data-sym="${id}"]`);
const sch = { parts: [R('R1', 0, 0), R('R2', 0, 0)], wires: [], sch: { at: { R1: { x: 0, y: 0, rot: 0 }, R2: { x: 10, y: 6, rot: 0 } }, power: [], wires: [] as string[][] } };
/** Where a point of the schematic is on the screen. */
const spot = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const p = new DOMPoint(x, y).matrixTransform(document.querySelector<SVGSVGElement>('svg[aria-label="Schematic"]')!.getScreenCTM()!);
  return [p.x, p.y] as [number, number];
}, [x, y]);
const openSch = async (page: Page, s: typeof sch = sch, pcb: object = {}) => {
  await openDoc(page, pcb, { sch: s as never });
  await expect(page.locator('[data-board]')).toBeVisible();
  await page.keyboard.press('1');
  await expect(sym(page, 'R1')).toBeVisible();
};

test('the schematic: copies hang on the mouse, a label joins what it is put on and asks for its name', async ({ page }) => {
  await openSch(page);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await page.mouse.move(...(await spot(page, 8, 12)));
  await page.keyboard.press('Control+v');
  await expect(sym(page, 'R4')).toBeVisible();
  // Esc takes the copy away, a click puts it down.
  await page.keyboard.press('Escape');
  await expect(sym(page, 'R4')).toHaveCount(0);
  await page.keyboard.press('Control+v');
  await page.mouse.move(...(await spot(page, 9, 14)), { steps: 3 });
  await page.mouse.click(...(await spot(page, 9, 14)));
  await expect(page.locator('[data-sym]')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '↑ Label' }).click();
  const pin = (await page.locator('[data-pin="R1.a"]').boundingBox())!;
  await page.mouse.move(pin.x + 60, pin.y + 40, { steps: 2 });
  await page.mouse.click(pin.x + pin.width / 2, pin.y + pin.height / 2);
  await page.locator('[data-sheet-name]').fill('3V3');
  await page.keyboard.press('Enter');
  await expect(page.locator('.caption, .center').filter({ hasText: '3V3' })).toHaveCount(1);
  await expect(page.locator('[data-pin="R1.a"]')).not.toHaveClass(/open/);
});

test('a wire is drawn with corners, bent and made straight again', async ({ page }) => {
  await openSch(page);
  await page.locator('[data-pin="R1.b"]').click();
  await page.mouse.click(...(await spot(page, 7, 9)));
  await page.locator('[data-pin="R2.a"]').click();
  const wire = page.locator('[data-branch]');
  await expect(wire).toHaveCount(1);
  expect(await wire.getAttribute('points')).toMatch(/\b7,9\b|,9 /);
  // Chosen with a click: its corner can be dragged.
  const on = async () => { const [x, y] = await spot(page, 7, 9); await page.mouse.click(x, y); };
  await on();
  const corner = page.locator('[data-bend]');
  await expect(corner).toHaveCount(1);
  const b = (await corner.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(...(await spot(page, 7, 11)), { steps: 4 });
  await page.mouse.up();
  await expect(wire).toHaveAttribute('points', /,11/);
  await corner.dblclick();
  await expect(corner).toHaveCount(0);
  await expect(wire).not.toHaveAttribute('points', /,11/);
});

test('the board: a piece copied with its tracks, and one size for all chosen parts', async ({ page }) => {
  await openDoc(page, { parts: [R('R1', 4, 4, '0805'), R('R2', 9, 4, '0805')], pcb: { w: 24, h: 16, layers: 2, tracks: [{ id: 't1', layer: 'F', w: 0.1, a: { x: 4, y: 4 }, b: { x: 9, y: 4 } }], vias: [], zones: [], nets: [], rules: {} } as never });
  await expect(part(page, 'R2')).toBeVisible();
  await page.keyboard.press('Control+a');
  await page.mouse.move(...(await at(page, 7, 9)));
  await page.keyboard.press('Control+d');
  await page.mouse.move(...(await at(page, 7, 11)), { steps: 3 });
  await clickAt(page, 7, 11);
  await expect(part(page, 'R4')).toBeVisible();
  await expect(tracks(page)).toHaveCount(2);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Enter');
  await page.locator('[data-all="resistor.resistance"]').fill('4k7');
  await page.keyboard.press('Tab');
  await page.locator('[data-all-case]').selectOption('1206');
  await page.locator('[data-kind="Tracks"]').uncheck();
  await expect(inspector(page).getByRole('heading', { name: '4 selected' })).toBeVisible();
  await page.keyboard.press('Escape');
  await menu(page, 'Edit', 'Table of parts');
  const row = page.locator('[data-row="R3"]');
  await expect(row.getByLabel('Value of R3')).toHaveValue('4.7 kΩ');
  await expect(row.getByLabel('Case of R3')).toHaveValue('1206');
  // A change in a ticked row goes to the other ticked ones.
  for (const id of ['R1', 'R2']) await page.getByLabel(`Tick ${id}`, { exact: true }).check();
  await page.getByLabel('Value of R1').fill('10k');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Value of R2')).toHaveValue('10 kΩ');
  await expect(page.getByLabel('Value of R3')).toHaveValue('4.7 kΩ');
  await page.getByLabel('Name of R4').fill('R1');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('alert').filter({ hasText: 'There is a R1 already.' })).toBeVisible();
  await page.getByLabel('Name of R4').fill('R20');
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-row="R20"]')).toBeVisible();
  await page.locator('[data-table-number]').click();
  await expect(page.locator('[data-row="R4"]')).toBeVisible();
});

test('only the ticked differences are carried over to the board', async ({ page }) => {
  await openSch(page, { ...sch, sch: { ...sch.sch, wires: [['R1.b', 'R2.a']] } });
  await menu(page, 'Board', 'Schematic and board');
  await page.locator('[data-tick="missing:R2"]').uncheck();
  await page.locator('[data-carry]').click();
  await expect(part(page, 'R1')).toBeVisible();
  await expect(part(page, 'R2')).toHaveCount(0);
});
