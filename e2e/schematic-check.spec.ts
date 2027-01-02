// The schematic opened from KiCad's file, its check, pins marked as not connected, and changes carried from the board.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { menu, openDoc, part } from './helpers';

const sch = { parts: [{ id: 'V1', type: 'battery', x: 0, y: 0, rot: 0, p: {} }, { id: 'R1', type: 'resistor', x: 0, y: 0, rot: 0, p: { resistance: 470 } }, { id: 'R2', type: 'resistor', x: 0, y: 0, rot: 0, p: { resistance: 1000 } }], wires: [],
  sch: { at: { V1: { x: 4, y: 8, rot: 0 }, R1: { x: 14, y: 4, rot: 0 }, R2: { x: 24, y: 4, rot: 0 } }, wires: [['V1.pos', 'R1.a'], ['R1.b', 'V1.neg'], ['R1.b', 'R2.a']], power: [] } };
const pin = (page: import('@playwright/test').Page, ref: string) => page.locator(`[data-pin="${ref}"]`);

test('a forgotten pin is told about; the mark takes the message away, and a click brings it back', async ({ page }) => {
  await openDoc(page, {}, { sch } as never);
  await page.getByRole('tab', { name: 'Schematic' }).click();
  await page.locator('.problems .count').click();
  await expect(page.locator('.problems')).toContainText('R2: pin');
  await page.locator('[data-mend="nc"]').click();
  await expect(page.locator('[data-nc="R2.b"]')).toHaveCount(1);
  await page.locator('[data-mark-nc]').click();
  await pin(page, 'R2.b').click({ force: true });
  await expect(page.locator('[data-nc]')).toHaveCount(0);
  await pin(page, 'R2.b').click({ force: true });
  await expect(page.locator('[data-nc="R2.b"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-mark-nc]')).toHaveAttribute('aria-pressed', 'false');
});

test('a schematic written for KiCad is opened again with its parts and values', async ({ page }) => {
  await openDoc(page, {}, { sch } as never);
  const [file] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export a KiCad project')]);
  const zip = (await file.path())!;
  await openDoc(page, {});
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(page, 'File', 'Import board or schematic')]);
  await chooser.setFiles({ name: 'project.zip', mimeType: 'application/zip', buffer: readFileSync(zip) });
  await expect(page.locator('[data-sch-report]')).toContainText('3 of 3 parts');
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await page.getByRole('tab', { name: 'Schematic' }).click();
  await expect(page.getByRole('application', { name: 'Schematic' })).toContainText('470 Ω');
});

test('what changed on the board is carried back to the schematic', async ({ page }) => {
  await openDoc(page, { parts: [{ id: 'R1', type: 'resistor', x: 4, y: 4, rot: 0, p: { resistance: 330 } }, { id: 'R5', type: 'resistor', x: 4, y: 8, rot: 0, p: { resistance: 220 } }], pcb: { w: 24, h: 16, corner: 0, layers: 2, tracks: [], vias: [], zones: [], nets: [{ id: 'n1', name: 'A', pins: ['R1.a', 'R5.a'] }] } } as never, { sch } as never);
  await menu(page, 'Board', 'Schematic and board');
  await page.locator('[data-back]').check();
  await expect(page.locator('[data-route]')).toHaveCount(0);
  await page.locator('[data-carry]').click();
  await expect(page.getByRole('application', { name: 'Schematic' })).toContainText('330 Ω');
  await expect(page.locator('[data-sym="R5"]')).toHaveCount(1);
  await expect(page.locator('[data-sym="V1"]')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-sym="R5"]')).toHaveCount(0);
  await expect(part(page, 'R5')).toHaveCount(0);
});
