import { test, expect } from '@playwright/test';
import { hole, menu, panel } from './helpers';
import lz from 'lz-string';
import { part, wire, withBattery } from '../src/lib/examples';
import { buildPart, typeOf, validatePart } from '../src/lib/partfile';

const SAMPLE = 'samples/parts/1n5819.part.json';

test('import a part file, place it, it conducts; the saved circuit carries the part and opens where it is not imported', async ({ page }, info) => {
  await page.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  // File windows are caught from the start: switched on only as Ctrl+O is pressed, the catching is sometimes too late.
  page.on('filechooser', () => {});
  // Battery, 330 Ω from column 4 (row C) to column 8, LED in columns 12–13 (row E), its cathode to −. The gap from
  // column 8 to column 12 is where the diode goes.
  const c = withBattery({
    parts: [part('r', 'resistor', 3, 5, { resistance: 330 }), part('d', 'led', 11, 7)],
    wires: [wire('w1', 2, 0, 3, 3, 'red'), wire('w2', 12, 3, 13, 1, 'black')],
  });
  await page.goto('/#' + lz.compressToEncodedURIComponent(JSON.stringify(c)));
  await expect(page.locator('[data-part]')).toHaveCount(3);

  // File → Import part…: the part is in the Imported group, the window says what its model leaves out.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(page, 'File', 'Import part')]);
  await chooser.setFiles(SAMPLE);
  const report = page.getByRole('dialog', { name: 'Import part' });
  await expect(report).toContainText('1N5819 (SPICE model)');
  await expect(report).toContainText('CJO, VJ, M, EG, XTI ignored');
  await report.getByRole('button', { name: 'OK' }).click();
  const entry = panel(page).getByRole('button', { name: '1N5819 (SPICE model)', exact: true });
  await expect(entry).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Imported' })).toBeVisible();

  // Dropped with its anode in column 8 (row B): the LED lights through it.
  await entry.dragTo(hole(page, 7, 4));
  const diode = page.locator('[data-part="1n5819-1"]');
  await expect(diode).toHaveAttribute('transform', /translate\(7 4\)/);
  await page.locator('[data-part="d"]').click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/Current through\s*2\d(\.\d)? mA/);
  await page.keyboard.press('Escape');

  // On the schematic too.
  await page.keyboard.press('p');
  await expect(page.locator('[data-sym="1n5819-1"]')).toBeVisible();
  await page.keyboard.press('p');

  // Saved as a circuit file: the part file goes with it.
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog', { name: 'Save' });
  await dialog.getByRole('radio', { name: /Circuit/ }).check();
  await dialog.getByLabel('File name').fill('schottky');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save', exact: true }).click()]);
  const file = info.outputPath('schottky.circuit.json');
  await download.saveAs(file);

  // Elsewhere: an empty board, no imported parts in this browser.
  await menu(page, 'File', 'New (empty board)');
  await page.waitForTimeout(800);
  await page.evaluate(() => localStorage.removeItem('breadboard-parts'));
  await page.goto('/');
  await expect(panel(page)).toBeVisible(); // the page has started: before that it has no parts and hears no keys
  await expect(page.locator('[data-part]')).toHaveCount(0);
  await expect(panel(page).getByRole('button', { name: '1N5819 (SPICE model)', exact: true })).toHaveCount(0);
  const [open] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
  await open.setFiles(file);
  await expect(page.locator('[data-part]')).toHaveCount(4);
  await expect(page.locator('[data-part="1n5819-1"]')).toHaveAttribute('transform', /translate\(7 4\)/);
  await page.locator('[data-part="d"]').click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/Current through\s*2\d(\.\d)? mA/);
  await page.keyboard.press('Escape');

  // The link has the part too. Right click → Remove part type: out of the panel, the part on the board stays.
  await expect.poll(() => page.evaluate(() => location.hash.length)).toBeGreaterThan(100);
  await page.reload();
  await expect(page.locator('[data-part]')).toHaveCount(4);
  await panel(page).getByRole('button', { name: '1N5819 (SPICE model)', exact: true }).click({ button: 'right' });
  await page.getByRole('dialog', { name: 'Pinout of 1N5819 (SPICE model)' }).getByRole('button', { name: 'Remove part type' }).click();
  await expect(panel(page).getByRole('button', { name: '1N5819 (SPICE model)', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-part="1n5819-1"]')).toBeVisible();
});

test('a SPICE library dropped on the page adds its models; an imported part stays in the panel after a reload', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['* diodes\n.model 1N914 D(IS=2.52n RS=0.568 N=1.752 CJO=4p)\n.model BAD LTRA(R=1)\n'], 'diodes.lib'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  const report = page.getByRole('dialog', { name: 'Import part' });
  await expect(report).toContainText('1N914');
  await expect(report).toContainText('LTRA is not supported');
  await report.getByRole('button', { name: 'OK' }).click();
  await page.reload();
  await expect(panel(page).getByRole('button', { name: '1N914', exact: true })).toBeVisible();
});

test('imported bodies: each preset\'s box covers its 2D drawing, and no more; a link carries the parts', async ({ page }) => {
  const presets: [string, number, Record<string, unknown>][] = [
    ['axial', 2, { band: 'p2' }], ['axial', 2, { span: 7, length: 4, diameter: 1.1 }], ['radial', 2, {}], ['radial', 2, { diameter: 3, height: 4 }],
    ['to92', 3, {}], ['to220', 3, {}], ['dip', 8, {}], ['dip', 16, {}], ['sip', 4, {}], ['sip', 9, { height: 3 }], ['box', 4, {}],
  ];
  const files = presets.map(([preset, n, look], k) => validatePart({
    name: `Body ${k}`, label: 'X1',
    pins: Array.from({ length: n }, (_, j) => ({ id: `p${j + 1}`, name: `pin ${j + 1}`, ...(preset === 'box' ? { x: j % 2 ? 3 : 0, y: j < 2 ? 0 : 2 } : {}) })),
    body: { preset, ...look }, model: { elements: [{ kind: 'resistor', pins: ['p1', 'p2'], params: { resistance: 1000 } }] },
  }));
  const parts = files.map((f, k) => ({ id: `p${k}`, type: typeOf(f), x: k * 30, y: 60, rot: 0, p: {} }));
  await page.goto('/#' + lz.compressToEncodedURIComponent(JSON.stringify({ parts, wires: [], lib: files })));
  await expect(page.locator('[data-part]')).toHaveCount(parts.length);
  const drawn = await page.evaluate(() =>
    [...document.querySelectorAll<SVGGElement>('[data-part] > g')].map((g) => {
      const copy = g.cloneNode(true) as SVGGElement;
      g.parentElement!.appendChild(copy);
      copy.querySelectorAll('[stroke="#a8a8a8"]').forEach((e) => e.remove());
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const c of copy.querySelectorAll<SVGGraphicsElement>('*')) {
        if (c.tagName === 'g') continue;
        const bb = c.getBBox();
        if (!bb.width && !bb.height) continue;
        const m = copy.getScreenCTM()!.inverse().multiply(c.getScreenCTM()!);
        const sw = parseFloat(c.getAttribute('stroke-width') ?? '0') / 2;
        for (const [x, y] of [[bb.x, bb.y], [bb.x + bb.width, bb.y], [bb.x, bb.y + bb.height], [bb.x + bb.width, bb.y + bb.height]]) {
          const p = new DOMPoint(x, y).matrixTransform(m);
          box.splice(0, 4, Math.min(box[0], p.x - sw), Math.min(box[1], p.y - sw), Math.max(box[2], p.x + sw), Math.max(box[3], p.y + sw));
        }
      }
      copy.remove();
      return { id: g.parentElement!.dataset.part!, box };
    }),
  );
  for (const { id, box } of drawn) {
    const k = +id.slice(1);
    const want = buildPart(files[k]).box as number[];
    const name = `${presets[k][0]} ${JSON.stringify(presets[k][2])}: drawn ${box.map((v) => v.toFixed(2))}, box ${want}`;
    expect(box[0], name).toBeLessThan(box[2]);
    for (const j of [0, 1]) expect(want[j], name).toBeLessThanOrEqual(box[j] + 0.06);
    for (const j of [2, 3]) expect(want[j], name).toBeGreaterThanOrEqual(box[j] - 0.06);
    for (const j of [0, 1]) expect(want[j], name).toBeGreaterThanOrEqual(box[j] - 0.4);
    for (const j of [2, 3]) expect(want[j], name).toBeLessThanOrEqual(box[j] + 0.4);
  }
});

test('Help shows an example of every file format; the example parts import from there', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('F1');
  const help = page.getByRole('dialog', { name: 'How to use' });
  await help.getByText('Files you can add, with examples').click();
  await expect(help.locator('[data-format]')).toHaveCount(4);
  const spice = help.locator('[data-format="spice"]');
  await spice.getByText('Example: my-parts.lib').click();
  await expect(spice.locator('pre')).toContainText('.subckt AMP10 in out gnd');
  const [saved] = await Promise.all([page.waitForEvent('download'), spice.getByRole('button', { name: 'Save example' }).click()]);
  expect(saved.suggestedFilename()).toBe('my-parts.lib');
  await spice.getByRole('button', { name: 'Import example' }).click();
  await expect(help).toBeHidden();
  await expect(panel(page).getByRole('button', { name: 'AMP10', exact: true })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'DFAST', exact: true })).toBeVisible();
});
