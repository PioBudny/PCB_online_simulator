// The libraries: searching KiCad's (its server is played by the test), models and cases by right-click, other footprints, own parts.
import { test, expect, type Page } from '@playwright/test';
import { inspector, openDoc, part } from './helpers';

const pin = (n: string, name: string, x: number, y: number, r: number) => `(pin passive line (at ${x} ${y} ${r}) (length 2.54) (name "${name}") (number "${n}"))`;
const symbol = (name: string) => `(kicad_symbol_lib (version 20241209) (symbol "${name}" (property "Reference" "U") (property "Value" "${name}") (property "Footprint" "Package_TO_SOT_SMD:SOT-223-3_TabPin2") (property "Description" "1A regulator")
  (symbol "${name}_0_1" (rectangle (start -5 5) (end 5 -5)))
  (symbol "${name}_1_1" ${pin('1', 'GND', 0, -7.62, 90)} ${pin('2', 'VO', 7.62, 0, 180)} ${pin('3', 'VI', -7.62, 0, 0)})))`;
const pad = (n: number, x: number, y: number) => `(pad "${n}" smd rect (at ${x} ${y}) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))`;
const footprint = (pads: string) => `(footprint "Test" (layer "F.Cu") ${pads})`;
const kicad = (page: Page, pads: string) => page.route('https://gitlab.com/**', (r) => {
  const path = decodeURIComponent(decodeURIComponent(new URL(r.request().url()).pathname)), name = /([^/]+)\.kicad_sym/.exec(path)?.[1];
  return r.fulfill({ body: name ? symbol(name) : footprint(pads), headers: { 'access-control-allow-origin': '*' } });
});
const empty = (page: Page, parts: object[] = []) => openDoc(page, { parts, pcb: { w: 30, h: 20, layers: 2, tracks: [], vias: [], zones: [], nets: [] } } as never);

test('a part of KiCad\'s library is found and placed; without a model it says so', async ({ page }) => {
  await kicad(page, [pad(1, -3, -2.3), pad(2, -3, 0), pad(3, -3, 2.3)].join(' '));
  await empty(page);
  await page.locator('[data-library]').click();
  await page.locator('[data-lib-search]').fill('ams1117 3.3');
  await page.getByRole('option', { name: /^AMS1117-3\.3/ }).click();
  await expect(page.locator('[data-lib-sim]')).toHaveAttribute('data-lib-sim', 'o');
  await page.locator('[data-lib-add]').click();
  await expect(part(page, 'U1')).toBeVisible();
  // One that is only drawn.
  await page.locator('[data-library]').click();
  await page.locator('[data-lib-search]').fill('TPS5430DDA');
  await page.getByRole('option', { name: /^TPS5430DDA/ }).click();
  await page.locator('[data-lib-add]').click();
  await part(page, 'U2').click({ button: 'right' });
  await expect(inspector(page).getByText('no simulation')).toBeVisible();
  await inspector(page).locator('[data-part-model]').click();
  await expect(page.locator('[data-how="spice"]')).toBeVisible();
});

test('a right-click in the list chooses the model and the case before placing', async ({ page }) => {
  await empty(page);
  await page.locator('.entry', { hasText: 'Op-amp' }).first().click({ button: 'right' });
  await page.locator('[data-variant]').selectOption({ label: 'TL071' });
  await page.locator('[data-variant-foot]').selectOption('');
  await page.locator('[data-variant-add]').click();
  await part(page, 'U1').click({ button: 'right' });
  await expect(inspector(page).getByLabel('Model')).toHaveValue(/tl071/i);
  await expect(inspector(page).locator('[data-footprint]')).toHaveValue('');
});

test('a part gets another footprint of the library, changed in the editor', async ({ page }) => {
  await kicad(page, [pad(1, -2, 0), pad(2, 2, 0)].join(' '));
  await empty(page, [{ id: 'R1', type: 'resistor', x: 8, y: 8, rot: 0, p: { resistance: 330 }, fp: '1206' }]);
  await part(page, 'R1').click({ button: 'right' });
  await inspector(page).locator('[data-footprint]').selectOption('…');
  await page.locator('[data-lib-search]').fill('R_2512');
  await page.getByRole('option', { name: /R_2512/ }).first().click();
  await page.locator('[data-edit-foot]').click();
  await page.locator('[data-fp-name]').fill('My 2512');
  await page.locator('[data-fp-save]').click();
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  await part(page, 'R1').click({ button: 'right' });
  await expect(inspector(page).locator('[data-footprint] option:checked')).toHaveText('My 2512');
});

test('a part of my own is drawn from a list of pins and simulated with a SPICE model', async ({ page }) => {
  await empty(page);
  await page.locator('[data-library]').click();
  await page.locator('[data-draw-part]').click();
  await page.locator('[data-part-name]').fill('Divider');
  await page.locator('[data-pin-list-open]').click();
  await page.locator('[data-pin-list]').fill('1 IN\n2 OUT\n3 GND');
  await page.locator('[data-pin-list-use]').click();
  await page.locator('[data-part-tab="model"]').click();
  await page.locator('[data-how="spice"]').check();
  await page.locator('[data-spice]').fill('.subckt div in out gnd\nR1 in out 1k\nR2 out gnd 1k\n.ends');
  await page.locator('[data-part-save]').click();
  await expect(page.locator('dialog:modal')).toHaveCount(0);
  await part(page, 'U1').click({ button: 'right' });
  await expect(inspector(page).getByText('Divider').first()).toBeVisible();
  await expect(inspector(page).getByText('no simulation')).toHaveCount(0);
});
