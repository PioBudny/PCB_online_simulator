// Designing a board: texts, outline and openings, changed pads, net classes, files for production, the schematic carried over.
import { test, expect, type Page } from '@playwright/test';
import { clickAt, inspector, menu, openDoc, part, tracks } from './helpers';

const rules = { track: 0.25, power: 0.5, min: 0.2, clear: 0.2, via: 0.8, drill: 0.4, ring: 0.15, edge: 0.5, holes: 0.25 };
const pcb = { w: 20, h: 16, layers: 2, tracks: [], vias: [], zones: [], nets: [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }], rules };
const parts = [
  { id: 'R1', type: 'resistor', x: 3, y: 4, rot: 0, p: { resistance: 330 }, fp: '1206' },
  { id: 'R2', type: 'resistor', x: 10, y: 4, rot: 0, p: { resistance: 330 }, fp: '1206' },
];
const board = (page: Page, more: object = {}) => openDoc(page, { parts, pcb: { ...pcb, ...more } } as never);

test('a text is written on the board and a hole and a cut-out are made', async ({ page }) => {
  await board(page);
  await page.keyboard.press('t');
  await clickAt(page, 5, 11);
  await page.locator('[data-board-text]').fill('Test 1');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-text]')).not.toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('o');
  await page.locator('[data-shape]').selectOption('hole');
  await clickAt(page, 15, 12);
  await expect(page.locator('[data-cut]')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-cut]')).toHaveCount(0);
});

test('a pad gets another size and is put back', async ({ page }) => {
  await board(page);
  await part(page, 'R1').click({ button: 'right' });
  await inspector(page).getByRole('button', { name: 'Pads…' }).click();
  await page.locator('[data-pad-number="1"]').click();
  await page.locator('[data-pad-shape]').selectOption({ index: 1 });
  await expect(page.locator('[data-pads-reset]')).toBeVisible();
  await page.locator('[data-pads-reset]').click();
  await expect(page.locator('[data-pads-reset]')).toHaveCount(0);
});

test('files for production are listed and downloaded as one ZIP', async ({ page }) => {
  await board(page, { nets: [] });
  await menu(page, 'File', 'Files for production');
  await expect(page.locator('[data-fab]')).toHaveCount(13);
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-fab-all]').click()]);
  expect(d.suggestedFilename()).toMatch(/-gerber\.zip$/);
});

test('the schematic is compared with the board and carried over', async ({ page }) => {
  await openDoc(page, { parts, pcb: { ...pcb, nets: [] } } as never, {
    sch: { parts: [{ id: 'R1', type: 'resistor', x: 0, y: 0, rot: 0, p: { resistance: 470 } }, { id: 'D1', type: 'led', x: 0, y: 0, rot: 0, p: { color: 'red' } }], wires: [],
      sch: { pos: { R1: { x: 4, y: 4, rot: 0 }, D1: { x: 12, y: 4, rot: 0 } }, wires: [['R1.b', 'D1.a']], power: [] } },
  } as never);
  await menu(page, 'Board', 'Schematic and board');
  await expect(page.locator('[data-diff="missing"]')).toHaveText(/D1/);
  await expect(page.locator('[data-diff="value"]')).toHaveText(/470/);
  await expect(page.locator('[data-diff="extra"]')).toHaveText(/R2/);
  await page.locator('[data-remove]').check();
  await page.locator('[data-route]').check();
  await page.locator('[data-carry]').click();
  await expect(part(page, 'D1')).toBeVisible();
  await expect(part(page, 'R2')).toHaveCount(0);
  await expect(tracks(page)).not.toHaveCount(0);
  await menu(page, 'Board', 'Schematic and board');
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('has the parts');
});
