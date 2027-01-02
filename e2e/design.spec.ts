// Designing a board: texts, outline and openings, changed pads, net classes, files for production, the schematic carried over.
import { readFileSync } from 'fs';
import { test, expect, type Page } from '@playwright/test';
import { at, clickAt, clickPad, inspector, menu, middle, openDoc, part, tracks, vias } from './helpers';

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
  await expect(page.locator('[data-fab]')).toHaveCount(17);
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-fab-all]').click()]);
  expect(d.suggestedFilename()).toMatch(/-gerber\.zip$/);
});

test('the project is downloaded for KiCad as one ZIP', async ({ page }) => {
  await board(page, { nets: [] });
  const [d] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export a KiCad project')]);
  expect(d.suggestedFilename()).toMatch(/-kicad\.zip$/);
  expect(readFileSync(await d.path()).toString('latin1')).toContain('.kicad_pcb');
});

test('the board is downloaded as solids for mechanical programs', async ({ page }) => {
  await board(page, { nets: [] });
  await menu(page, 'File', 'Export a 3D model (STEP)');
  await page.locator('[data-step-copper]').check();
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('[data-step-save]').click()]);
  expect(d.suggestedFilename()).toMatch(/\.step$/);
  const text = readFileSync(await d.path(), 'utf8');
  for (const name of ['PCB', 'Copper top', 'R1']) expect(text).toContain(`,'${name}',`);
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

const pair = { ...pcb, w: 32, h: 20, nets: [{ id: 'n1', name: 'D+', pins: ['J1.1', 'J2.1'] }, { id: 'n2', name: 'D-', pins: ['J1.2', 'J2.2'] }] };
const pins = [{ id: 'J1', type: 'header2', x: 4, y: 4, rot: 0, p: {} }, { id: 'J2', type: 'header2', x: 24, y: 15, rot: 0, p: {} }];

test('a differential pair is drawn at once and its shorter track made as long as the other', async ({ page }) => {
  await openDoc(page, { parts: pins, pcb: pair } as never);
  await page.keyboard.press('d');
  await clickPad(page, 'J1.1');
  await clickAt(page, 14, 7);
  await expect(tracks(page)).toHaveCount(0);
  await page.keyboard.press('v');
  const to = await middle(page, 'J2.2');
  await page.mouse.move(to[0] - 5, to[1]);
  await page.mouse.move(...to);
  await page.mouse.click(...to);
  await expect(page.locator('[data-layer="F"] [data-track]')).not.toHaveCount(0);
  await expect(page.locator('.left')).toHaveText('all laid');
  // The net that is shorter.
  await page.keyboard.press('u');
  await page.locator('[data-lengths]').click();
  const off = (n: string) => page.locator(`[data-length-of="${n}"] td`).last().innerText();
  const short = (await off('D+')).startsWith('−') ? 'D+' : 'D-';
  await page.keyboard.press('Escape');
  const mid = await page.locator('[data-track]').evaluateAll((l, name) => {
    const best = l.map((e) => e as unknown as SVGLineElement).filter((e) => (e.getAttribute('data-net') ?? '') === name).sort((a, b) => b.getTotalLength() - a.getTotalLength())[0];
    const p = best.getPointAtLength(best.getTotalLength() / 2), q = new DOMPoint(p.x, p.y).matrixTransform(best.getScreenCTM()!);
    return [q.x, q.y] as [number, number];
  }, short);
  await page.mouse.move(...mid);
  await expect(page.locator('[data-length]')).toContainText(short);
  await page.mouse.click(...mid);
  await page.locator('[data-lengths]').click();
  await expect.poll(async () => Math.abs(parseFloat((await off('D+')).replace('−', '-')))).toBeLessThan(0.03);
});

test('the impedance window finds a width and gives it to the board', async ({ page }) => {
  await board(page, { layers: 4 });
  await menu(page, 'Board', 'Track impedance');
  await page.locator('[data-z-find]').click();
  await expect(page.locator('[data-z]')).toHaveAttribute('data-z', /^(49\.9|50\.0|50\.1)$/);
  const w = await page.locator('[data-z-width]').inputValue();
  expect(+w).toBeGreaterThan(0.3);
  await page.locator('[data-z-use]').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('x');
  await expect(page.locator('.status select').first()).toHaveValue(w);
  await menu(page, 'Board', 'Track impedance');
  await page.locator('[data-z-kind]').selectOption('pair');
  await page.locator('[data-z-find]').click();
  await expect(page.locator('[data-z]')).toHaveAttribute('data-z', /^(99\.[89]|100\.[012])$/);
});

test('maps of temperature and of the voltage lost along a net', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Seconds counted from a watch crystal');
  await expect(part(page, 'U1')).toBeVisible();
  await page.keyboard.press('h');
  await expect(page.locator('[data-map="heat"] image')).toHaveCount(1);
  await page.locator('[data-ambient]').fill('60');
  await expect(page.locator('[data-hottest]')).toHaveText(/(6[2-9]|[78]\d) °C/);
  await page.keyboard.press('Escape');
  await page.locator('[data-ambient]').blur();
  await page.keyboard.press('j');
  await expect(page.locator('[data-map="drop"] image').first()).toBeAttached();
  await expect(page.locator('[data-drop]')).toHaveText(/µV|mV/);
  await page.locator('[data-drop-net]').selectOption({ label: 'VCC' });
  await expect(page.locator('[data-drop]')).toHaveText(/µV|mV/);
  await page.keyboard.press('Escape');
  await page.locator('[data-drop-net]').blur();
  await page.keyboard.press('y');
  await expect(page.locator('[data-map="density"] line').first()).toBeAttached();
  await expect(page.locator('[data-density]')).toHaveText(/^[\d.]+ A\/mm²$/);
});

test('ground vias along the edge, guard tracks beside a track, hints against interference', async ({ page }) => {
  const whole = [{ x: 0, y: 0 }, { x: 32, y: 0 }, { x: 32, y: 20 }, { x: 0, y: 20 }], net = 'n2';
  await openDoc(page, { parts: pins, pcb: {
    ...pair, nets: [{ id: 'n1', name: 'CLK', pins: ['J1.1', 'J2.1'] }, { id: 'n2', name: 'GND', pins: ['J1.2', 'J2.2'], cls: 'power' }],
    tracks: [{ id: 't1', layer: 'F', w: 0.1, a: { x: 4, y: 4 }, b: { x: 4, y: 9 } }, { id: 't2', layer: 'F', w: 0.1, a: { x: 4, y: 9 }, b: { x: 24, y: 9 } }, { id: 't3', layer: 'F', w: 0.1, a: { x: 24, y: 9 }, b: { x: 24, y: 15 } }],
    zones: [{ id: 'z1', layer: 'F', net, pts: whole }, { id: 'z2', layer: 'B', net, pts: [{ x: 0, y: 0 }, { x: 14, y: 0 }, { x: 14, y: 20 }, { x: 0, y: 20 }] }],
  } } as never);
  await menu(page, 'Board', 'Interference');
  await expect(page.locator('[data-emc="gap"]')).toHaveCount(1);
  await expect(page.locator('[data-emc-hint="gap"]')).toContainText('CLK');
  await page.locator('[data-stitch="edge"]').click();
  await expect.poll(() => vias(page).count()).toBeGreaterThan(10);
  const before = await vias(page).count();
  await page.keyboard.press('Escape');
  await clickAt(page, 9, 9, { button: 'right' });
  await page.locator('[data-guard]').click();
  await expect.poll(() => tracks(page).count()).toBeGreaterThan(4);
  expect(await vias(page).count()).toBeGreaterThan(before);
});

test('a grid of vias over a rectangle, in a copper area and off again', async ({ page }) => {
  const whole = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 16 }, { x: 0, y: 16 }], nets = [{ id: 'n1', name: 'GND', pins: ['R1.a', 'R2.b'] }];
  await board(page, { nets, zones: [{ id: 'z1', layer: 'F', net: 'n1', pts: whole }, { id: 'z2', layer: 'B', net: 'n1', pts: whole }] });
  await page.keyboard.press('i');
  await page.locator('[data-via-mode]').selectOption('grid');
  await page.locator('[data-grid-x]').selectOption('2.54');
  await page.locator('[data-grid-y]').selectOption('2.54');
  await clickAt(page, 5, 8);
  await page.mouse.move(...(await at(page, 10, 12)));
  await expect(page.locator('.new-via')).toHaveCount(20);
  await expect(vias(page)).toHaveCount(0);
  await clickAt(page, 10, 12);
  await expect(vias(page)).toHaveCount(20);
  // The whole area from its window: the first grid goes, and comes back with Ctrl+Z.
  await page.keyboard.press('Escape');
  await clickAt(page, 15, 14, { button: 'right' });
  await page.locator('[data-zone-grid]').click();
  await expect.poll(() => vias(page).count()).toBeGreaterThan(200);
  await page.locator('[data-zone-grid-off]').click();
  await expect(vias(page)).toHaveCount(0);
});

test('constraints and DRC: a finding is accepted and counts again, a check is switched off, classes keep apart', async ({ page }) => {
  await board(page, { tracks: [{ id: 't1', layer: 'F', w: 0.04, a: { x: 4, y: 10 }, b: { x: 9, y: 10 } }] });
  await menu(page, 'Board', 'Constraints and DRC');
  const thin = page.locator('[data-group="width"]');
  await expect(thin).toContainText('mm wide: the least is');
  await expect(page.locator('[data-group="dangling"]')).toHaveCount(1);
  await thin.locator('[data-finding]').click();
  await expect(page.locator('[data-group="width"]')).toBeVisible();
  await thin.getByRole('button', { name: 'Accept' }).click();
  await expect(thin).toHaveCount(0);
  await expect(page.locator('[data-group="waived"]')).toContainText('mm wide');
  await page.locator('[data-group="waived"]').getByRole('button', { name: 'Count it again' }).click();
  await expect(thin).toHaveCount(1);
  await page.locator('[data-rules-tab="rules"]').click();
  await page.locator('[data-check="dangling"]').selectOption('off');
  await page.locator('[data-rules-tab="errors"]').click();
  await expect(page.locator('[data-group="dangling"]')).toHaveCount(0);
  await page.locator('[data-rules-tab="classes"]').click();
  await page.locator('[data-add-between]').click();
  await expect(page.locator('[data-between="|power"]').getByRole('textbox')).toHaveValue('0.4');
  await page.locator('[data-class="power"]').getByRole('textbox', { name: 'Longest net' }).fill('20');
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-class="power"]').getByRole('textbox', { name: 'Longest net' })).toHaveValue('20');
});

test('field lines: magnetic and electric, at another height, and from below', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(part(page, 'R1')).toBeVisible();
  await page.keyboard.press('q');
  const field = page.locator('[data-field]'), size = async () => +(await field.getAttribute('data-field'))!;
  await expect(page.locator('[data-map="magnetic"]')).not.toHaveAttribute('data-lines', '0');
  await expect(field).toHaveText(/µT/);
  const near = await size();
  await page.locator('[data-field-height]').selectOption('5');
  await expect.poll(size).toBeLessThan(near / 3);
  await page.locator('[data-field-kind]').selectOption('electric');
  await expect(page.locator('[data-map="electric"]')).not.toHaveAttribute('data-lines', '0');
  await expect(field).toHaveText(/V\/m/);
  await page.locator('[data-field-kind]').blur();
  await page.keyboard.press('Shift+F');
  await expect(page.locator('[data-map="electric"]')).toHaveCount(1);
  await page.keyboard.press('q');
  await expect(page.locator('[data-map]')).toHaveCount(0);
});

test('layer stack: more layers, another build, names; own vias are kept in the browser and used while drawing', async ({ page }) => {
  await board(page);
  await menu(page, 'Board', 'Layer stack and vias');
  const win = page.getByRole('dialog', { name: 'Layer stack and vias' });
  await win.locator('[data-stack-layers]').selectOption('4');
  await win.locator('[data-stack-build]').selectOption({ label: '1.6 mm, prepreg 3313 (thin)' });
  await expect(win.locator('[data-stack-total]')).toHaveText('1.57 mm');
  await win.locator('[data-layer-name="1"]').fill('Ground');
  await win.locator('[data-layer-name="1"]').press('Tab');
  await win.locator('[data-copper="F"]').selectOption('0.07');
  await expect(win.locator('[data-stack-build]')).toHaveValue('');
  await win.locator('[data-vias-tab]').click();
  await win.locator('[data-via-ready]').selectOption({ label: 'Blind, top (0.5 / 0.2 mm)' });
  await expect(win.locator('[data-via-type="Blind, top"]')).toContainText('blind');
  await win.locator('[data-via-save]').click();
  await win.locator('[data-via-use]').click();
  await page.getByRole('button', { name: 'Layers' }).first().click();
  await expect(page.locator('[data-layer-button="1"]')).toHaveText('Ground');
  // The via tool has it in hand.
  await clickAt(page, 6, 10);
  await expect(page.locator('.half[data-span="F1"]')).toHaveCount(2);
  // A track goes down to the layer the via reaches.
  await page.keyboard.press('x');
  await clickAt(page, 6, 10);
  await clickAt(page, 9, 12);
  await page.keyboard.press('v');
  await expect(page.locator('[data-layer-button="1"]')).toHaveAttribute('aria-pressed', 'true');
  // On another board the saved one is offered again.
  await board(page, { layers: 4, vias: [] });
  await menu(page, 'Board', 'Layer stack and vias');
  await win.locator('[data-vias-tab]').click();
  await win.locator('[data-via-ready]').selectOption('saved:0');
  await expect(win.locator('[data-via-type="Blind, top"]')).toBeVisible();
});

test('teardrops: switched on in their window, they are drawn on the tracks and follow the settings', async ({ page }) => {
  await board(page, { tracks: [{ id: 't1', layer: 'F', w: 0.1, a: { x: 4, y: 10 }, b: { x: 12, y: 10 } }], vias: [{ id: 'v1', x: 4, y: 10, d: 0.315, h: 0.1575 }] });
  await menu(page, 'Board', 'Teardrops…');
  await page.locator('[data-tear]').check();
  await expect(page.locator('[data-drop="t1 v1"]')).toBeAttached();
  await page.locator('[data-tear-on="vias"]').uncheck();
  await expect(page.locator('[data-drop]')).toHaveCount(0);
});

test('the Gerber viewer: the layers of the board, one alone, files from the disk', async ({ page }) => {
  await board(page, { tracks: [{ id: 't1', layer: 'F', w: 0.2, a: { x: 4, y: 10 }, b: { x: 12, y: 10 } }] });
  await menu(page, 'File', 'Look at Gerber files…');
  const win = page.getByRole('dialog', { name: 'Look at Gerber files' }), layers = win.locator('[data-gerber-layer]');
  await expect(layers).toHaveCount(11);
  const count = () => win.locator('canvas').evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 1] + 60 && d[i] > d[i + 2] + 60) n++; return n; });
  await win.locator('[data-gerber-layer$="F_Cu.gtl"]').click();
  await expect.poll(count).toBeGreaterThan(200);
  await page.keyboard.press('ArrowDown');
  await expect(win.locator('[data-gerber-layer$="B_Cu.gbl"]')).toHaveAttribute('aria-pressed', 'true');
  await win.locator('[data-gerber-open]').setInputFiles([{ name: 'other.gts', mimeType: 'text/plain', buffer: Buffer.from('%FSLAX33Y33*%%MOMM*%%ADD10C,2*%D10*X0Y0D03*M02*') }]);
  await expect(layers).toHaveText(/Solder mask, top/);
  await win.locator('[data-gerber-open]').setInputFiles([{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('Hello') }]);
  await expect(win.getByRole('alert')).toBeVisible();
  await win.locator('[data-gerber-own]').click();
  await expect(layers).toHaveCount(11);
});

test('rules by layer, an area with its own rules, a typed place, mils and a group of equal length', async ({ page }) => {
  await board(page, { nets: [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }, { id: 'n2', name: 'B', pins: ['R1.a', 'R2.b'] }], tracks: [{ id: 't1', layer: 'F', w: 0.1, a: { x: 3.5758, y: 4 }, b: { x: 9.4242, y: 4 } }, { id: 't2', layer: 'F', w: 0.1, a: { x: 2.4242, y: 4 }, b: { x: 2.4242, y: 7 } }] });
  await menu(page, 'Board', 'Track lengths');
  await page.getByLabel('Choose A').check();
  await page.getByLabel('Choose B').check();
  await page.locator('[data-group-nets]').click();
  await expect(page.locator('[data-match]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await menu(page, 'Board', 'Constraints and DRC');
  await page.locator('[data-rules-tab="layers"]').click();
  const signal = page.locator('[data-layer-rules=""]');
  await signal.locator('[data-on="track"]').first().fill('0.3');
  await signal.locator('[data-on="track"]').first().press('Enter');
  await signal.locator('[data-may="B"]').uncheck();
  await expect(signal.locator('[data-on="track"]').nth(1)).toBeDisabled();
  // An area drawn by three clicks and its first corner again.
  await page.locator('[data-new-room]').click();
  await inspector(page).getByRole('button', { name: 'Close' }).click();
  for (const [x, y] of [[12, 9], [18, 9], [18, 14], [12, 9]]) await clickAt(page, x, y);
  await expect(page.locator('[data-room-of]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // A part is put at a typed place, in mils too.
  await part(page, 'R1').click();
  await page.keyboard.press('=');
  await page.locator('[data-typed-place]').fill('10.16 25.4');
  await page.locator('[data-typed-place]').press('Enter');
  await part(page, 'R1').click({ button: 'right' });
  await expect(page.locator('[data-part-at="y"]')).toHaveValue('25.4');
  await page.keyboard.press('Escape');
  await page.locator('[data-unit]').click();
  await expect(page.locator('[data-unit]')).toHaveText('mil');
  await part(page, 'R1').click({ button: 'right' });
  await expect(page.locator('[data-part-at="y"]')).toHaveValue('1000');
  await page.keyboard.press('Escape');
  await page.locator('[data-unit]').click();
});

test('a lasso selects what is inside its line; a finding of the check is mended with its button', async ({ page }) => {
  await board(page, { nets: [{ id: 'n1', name: 'A', pins: ['R1.a'] }, { id: 'n2', name: 'B', pins: ['R1.b'] }], tracks: [{ id: 't1', layer: 'F', w: 0.02, a: { x: 4, y: 12 }, b: { x: 12, y: 12 } }, { id: 't2', layer: 'F', w: 0.1, a: { x: 16, y: 12 }, b: { x: 20, y: 12 } }] });
  const go = async (...l: [number, number][]) => { for (const [k, p] of l.entries()) { await page.mouse.move(...(await at(page, ...p)), { steps: 3 }); if (!k) await page.mouse.down(); } await page.mouse.up(); };
  await page.keyboard.down('Shift'), await page.keyboard.down('Alt');
  await go([3, 11], [13, 11], [13, 13], [3, 13]);
  await page.keyboard.up('Alt'), await page.keyboard.up('Shift');
  await page.keyboard.press('Delete');
  await expect(tracks(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(tracks(page)).toHaveCount(2);
  await menu(page, 'Board', 'Constraints and DRC');
  await page.locator('[data-group="width"] [data-mend="width"]').click();
  await expect(page.locator('[data-group="width"]')).toHaveCount(0);
});
