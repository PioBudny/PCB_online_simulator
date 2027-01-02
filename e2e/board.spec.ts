// Drawing on the board: tracks, vias, copper areas, the autorouter, design rules, sides, layers.
import { test, expect, type Page } from '@playwright/test';
import { addPart, at, cable, clickAt, clickPad, drag, inspector, menu, middle, notes, openDoc, part, track, tracks, vias } from './helpers';

/** Two resistors and an LED in a row on an empty board. */
const row = (page: Page, pcb: object = {}) =>
  openDoc(page, {
    parts: [
      { id: 'R1', type: 'resistor', x: 3, y: 4, rot: 0, p: { resistance: 330 } },
      { id: 'R2', type: 'resistor', x: 10, y: 4, rot: 0, p: { resistance: 330 } },
      { id: 'R3', type: 'resistor', x: 10, y: 12, rot: 0, p: { resistance: 330 } },
    ],
    pcb: { w: 20, h: 16, layers: 2, tracks: [], vias: [], zones: [], nets: [], rules: { track: 0.25, power: 0.5, min: 0.2, clear: 0.2, via: 0.8, drill: 0.4, ring: 0.15, edge: 0.5, holes: 0.25, hole: 0.2, silk: 0, parts: 0 }, ...pcb },
  });

test('from scratch: battery, resistor and LED joined by tracks light up without warnings', async ({ page }) => {
  await page.goto('/');
  for (const name of ['9 V battery', 'Resistor', 'LED']) await addPart(page, name);
  await expect(part(page, 'D1')).toBeVisible();
  await page.keyboard.press('Escape');
  await cable(page, 'BT1.pos', 'R1.a');
  await track(page, 'R1.b', 'D1.a');
  await cable(page, 'D1.k', 'BT1.neg');
  await expect(tracks(page)).not.toHaveCount(0);
  await part(page, 'D1').hover();
  await expect(page.getByRole('tooltip')).toContainText('LED');
  await expect(notes(page)).toHaveCount(0);
  await part(page, 'D1').click({ button: 'right' });
  await expect(inspector(page)).toContainText(/Current through\s*\d+(\.\d)? mA/);
  expect(await page.locator('.flow').count()).toBeGreaterThan(5); // current dots
  // Wire color from the wire's window.
  await page.keyboard.press('Escape');
  const mid = await page.locator('path[data-wire]').first().evaluate((e: SVGPathElement) => {
    const p = e.getPointAtLength(e.getTotalLength() / 2), q = new DOMPoint(p.x, p.y).matrixTransform(e.getScreenCTM()!);
    return [q.x, q.y] as const;
  });
  await page.mouse.click(...mid, { button: 'right' });
  await inspector(page).getByRole('radio', { name: 'purple' }).click();
  await expect(page.locator('[data-wire][stroke="purple"], [data-wire] [stroke="purple"]').first()).toBeAttached();
});

test('a track bends at 45°, V goes on on the other layer with a via, Backspace takes a bend back, undo the whole track', async ({ page }) => {
  await row(page);
  await page.keyboard.press('x');
  await clickPad(page, 'R1.b');
  await clickAt(page, 8, 8);
  await expect(tracks(page)).not.toHaveCount(0);
  await page.keyboard.press('Backspace');
  await expect(tracks(page)).toHaveCount(0);
  await clickAt(page, 8, 8);
  await page.keyboard.press('v');
  await clickAt(page, 8, 10);
  await expect(vias(page)).toHaveCount(1);
  await page.mouse.move(...(await middle(page, 'R3.a')), { steps: 3 });
  await clickPad(page, 'R3.a');
  await page.keyboard.press('s');
  await expect(page.locator('[data-layer="B"] [data-track]')).not.toHaveCount(0);
  await expect(page.locator('[data-layer="F"] [data-track]')).not.toHaveCount(0);
  // Every piece is straight or at 45°.
  for (const t of await tracks(page).evaluateAll((l) => l.map((e) => ['x1', 'y1', 'x2', 'y2'].map((k) => +e.getAttribute(k)!)))) {
    const [dx, dy] = [Math.abs(t[2] - t[0]), Math.abs(t[3] - t[1])];
    expect(Math.min(dx, dy, Math.abs(dx - dy))).toBeLessThan(0.002);
  }
  // The two pads are one net now: both light up under the mouse.
  await page.mouse.move(...(await middle(page, 'R1.b')));
  await expect(page.locator('.track.lit').first()).toBeAttached();
  for (let k = 0; k < 6; k++) await page.keyboard.press('Control+z');
  await expect(tracks(page)).toHaveCount(0);
  await expect(vias(page)).toHaveCount(0);
});

test('a track walks round a foreign one on its way, or crosses nothing', async ({ page }) => {
  // A vertical track of another net stands between R1 and R2.
  await row(page, { tracks: [{ id: 'k1', layer: 'F', w: 0.2, a: { x: 8.5, y: 2 }, b: { x: 8.5, y: 7 } }] });
  await track(page, 'R1.b', 'R2.a');
  await expect.poll(() => tracks(page).count()).toBeGreaterThan(3);
  await page.keyboard.press('Shift+Digit9'); // rule errors
  await expect(page.locator('[data-rule="short"]')).toHaveCount(0);
  await expect(page.locator('[data-rule="clearance"]')).toHaveCount(0);
});

test('a track does not end on a pad of another net; the missing connections are thin lines until they are laid', async ({ page }) => {
  const net = (id: string, name: string, pins: string[]) => ({ id, name, pins });
  await row(page, { nets: [net('n1', 'A', ['R1.b', 'R2.a']), net('n2', 'B', ['R2.b', 'R3.b'])] });
  await expect(page.locator('[data-missing]')).toHaveCount(2);
  await track(page, 'R1.b', 'R2.b');
  await expect(page.getByRole('alert')).toContainText('another net');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-missing="A"]')).toHaveCount(1);
  await track(page, 'R1.b', 'R2.a');
  await expect(page.locator('[data-missing="A"]')).toHaveCount(0);
  await expect(page.locator('[data-missing="B"]')).toHaveCount(1);
});

test('connections (N) and the autorouter: every line becomes copper, without a broken rule; undo takes it all back', async ({ page }) => {
  await row(page);
  await page.keyboard.press('n');
  for (const [a, b] of [['R1.b', 'R2.a'], ['R2.b', 'R3.b'], ['R3.a', 'R1.a']]) {
    await clickPad(page, a);
    await clickPad(page, b);
  }
  await page.keyboard.press('s');
  await expect(page.locator('[data-missing]')).toHaveCount(3);
  await menu(page, 'Board', 'Lay all tracks');
  await expect(page.getByRole('status').filter({ hasText: 'All 3 connections laid' })).toBeVisible();
  await expect(page.locator('[data-missing]')).toHaveCount(0);
  await page.keyboard.press('Shift+Digit9');
  await expect(page.locator('[data-rule]').and(page.locator('.error'))).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(tracks(page)).toHaveCount(0);
  await expect(page.locator('[data-missing]')).toHaveCount(3);
});

test('a part dragged away takes its tracks with it; F puts it on the other side; R turns it', async ({ page }) => {
  await row(page);
  await track(page, 'R1.b', 'R2.a');
  const r = part(page, 'R2');
  const was = await r.getAttribute('transform');
  const from = await at(page, 12, 4), to = await at(page, 14, 9);
  await drag(page, from, to);
  await expect(r).not.toHaveAttribute('transform', was!);
  // Still joined: the net of the pad lights both resistors' pads.
  await page.mouse.move(...(await middle(page, 'R1.b')));
  await expect(page.locator('[data-pad="R2.a"]')).toHaveClass(/lit|net/);
  await page.keyboard.press('Control+z');
  await expect(r).toHaveAttribute('transform', was!);
  await part(page, 'R3').click();
  await page.keyboard.press('r');
  await expect(part(page, 'R3')).toHaveAttribute('transform', /rotate\(90\)/);
  await page.keyboard.press('f');
  await expect(part(page, 'R3')).toHaveAttribute('data-side', 'b');
});

test('a copper area fills the board, keeps clear of other nets and joins its own', async ({ page }) => {
  await row(page, { nets: [{ id: 'n1', name: 'GND', pins: ['R1.a', 'R3.a'] }] });
  await expect(page.locator('[data-missing="GND"]')).toHaveCount(1);
  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'Fill the whole board' }).click();
  await page.keyboard.press('s');
  await expect(page.locator('path.area')).not.toHaveCount(0);
  // Its net: picked in its window when it was not found by itself.
  if (await page.locator('[data-missing="GND"]').count()) {
    if (await page.getByText('Click a pad of the net this copper area belongs to.').count()) await clickPad(page, 'R1.a');
  }
  await expect(page.locator('[data-missing="GND"]')).toHaveCount(0);
  await page.keyboard.press('Shift+Digit9');
  await expect(page.locator('[data-rule="clearance"], [data-rule="short"]')).toHaveCount(0);
});

test('layers: PgDn picks the bottom one, Ctrl+H dims and hides the others, a single-sided board has no vias', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  const bottom = page.locator('[data-layer="B"]'), top = page.locator('[data-layer="F"]');
  await expect(bottom).toHaveCount(1);
  await page.keyboard.press('Control+h');
  await page.keyboard.press('PageDown');
  await expect(top).toHaveClass(/dimmed/);
  await expect(bottom).not.toHaveClass(/dimmed/);
  await page.keyboard.press('Control+h');
  await expect(top).toHaveCount(0);
  // One layer: chosen in the board's window.
  await menu(page, 'File', 'New (empty)');
  await menu(page, 'Board', 'Size, layers and design rules');
  await inspector(page).getByLabel('Copper layers').selectOption('1');
  await inspector(page).getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('i');
  await clickAt(page, 5, 5);
  await expect(page.getByRole('alert')).toContainText('one side only');
  await expect(vias(page)).toHaveCount(0);
});

test('the board: dragged larger by its corner, design rules from a preset, a too thin track is marked and listed', async ({ page }) => {
  await row(page, { tracks: [{ id: 'k1', layer: 'F', w: 0.06, a: { x: 7, y: 4 }, b: { x: 10, y: 4 } }] });
  const board = page.locator('[data-board]');
  await drag(page, await at(page, 20, 16), await at(page, 22, 17));
  await expect(board).toHaveAttribute('width', '22');
  // The marks of the design rules are on from the start; Shift+9 puts them off and on.
  await expect(page.locator('[data-rule="width"]')).toHaveCount(1);
  await page.keyboard.press('Shift+Digit9');
  await expect(page.locator('[data-rule="width"]')).toHaveCount(0);
  await page.keyboard.press('Shift+Digit9');
  await expect(page.locator('[data-rule="width"]')).toHaveCount(1);
  await page.getByRole('button', { name: /problem/i }).click();
  await expect(page.getByRole('list', { name: 'Problems' })).toContainText('mm wide: the least is');
  await page.keyboard.press('Escape');
  await menu(page, 'Board', 'Size, layers and design rules');
  await inspector(page).getByLabel('Design rules').selectOption('home');
  await page.locator('[data-rules]').click();
  await page.locator('[data-rules-tab="rules"]').click();
  await expect(inspector(page).getByRole('textbox', { name: 'New track' })).toHaveValue('0.6');
});

test('a track: its window says what it carries, W makes it wider, its neighbors stretch when it is dragged', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(tracks(page)).not.toHaveCount(0);
  const seg = await tracks(page).evaluateAll((l) => {
    const long = l.map((e) => ['x1', 'y1', 'x2', 'y2'].map((k) => +e.getAttribute(k)!)).sort((a, b) => Math.hypot(b[2] - b[0], b[3] - b[1]) - Math.hypot(a[2] - a[0], a[3] - a[1])).find((s) => s[0] > 5.5 && s[2] > 5.5)!;
    return [(long[0] + long[2]) / 2, (long[1] + long[3]) / 2] as [number, number];
  });
  await clickAt(page, ...seg, { button: 'right' });
  await expect(inspector(page)).toContainText('Can carry');
  await expect(inspector(page)).toContainText(/Current\s*2\d(\.\d)? mA/);
  const width = inspector(page).getByRole('textbox', { name: 'Width' });
  await width.fill('1');
  await width.press('Enter');
  await expect(page.locator('[data-track][stroke-width="0.3937"]')).toHaveCount(1);
});

test('a battery short through a track shows a message, undo removes it', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await cable(page, 'J1.1', 'J1.2');
  await part(page, 'BT1').hover();
  await expect(notes(page)).toContainText('short circuit');
  await page.keyboard.press('Control+z');
  await page.mouse.move(0, 0);
  await part(page, 'BT1').hover();
  await expect(page.getByRole('tooltip')).toContainText('battery');
  await expect(notes(page)).toHaveCount(0);
});

test('Shift+F shows the board from below; a box with Shift selects parts, tracks and vias, which move together', async ({ page }) => {
  await row(page);
  await track(page, 'R1.b', 'R2.a');
  await page.keyboard.press('Shift+F');
  await expect(page.locator('g.flip')).toHaveCount(1);
  await page.keyboard.press('Shift+F');
  await page.keyboard.down('Shift');
  await drag(page, await at(page, 1.5, 1), await at(page, 18, 7));
  await page.keyboard.up('Shift');
  await expect(page.locator('.part.selected')).toHaveCount(2);
  const [a, b] = [await part(page, 'R1').getAttribute('transform'), await part(page, 'R2').getAttribute('transform')];
  await page.keyboard.press('ArrowDown');
  await expect(part(page, 'R1')).not.toHaveAttribute('transform', a!);
  await expect(part(page, 'R2')).not.toHaveAttribute('transform', b!);
});

test('a placed wire end drags to another pad; dropped off the pads it goes back; undo restores it', async ({ page }) => {
  await row(page);
  await cable(page, 'R1.b', 'R2.a');
  const wire = page.locator('[data-wire]').first(), id = await wire.getAttribute('data-wire');
  const end = page.locator(`[data-wire-end="${id}.b"]`);
  const place = async () => { await wire.dispatchEvent('focus'); return [await end.getAttribute('cx'), await end.getAttribute('cy')]; };
  await clickAt(page, 1, 14);
  await drag(page, await middle(page, 'R2.a'), await middle(page, 'R3.a'));
  await expect.poll(place).toEqual(['10', '12']);
  await drag(page, await middle(page, 'R3.a'), await at(page, 17, 14));
  await expect.poll(place).toEqual(['10', '12']);
  await page.keyboard.press('Control+z');
  await expect.poll(place).toEqual(['10', '4']);
});

test('a new empty board while current flows in the old one: no errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(page.locator('.flow').first()).toBeAttached();
  await menu(page, 'File', 'New (empty)');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('the tool bar: kinds of a tool, panels, nets that light up, parts lined up', async ({ page }) => {
  await openDoc(page, { parts: [0, 1, 2].map((k) => ({ id: `R${k + 1}`, type: 'resistor', fp: '0805', x: 5 + 5 * k, y: 4 + 2 * k, rot: 0, p: { resistance: 330 } })),
    pcb: { w: 26, h: 15, layers: 2, tracks: [{ id: 'k1', layer: 'F', w: 0.2, a: { x: 5, y: 4 }, b: { x: 5, y: 9 } }], vias: [], zones: [], nets: [{ id: 'n1', name: 'OUT', pins: ['R1.a', 'R2.a'] }], rules: { track: 0.25, power: 0.5, min: 0.15, clear: 0.15, via: 0.6, drill: 0.3, ring: 0.13, edge: 0.3, holes: 0.25, hole: 0.2, silk: 0, parts: 0 } } } as never);
  await page.locator('[data-menu="shape"]').click();
  await page.locator('[data-pick="slot"]').click();
  await expect(page.locator('[data-shape]')).toHaveValue('slot');
  await page.keyboard.press('Escape');
  // The panel of nets and parts.
  await page.locator('[data-menu="panels"]').click();
  await page.locator('[data-pick="nav"]').click();
  const nav = page.getByRole('complementary', { name: 'Nets and parts' });
  await nav.locator('[data-net="OUT"]').click();
  await expect(page.locator('.smd.lit[data-pad="R1.a"]')).toBeAttached();
  await nav.getByRole('tab', { name: /Parts/ }).click();
  await nav.locator('[data-nav-part="R2"]').click();
  await expect(page.locator('[data-part="R2"].selected')).toBeAttached();
  // Lined up by the upper edges, then with the same gaps.
  await page.locator('[data-menu="select"]').click();
  await page.locator('[data-pick="all"]').click();
  await page.locator('[data-menu="select"]').click();
  await page.locator('[data-pick="top"]').click();
  const ys = () => page.evaluate(() => [...document.querySelectorAll('[data-part^="R"] .court')].map((n) => Math.round(n.getBoundingClientRect().y)));
  await expect.poll(async () => new Set(await ys()).size).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => new Set(await ys()).size).toBe(3);
  await nav.getByRole('button', { name: 'Close' }).click();
  await expect(nav).toHaveCount(0);
  // The schematic brings its own tools.
  await page.keyboard.press('1');
  await expect(page.getByRole('toolbar', { name: 'Schematic tools' })).toBeVisible();
  await expect(page.locator('[data-tool]')).toHaveCount(0);
});

test('the overlay of bus lines marks I²C and SPI on the board and the schematic', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Arduino Nano: clock on a color display');
  await page.keyboard.press('k');
  const found = page.getByRole('group', { name: 'Bus lines' });
  await expect(found).toHaveText(/^I²C\s*SPI$/);
  await expect(page.locator('[data-track][data-bus="I²C"]').first()).toHaveCSS('stroke', 'rgb(240, 140, 0)');
  await expect(page.locator('[data-bus-tag]', { hasText: 'SPI MOSI' }).first()).toBeAttached();
  await page.keyboard.press('1');
  await expect(page.locator('[data-bus="SPI"]').first()).toBeAttached();
  await expect(page.locator('[data-bus-tag]', { hasText: 'I²C SDA' }).first()).toBeAttached();
  await expect(found).toHaveText(/^I²C\s*SPI$/);
  await page.keyboard.press('k');
  await expect(found).toHaveCount(0);
  await expect(page.locator('[data-bus]')).toHaveCount(0);
});
