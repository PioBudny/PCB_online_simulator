import { test, expect, type Page } from '@playwright/test';
import { PART } from '../src/lib/parts';
import lz from 'lz-string';
import type { Box } from '../src/lib/parts/types';
import { addPart, hole, menu, panel, panelClick, wire } from './helpers';

/** Diagnostics are shown in the hover tip of the part they are about. */
const notes = (page: Page) => page.getByRole('tooltip').locator('p');

test('from scratch: battery, resistor and LED light up without warnings', async ({ page }) => {
  await page.goto('/');
  for (const name of ['9 V battery', 'Resistor', 'LED']) await addPart(page, name);
  // The battery stands behind the board: wires from its sockets to the rails (column 2).
  await page.locator('[data-term="battery1.pos"]').click();
  await hole(page, 1, 0).click();
  await page.locator('[data-term="battery1.neg"]').click();
  await hole(page, 1, 1).click();
  // Resistor: columns 1–5 (row C), LED: columns 1–2 (row F). Plus to column 5, resistor to LED, LED to minus.
  await wire(page, [2, 0], [4, 3]);
  await wire(page, [0, 3], [0, 12]);
  await wire(page, [1, 12], [2, 1]);
  await page.locator('[data-part="led1"]').hover();
  await expect(page.getByRole('tooltip')).toContainText('LED');
  await expect(notes(page)).toHaveCount(0);
  await page.locator('[data-part="led1"]').click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/Current through\s*2\d\.\d mA/);
  expect(await page.locator('.flow').count()).toBeGreaterThan(5); // current dots
  // Wire color from the wire's window.
  await page.locator('[data-wire="w3"]').click({ button: 'right' });
  await page.locator('.inspector').getByRole('radio', { name: 'purple' }).click();
  await expect(page.locator('[data-wire="w3"]')).toHaveAttribute('stroke', 'purple');
});

test('battery short shows a message in the battery tip, undo removes it', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(page.locator('.messages')).toHaveCount(0); // no hint box on the board
  await wire(page, [3, 0], [3, 1]);
  const bat = page.locator('[data-part="bat"]');
  await bat.hover();
  await expect(notes(page)).toContainText('short circuit');
  await page.keyboard.press('Control+z');
  await page.mouse.move(0, 0);
  await bat.hover();
  await expect(page.getByRole('tooltip')).toContainText('battery');
  await expect(notes(page)).toHaveCount(0);
});

test('link restores the circuit', async ({ page, context }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Potentiometer dimmer');
  await page.waitForTimeout(600); // the link updates with a delay
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.locator('[data-part="pot"]')).toBeVisible();
});

test('pasting another link into the same tab loads it', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  await page.waitForTimeout(600);
  const url = page.url();
  await menu(page, 'File', 'New');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.goto(url);
  await expect(page.locator('[data-part="q"]')).toBeVisible();
});

test('holding the button lights the LED in the transistor example', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  const released = await page.locator('.flow').count();
  const box = (await page.locator('[data-part="s"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => page.locator('.flow').count()).toBeGreaterThan(released + 5);
  await page.mouse.up();
  await expect.poll(() => page.locator('.flow').count()).toBe(released);
  await page.locator('[data-part="d"]').hover();
  await expect(page.getByRole('tooltip')).toHaveText('LED · green'); // name and value, no current
  await page.locator('[data-part="d"]').click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/Current through\s*0 A/);
});

test('a click slides the switch, dragging does not', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Slide switch');
  const s = page.locator('[data-part="switch1"]');
  await s.click();
  await expect(s).toHaveAttribute('aria-label', /right/);
  await page.keyboard.press('Control+z');
  await expect(s).toHaveAttribute('aria-label', /left/);
});

test('undo, then redo with Ctrl+Y, Ctrl+Shift+Z or the Edit menu; a new change clears redo', async ({ page }) => {
  await page.goto('/');
  const editMenu = () => page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const redoItem = () => page.getByRole('menuitem', { name: /^Redo/ });
  await addPart(page, 'Resistor');
  await addPart(page, 'LED');
  const [res, led] = [page.locator('[data-part="resistor1"]'), page.locator('[data-part="led1"]')];
  await expect(led).toHaveCount(1);
  await editMenu();
  await expect(redoItem()).toBeDisabled();
  await editMenu(); // closes the menu
  await page.keyboard.press('Control+z');
  await expect(led).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(led).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(res).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(res).toHaveCount(1);
  await expect(led).toHaveCount(0);
  await editMenu();
  await redoItem().click();
  await expect(led).toHaveCount(1);
  // A new change after an undo: nothing is left to redo.
  await page.keyboard.press('Control+z');
  await addPart(page, 'Ceramic capacitor');
  await page.keyboard.press('Control+y');
  await expect(led).toHaveCount(0);
  await editMenu();
  await expect(redoItem()).toBeDisabled();
});

test('hovering a hole highlights its 5-hole strip and shows its name', async ({ page }) => {
  await page.goto('/');
  await hole(page, 10, 12).hover();
  await expect(page.locator('.hole.lit')).toHaveCount(5);
  await expect(page.getByRole('tooltip')).toContainText('H11');
});

test('hovering a hole highlights its whole net: strips joined by wires, and the wires', async ({ page }) => {
  await page.goto('/');
  await wire(page, [10, 14], [20, 3]); // column 11 (f–j) to column 21 (a–e)
  await page.mouse.move(0, 0);
  await hole(page, 10, 12).hover();
  await expect(page.locator('.hole.lit')).toHaveCount(5); // the hovered strip, stronger
  await expect(page.locator('.hole.net')).toHaveCount(10);
  await expect(hole(page, 20, 6)).toHaveClass(/\bnet\b/);
  await expect(hole(page, 21, 6)).not.toHaveClass(/\bnet\b/);
  await expect(page.locator('.casing.net')).toHaveCount(1);
});

test('another breadboard: add it, wire across, remove it when empty', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Edit', 'Add breadboard');
  await hole(page, 33, 3).hover();
  await expect(page.getByRole('tooltip')).toContainText('B2 A1');
  await wire(page, [10, 3], [40, 5]);
  await expect(page.locator('[data-wire="w1"]')).toHaveAttribute('aria-label', 'Wire A11 – B2 C8');
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^Remove last breadboard/ })).toBeDisabled();
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Edit', exact: true }).click(); // closes the menu
  await page.keyboard.press('Control+z'); // the wire
  await menu(page, 'Edit', 'Remove last breadboard');
  await expect(hole(page, 33, 3)).toHaveCount(0);
});

test('breadboard size: a right click on its handle picks a standard size; undo goes back', async ({ page }) => {
  await page.goto('/');
  await expect(hole(page, 40, 3)).toHaveCount(0);
  await page.getByRole('button', { name: 'Move breadboard 1' }).click({ button: 'right' });
  const sizes = page.getByRole('radiogroup', { name: 'Breadboard size' });
  await expect(sizes.getByRole('radio', { name: 'Half (400 points)' })).toBeChecked();
  await sizes.getByRole('radio', { name: 'Full (830 points)' }).check();
  await expect(hole(page, 62, 14)).toHaveCount(1);
  await expect(page.locator('[data-hole]')).toHaveCount(830);
  await sizes.getByRole('radio', { name: 'Mini (170 points)' }).check();
  await expect(page.locator('[data-hole]')).toHaveCount(170);
  await expect(hole(page, 1, 0)).toHaveCount(0); // no rails
  await page.locator('.inspector').getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-hole]')).toHaveCount(830);
});

test('drag, rotate, edit and delete a part', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Resistor');
  const r = page.locator('[data-part="resistor1"]');
  const before = await r.getAttribute('transform');
  const box = (await r.boundingBox())!;
  const step = (await hole(page, 1, 3).boundingBox())!.x - (await hole(page, 0, 3).boundingBox())!.x;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 3 * step, box.y + box.height / 2 + 2 * step, { steps: 5 });
  await page.mouse.up();
  await expect(r).not.toHaveAttribute('transform', before!);
  await page.keyboard.press('r');
  await expect(r).toHaveAttribute('transform', /rotate\(90\)/);
  await r.dblclick(); // a double click does not open the part window, only the right button does
  await expect(page.locator('.inspector')).toHaveCount(0);
  await r.click({ button: 'right' });
  const value = page.locator('.inspector input.value');
  await value.fill('10k');
  await value.press('Enter');
  await expect(r).toHaveAttribute('aria-label', /10 kΩ/);
  await value.fill('4k8'); // snaps to E24 only when chosen in the options
  await value.press('Enter');
  await expect(r).toHaveAttribute('aria-label', /4\.8 kΩ/);
  await value.blur();
  await page.keyboard.press('Delete');
  await expect(r).toHaveCount(0);
});

test('mouse wheel zooms, page does not scroll', async ({ page }) => {
  await page.goto('/');
  const svg = page.getByRole('application', { name: 'Breadboard' });
  const before = await svg.getAttribute('viewBox');
  await svg.hover();
  await page.mouse.wheel(0, -300);
  await expect(svg).not.toHaveAttribute('viewBox', before!);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
});

test('components panel: slides out and in, remembers it, drag a part onto the board', async ({ page }) => {
  await page.goto('/');
  const svg = page.getByRole('application', { name: 'Breadboard' });
  const open = (await svg.boundingBox())!.width;
  const handle = panel(page).getByRole('button', { name: /Components/ });
  await handle.click();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => (await svg.boundingBox())!.width).toBeGreaterThan(open + 100);
  await page.reload();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await handle.click();
  // A group folds away and stays folded.
  await panel(page).getByRole('button', { name: 'Sources' }).click();
  await expect(panel(page).getByRole('button', { name: '9 V battery', exact: true })).toBeHidden();
  await page.reload();
  await expect(panel(page).getByRole('button', { name: 'Sources' })).toHaveAttribute('aria-expanded', 'false');
  await panel(page).getByRole('button', { name: 'LED', exact: true }).dragTo(hole(page, 10, 12));
  await expect(page.locator('[data-part="led1"]')).toHaveAttribute('transform', /translate\(10 12\)/);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
});

test('menu bar: simulation time, pause and reset', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  const bar = page.getByRole('navigation', { name: 'Main menu' });
  await expect(bar).toContainText(/t = [1-9]/);
  await bar.getByRole('button', { name: /Pause/ }).click();
  await bar.getByRole('button', { name: /Reset/ }).click();
  await expect(bar).toContainText('t = 0 s');
  await expect(bar.getByRole('button', { name: /Run/ })).toBeVisible();
});

test('options and help windows open from the menu', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Options', 'Options');
  await expect(page.getByRole('dialog', { name: 'Options' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Current dots are an overlay: switched off in the Overlays list next to the view switcher.
  await page.getByRole('button', { name: /^Overlays/ }).click();
  await page.getByRole('group', { name: 'Overlays' }).getByLabel('Current flow').uncheck();
  await page.keyboard.press('Escape');
  await menu(page, 'Circuits', 'LED with resistor');
  await expect(page.locator('.flow')).toHaveCount(0);
  await page.keyboard.press('F1');
  const help = page.getByRole('dialog', { name: 'How to use' });
  await expect(help).toBeVisible();
  // Grouped by topic: the first group is open, the others open on a click.
  await expect(help.locator('.help > details')).toHaveCount(11);
  await expect(help.locator('summary', { hasText: 'FPGA: VHDL and SystemVerilog' })).toBeVisible();
  await expect(help.getByText('Add a part:')).toBeVisible();
  await expect(help.getByText('5 Warnings:')).toBeHidden();
  await help.getByText('Overlays: current, voltage, heat, warnings').click();
  await expect(help.getByText('5 Warnings:')).toBeVisible();
});

test('legs hidden under a body are marked: rings in 2D, labels while hovered, see-through body in 3D only while dragged', async ({ page }) => {
  test.setTimeout(90_000); // CI renders WebGL in software
  await page.goto('/');
  await addPart(page, 'Buzzer (with generator)');
  const buzzer = page.locator('[data-part="buzzer1"]');
  await expect(page.locator('circle.pin.under')).toHaveCount(2);
  // Labels while the part is selected (a new part is) or hovered.
  await expect(page.locator('text.pin-tag')).toHaveText(['+', '−']);
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 300);
  await expect(page.locator('text.pin-tag')).toHaveCount(0);
  await buzzer.hover();
  await expect(page.locator('text.pin-tag')).toHaveText(['+', '−']);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
  const pins = () => page.evaluate(() => (window as unknown as { scene3d: { markedPins(): string[] } }).scene3d.markedPins());
  const top = await page.evaluate(() => {
    const s = (window as unknown as { scene3d: { project(x: number, y: number, z: number): { x: number; y: number }; c: { parts: { type: string; x: number; y: number }[] } } }).scene3d;
    const b = s.c.parts.find((p) => p.type === 'buzzer')!;
    return s.project(b.x + 1.5, b.y, 3.9);
  });
  // Hovering does not make it see-through; dragging it does.
  await page.mouse.move(top.x, top.y);
  await page.waitForTimeout(300);
  expect(await pins()).toEqual([]);
  await page.mouse.down();
  // A click alone does not either: only once the part really moves.
  await page.waitForTimeout(300);
  expect(await pins()).toEqual([]);
  await page.mouse.move(top.x + 30, top.y, { steps: 4 });
  await expect.poll(pins).toEqual(['+', '−']);
  await page.mouse.up();
  await expect.poll(pins).toEqual([]);
});

test.describe('3D view', () => {
  type P = { x: number; y: number };
  const at = (page: Page, x: number, y: number, z = 0) =>
    page.evaluate(([x, y, z]) => (window as unknown as { scene3d: { project(x: number, y: number, z: number): P } }).scene3d.project(x, y, z), [x, y, z]);
  test('a wire end drags to another hole in 3D too', async ({ page }) => {
    await page.goto('/');
    await wire(page, [10, 14], [20, 3]);
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await page.waitForTimeout(800);
    const from = await at(page, 20, 3, 0.35);
    const to = await at(page, 23, 5, 0);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
    await page.getByRole('button', { name: '2D', exact: true }).click();
    await page.locator('[data-wire="w1"]').dispatchEvent('focus');
    await expect(page.locator('[data-wire-end="w1.b"]')).toHaveAttribute('cx', '23');
    await expect(page.locator('[data-wire-end="w1.b"]')).toHaveAttribute('cy', '5');
  });
  const dots = (page: Page) => page.evaluate(() => (window as unknown as { scene3d: { dots: { count: number } } }).scene3d.dots.count);

  test('shows the circuit, builds wires, edits parts and animates current', async ({ page }) => {
    test.setTimeout(90_000); // CI renders WebGL in software
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await menu(page, 'Circuits', 'LED with resistor');
    await page.keyboard.press('v');
    await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => dots(page)).toBeGreaterThan(10);

    // A wire from the + rail to the − rail by clicking two holes: battery short.
    let p = await at(page, 4, 0);
    await page.mouse.click(p.x, p.y);
    p = await at(page, 4, 1);
    await page.mouse.click(p.x, p.y);
    p = await at(page, 8, -12, 3.6); // top of the battery behind the board
    await page.mouse.move(p.x, p.y);
    await expect(notes(page)).toContainText('short circuit');
    await page.keyboard.press('Control+z');

    // Right click on the resistor body opens its window.
    p = await at(page, 5, 5, 0.5);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(page.locator('.inspector')).toContainText('Resistor');
    await page.keyboard.press('Escape');
    await page.mouse.dblclick(p.x, p.y);
    await expect(page.locator('.inspector')).toHaveCount(0);

    // Drag the LED one column right: it leaves the resistor's strip and goes dark.
    p = await at(page, 7.5, 7, 1.5);
    const q = await at(page, 9.5, 6, 0); // the grab point is above the LED's pins
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(q.x, q.y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => dots(page)).toBe(0);
    expect(errors).toEqual([]);
  });

  test('a breadboard drags by its grab handle: moves with its parts and wires, Esc cancels, undo puts it back', async ({ page }) => {
    test.setTimeout(90_000); // CI renders WebGL in software
    // About 85 frames, each one seconds long in software WebGL at full quality: at Low (one pixel per CSS pixel, no
    // shadows) the test stays well inside its time on CI. What it checks does not depend on the quality.
    await page.addInitScript(() => localStorage.setItem('breadboard-settings', JSON.stringify({ quality3d: 'low' })));
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await menu(page, 'Circuits', 'LED with resistor');
    await menu(page, 'Edit', 'Add breadboard');
    await wire(page, [4, 0], [36, 3]); // + rail of the first board to A4 of the second one
    const w = page.locator('[data-wire]').last();
    await page.keyboard.press('v');
    await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
    type S = { draggedBoard(): { k: number; x: number; y: number } | null };
    const dragged = () => page.evaluate(() => (window as unknown as { scene3d: S }).scene3d.draggedBoard());
    // The right edge (frame) of the second board (33 columns right of the first one).
    const grip = await at(page, 33 + 30.2, 8.5, 0);
    await page.mouse.move(grip.x, grip.y);
    await expect(page.getByRole('tooltip')).toContainText('Breadboard 2');
    await expect(page.getByLabel('Breadboard 3D')).toHaveCSS('cursor', 'grab');
    // Esc while dragging: back where it was.
    await page.mouse.down();
    let to = await at(page, 29.9, 8.5 + 22, 0.3);
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await expect.poll(dragged).toEqual({ k: 1, x: 0, y: 22 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await dragged()).toBeNull();
    // Dragged below the first board (snapped in line with it) and dropped.
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    to = await at(page, 30.4, 8.5 + 22.6, 0.3);
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await expect.poll(dragged).toEqual({ k: 1, x: 0, y: 22 });
    await page.mouse.up();
    expect(await dragged()).toBeNull();
    // The 2D view shows the result: the wire still ends in A4 of the second board.
    await page.keyboard.press('v');
    await expect(hole(page, 3, 25)).toBeVisible();
    await expect(w).toHaveAttribute('aria-label', 'Wire top + rail – B2 A4');
    await expect(w).toHaveAttribute('d', 'M4 0 L3 25');
    await page.keyboard.press('Control+z');
    await expect(w).toHaveAttribute('d', 'M4 0 L36 3');
    await page.keyboard.press('Control+y');
    await expect(w).toHaveAttribute('d', 'M4 0 L3 25');
    await page.keyboard.press('Control+z');
    await expect(hole(page, 36, 3)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('R while a breadboard is dragged turns it and keeps it under the mouse, shown once', async ({ page }) => {
    test.setTimeout(90_000); // CI renders WebGL in software
    await page.addInitScript(() => localStorage.setItem('breadboard-settings', JSON.stringify({ quality3d: 'low' })));
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await menu(page, 'Circuits', 'LED with resistor');
    await menu(page, 'Edit', 'Add breadboard');
    await page.keyboard.press('v');
    await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
    type S = { draggedBoard(): { k: number; x: number; y: number } | null; layout: { x: number; y: number; r?: number }[] };
    const dragged = () => page.evaluate(() => (window as unknown as { scene3d: S }).scene3d.draggedBoard());
    const layout = () => page.evaluate(() => (window as unknown as { scene3d: S }).scene3d.layout.map((b) => ({ ...b })));
    const grip = await at(page, 33 + 30.2, 8.5, 0);
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + 3, grip.y + 2, { steps: 3 });
    await expect.poll(dragged).not.toBeNull();
    await page.keyboard.press('r');
    // Turned where it was dropped, and picked up again: one board, the turned one, follows the mouse.
    await expect.poll(async () => (await layout())[1]?.r).toBe(1);
    await expect.poll(async () => (await dragged())?.k).toBe(1);
    const d = (await dragged())!;
    expect({ x: d.x, y: d.y }).toEqual({ x: (await layout())[1].x, y: (await layout())[1].y });
    await page.mouse.up();
    expect(await dragged()).toBeNull();
    expect((await layout())[1].r).toBe(1);
    expect(errors).toEqual([]);
  });

  test('draws frames only while something changes or moves', async ({ page }) => {
    test.setTimeout(90_000); // CI renders WebGL in software
    const frames = () => page.evaluate(() => (window as unknown as { scene3d: { frames: number } }).scene3d.frames);
    await page.goto('/');
    await menu(page, 'Circuits', 'LED with resistor');
    await page.keyboard.press('v');
    await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => dots(page)).toBeGreaterThan(10);
    // Running with current dots: frames keep coming.
    const f0 = await frames();
    await expect.poll(frames, { timeout: 20_000 }).toBeGreaterThan(f0 + 2);
    // Paused and idle: no new frames.
    await page.getByRole('button', { name: /Pause/ }).click();
    await expect.poll(() => dots(page)).toBe(0);
    await page.waitForTimeout(1000);
    const idle = await frames();
    await page.waitForTimeout(1500);
    expect(await frames()).toBe(idle);
    // Orbiting the camera (dragging with the right mouse button) draws again.
    const box = (await page.getByLabel('Breadboard 3D').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 20, { steps: 5 });
    await page.mouse.up({ button: 'right' });
    await expect.poll(frames, { timeout: 20_000 }).toBeGreaterThan(idle);
  });

  test('a big circuit: wire routes are kept while nothing moves, looks share materials, a slow turning view gets sharp again', async ({ page }) => {
    test.setTimeout(120_000); // CI renders WebGL in software
    await page.goto('/');
    await menu(page, 'Circuits', 'Ten boards');
    await page.keyboard.press('v');
    await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
    type M = { isMesh?: boolean; material: { uuid: string } };
    type S = { frames: number; routes: { map: object } | null; wires: { children: object[]; traverse(f: (o: M) => void): void }; renderer: { getPixelRatio(): number }; setRough(on: boolean): void; sharpen(): void };
    await page.waitForFunction(() => ((window as unknown as { scene3d?: S }).scene3d?.wires.children.length ?? 0) > 100, null, { timeout: 30_000 });
    const got = await page.evaluate(async () => {
      const s = (window as unknown as { scene3d: S }).scene3d;
      const [map, f0] = [s.routes!.map, s.frames];
      while (s.frames < f0 + 4) await new Promise((r) => setTimeout(r, 100)); // the simulation updates the view
      const used = new Set<string>();
      s.wires.traverse((o) => o.isMesh && used.add(o.material.uuid));
      const full = s.renderer.getPixelRatio();
      s.setRough(true);
      const rough = s.renderer.getPixelRatio();
      s.sharpen();
      return { kept: s.routes!.map === map, materials: used.size, full, rough };
    });
    expect(got.kept).toBe(true);
    expect(got.materials).toBeLessThan(12);
    expect(got.rough).toBeLessThan(got.full);
    await expect.poll(() => page.evaluate(() => (window as unknown as { scene3d: S }).scene3d.renderer.getPixelRatio()), { timeout: 20_000 }).toBe(got.full);
  });

  test.describe('on a high-density screen', () => {
    test.use({ deviceScaleFactor: 2 });
    test('3D quality in the options: Balanced, Low without shadows at one pixel per CSS pixel, High', async ({ page }) => {
      test.setTimeout(180_000); // CI renders WebGL in software, and High (the default) at 2× takes seconds a frame
      type S = { renderer: { getPixelRatio(): number }; sun: { castShadow: boolean } };
      const state = () => page.evaluate(() => {
        const s = (window as unknown as { scene3d: S }).scene3d;
        return { ratio: s.renderer.getPixelRatio(), shadows: s.sun.castShadow };
      });
      await page.goto('/');
      await menu(page, 'Circuits', 'LED with resistor');
      await page.keyboard.press('v');
      await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
      await expect.poll(state, { timeout: 30_000 }).toEqual({ ratio: 2, shadows: true }); // High by default
      await menu(page, 'Options', 'Options');
      await page.getByLabel('3D quality').selectOption('low');
      await expect.poll(state, { timeout: 30_000 }).toEqual({ ratio: 1, shadows: false });
      await page.getByLabel('3D quality').selectOption('high');
      await expect.poll(state, { timeout: 30_000 }).toEqual({ ratio: 2, shadows: true }); // a frame at 2× takes seconds in software WebGL
    });
  });
});

test('schematic view: draws the example, wiring on the schematic rebuilds the breadboard', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).click();
  const sch = page.getByRole('application', { name: 'Schematic' });
  for (const id of ['bat', 'r', 'd']) await expect(sch.locator(`[data-sym="${id}"]`)).toBeVisible();
  await expect(sch.locator('[data-sym^="$"]')).toHaveCount(2); // ground symbols
  const led = sch.locator('[data-sym="d"]');
  await led.click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/2\d\.\d mA/);
  await page.keyboard.press('Escape');
  // Hovering a wire shows the voltage of its net.
  const wire = sch.getByRole('button', { name: /Wire to (r\.b|d\.a)/ });
  await wire.hover({ force: true }); // a straight line has a flat box
  await expect(page.getByRole('tooltip')).toContainText(/Net · \d/);
  // Delete the wire between the resistor and the LED: the LED goes dark, on the board too.
  await wire.click({ force: true });
  await page.keyboard.press('Delete');
  await expect(sch.locator('polyline.hit')).toHaveCount(3);
  await led.click({ button: 'right' });
  await expect(page.locator('.inspector')).not.toContainText(/\d mA/);
  await page.keyboard.press('Escape');
  // Wire it again pin to pin: it lights up.
  await sch.locator('[data-pin="r.b"]').click();
  await sch.locator('[data-pin="d.a"]').click();
  await led.click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/2\d\.\d mA/);
  await page.keyboard.press('Escape');
  // A part added in the schematic view is on the breadboard as well; the link keeps the schematic.
  await addPart(page, 'Resistor');
  await expect(sch.locator('[data-sym="resistor1"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Breadboard' }).click();
  await expect(page.locator('[data-part="resistor1"]')).toBeVisible();
  await page.waitForTimeout(600);
  await page.goto(page.url());
  await page.getByRole('tab', { name: 'Schematic' }).click();
  await expect(page.locator('[data-sym="resistor1"]')).toBeVisible();
});

test('schematic view: the left button draws a box that selects several symbols, which move together; the right button drags the view', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).click();
  const sch = page.getByRole('application', { name: 'Schematic' });
  const [r, d] = [sch.locator('[data-sym="r"]'), sch.locator('[data-sym="d"]')];
  await expect(d).toBeVisible();
  // A box from empty space round the resistor and the LED.
  const [br, bd] = [(await r.boundingBox())!, (await d.boundingBox())!];
  const x0 = Math.min(br.x, bd.x) - 4, y0 = Math.min(br.y, bd.y) - 4;
  const x1 = Math.max(br.x + br.width, bd.x + bd.width) + 4, y1 = Math.max(br.y + br.height, bd.y + bd.height) + 4;
  // Start on empty space (not on a wire or a pin) just outside the box's corner.
  const start = await page.evaluate(([x, y]) => {
    for (let k = 0; k < 40; k++) {
      const [px, py] = [x - k * 3, y - k * 3];
      if ((document.elementFromPoint(px, py) as Element | null)?.matches('svg[aria-label="Schematic"]')) return [px, py];
    }
    return [x, y];
  }, [x0, y0]);
  await page.mouse.move(start[0], start[1]);
  await page.mouse.down();
  await page.mouse.move((start[0] + x1) / 2, (start[1] + y1) / 2, { steps: 3 });
  await expect(sch.locator('rect.marquee')).toHaveCount(1);
  await page.mouse.move(x1, y1, { steps: 3 });
  await page.mouse.up();
  await expect(r).toHaveClass(/selected/);
  await expect(d).toHaveClass(/selected/);
  await expect(page.locator('.hint')).toContainText(/\d selected/);
  // The arrow keys move all of them.
  const [tr, td] = [await r.getAttribute('transform'), await d.getAttribute('transform')];
  await page.keyboard.press('ArrowRight');
  await expect(r).not.toHaveAttribute('transform', tr!);
  await expect(d).not.toHaveAttribute('transform', td!);
  // The right button drags the view and keeps the selection.
  const vb = await sch.getAttribute('viewBox');
  await page.mouse.move(start[0], start[1]);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(start[0] + 60, start[1] + 40, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  await expect(sch).not.toHaveAttribute('viewBox', vb!);
  await expect(r).toHaveClass(/selected/);
  await expect(page.locator('.inspector')).toHaveCount(0); // no part window after a drag
  // A click on empty space clears the selection.
  await page.mouse.click(start[0], start[1]);
  await expect(sch.locator('.sym.selected')).toHaveCount(0);
});

test('schematic view: a wire drawn from the middle of a wire joins its net, on the breadboard too', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).click();
  const sch = page.getByRole('application', { name: 'Schematic' });
  await addPart(page, 'Resistor');
  await expect(sch.locator('[data-sym="resistor1"]')).toBeVisible();
  // Its far end to ground first: no current yet (the other end is open).
  await sch.locator('[data-pin="resistor1.b"]').click();
  await sch.locator('[data-pin="bat.neg"]').click();
  const inspect = async () => {
    await sch.locator('[data-sym="resistor1"]').click({ button: 'right' });
    const text = await page.locator('.inspector').innerText();
    await page.keyboard.press('Escape');
    return text;
  };
  expect(await inspect()).not.toMatch(/\d mA/);
  // Click the middle of the wire between the resistor and the LED, then the new resistor's free pin.
  const wire = sch.locator('polyline.wire[data-branch="d.a"], polyline.wire[data-branch="r.b"]').first();
  const pts = (await wire.getAttribute('points'))!.split(' ').map((p) => p.split(',').map(Number));
  const [a, b] = [pts[0], pts[1]];
  const mid = await page.evaluate(
    ([x, y]) => {
      const svg = document.querySelector('svg[aria-label="Schematic"]') as SVGSVGElement;
      const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
      return { x: p.x, y: p.y };
    },
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
  );
  await page.mouse.click(mid.x, mid.y);
  await expect(sch.locator('circle.junction.start')).toHaveCount(1);
  await expect(page.locator('.hint')).toContainText('Click another pin or a wire');
  await sch.locator('[data-pin="resistor1.a"]').click();
  await expect(sch.locator('circle.junction.start')).toHaveCount(0);
  // The net of the LED's anode now has the new resistor: a junction dot, and current through it on the board.
  await expect(sch.locator('circle.junction:not(.start)')).not.toHaveCount(0);
  await expect.poll(inspect).toMatch(/\d mA/);
  await page.getByRole('tab', { name: 'Breadboard' }).click();
  await page.locator('[data-part="resistor1"]').click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/\d mA/);
});

test('save to a file, open it again, invalid files show a message, the circuit comes back after a reload', async ({ page }, info) => {
  // Without the browser's own Save as window (as in Firefox): the Save window ends in a download.
  await page.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  // Ctrl+S asks first: the file name and the format.
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog', { name: 'Save' });
  await expect(dialog.getByLabel('File name')).toHaveValue('circuit');
  await expect(dialog.getByRole('radio', { name: /Circuit/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+s');
  await dialog.getByRole('radio', { name: /SVG picture/ }).check();
  const [svg] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save', exact: true }).click()]);
  expect(svg.suggestedFilename()).toBe('circuit.svg');
  await page.keyboard.press('Control+s');
  await expect(dialog.getByRole('radio', { name: /SVG picture/ })).toBeChecked(); // the last format again
  await dialog.getByRole('radio', { name: /Circuit/ }).check();
  await dialog.getByLabel('File name').fill('led');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByLabel('File name').press('Enter')]);
  expect(download.suggestedFilename()).toBe('led.circuit.json');
  const file = info.outputPath('led.circuit.json');
  await download.saveAs(file);
  await menu(page, 'File', 'New (empty board)');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
  await chooser.setFiles(file);
  await expect(page.locator('[data-part]')).toHaveCount(3);
  await expect(page.getByRole('status').filter({ hasText: 'Opened led.circuit.json' })).toBeVisible();
  // A file that is not a circuit: the SPICE netlist.
  const [cir] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export SPICE netlist')]);
  expect(cir.suggestedFilename()).toBe('led.cir');
  const netlist = info.outputPath('led.cir');
  await cir.saveAs(netlist);
  const [bad] = await Promise.all([page.waitForEvent('filechooser'), menu(page, 'File', 'Open file')]);
  await bad.setFiles(netlist);
  await expect(page.getByRole('alert')).toContainText('not a circuit file');
  await expect(page.locator('[data-part]')).toHaveCount(3);
  // Autosave: the page without a circuit in its link shows the last circuit.
  await page.waitForTimeout(800);
  await page.goto('/');
  await expect(page.locator('[data-part]')).toHaveCount(3);
  const [png] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export board as PNG')]);
  expect(png.suggestedFilename()).toBe('circuit-board.png');
});

test('scopes: view a part and a hole in scope panes, combine them, keep them in the link, remove them', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Signal generator and oscilloscope');
  const scope = (n: number) => page.getByRole('region', { name: `Scope ${n}` });
  // The resistor from its window: a new pane with its voltage and current.
  await page.locator('[data-part="r"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  await expect(scope(1)).toBeVisible();
  await expect(scope(1).locator('b[data-unit="V"]')).toContainText(/\d V$/);
  await expect(scope(1).locator('b[data-unit="A"]')).toContainText(/A$/);
  // A hole (the input column, below the resistor) in a second pane, then combined into the first.
  await hole(page, 10, 6).click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText('Hole D11');
  await page.getByRole('button', { name: 'View in scope' }).click();
  await expect(scope(2)).toContainText('D11');
  await page.getByRole('button', { name: 'Scope 2 menu' }).click();
  await page.getByRole('menu').getByLabel('Combine with').selectOption('0');
  await expect(scope(2)).toHaveCount(0);
  await expect(scope(1)).toContainText('D11');
  // The board gets less room, the page does not scroll.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  // The link keeps the scopes.
  await page.waitForTimeout(600);
  await page.goto(page.url());
  await expect(scope(1)).toContainText('D11');
  await page.getByRole('button', { name: 'Scope 1 menu' }).click();
  await page.getByRole('button', { name: 'Remove scope' }).click();
  await expect(scope(1)).toHaveCount(0);
  // Undo brings it back.
  await page.keyboard.press('Control+z');
  await expect(scope(1)).toBeVisible();
});

test('a burnt LED is marked on the board, the 3D view and the schematic; the problems list selects it', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  const problems = page.getByRole('button', { name: /problem/i });
  await expect(problems).toBeDisabled(); // a correct circuit: nothing to list
  await wire(page, [3, 4], [7, 3]); // past the resistor: the LED is straight on the battery
  await expect(page.locator('[data-burnt="d"]')).toBeVisible();
  await expect(page.locator('[data-part="d"] .burnt')).toHaveCount(1);
  await page.mouse.click(5, 300); // nothing selected
  await expect(page.locator('[data-part="d"]')).not.toHaveClass(/selected/);
  await problems.click();
  await expect(page.getByRole('list', { name: 'Problems' })).toContainText('Fix: Put a 470 Ω resistor in series with the LED');
  await page.getByRole('list', { name: 'Problems' }).getByRole('button', { name: /burnt out/ }).click();
  await expect(page.locator('[data-part="d"]')).toHaveClass(/selected/);
  await page.getByRole('tab', { name: 'Schematic' }).click();
  await expect(page.locator('[data-burnt="d"]')).toBeVisible();
  await expect(page.locator('[data-sym="d"]')).toHaveClass(/burnt/);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { scene3d: { burntBadges(): string[] } }).scene3d.burntBadges())).toEqual(['d']);
});

test('Save window: the browser\'s own Save as window gets the file when there is one', async ({ page }) => {
  // A stand-in for showSaveFilePicker that keeps what is written.
  await page.addInitScript(() => {
    const w = window as unknown as { saved: { name: string; types: unknown; text: string }[]; showSaveFilePicker: unknown };
    w.saved = [];
    w.showSaveFilePicker = async (o: { suggestedName: string; types: unknown }) => ({
      name: o.suggestedName,
      createWritable: async () => {
        const parts: Blob[] = [];
        return { write: async (b: Blob) => void parts.push(b), close: async () => void w.saved.push({ name: o.suggestedName, types: o.types, text: await new Blob(parts).text() }) };
      },
    });
  });
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await menu(page, 'File', 'Save');
  const dialog = page.getByRole('dialog', { name: 'Save' });
  await dialog.getByRole('radio', { name: /SPICE netlist/ }).check();
  await dialog.getByLabel('File name').fill('my led.cir');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved my led.cir' })).toBeVisible();
  const saved = await page.evaluate(() => (window as unknown as { saved: { name: string; text: string }[] }).saved);
  expect(saved).toHaveLength(1);
  expect(saved[0].name).toBe('my led.cir');
  expect(saved[0].text).toContain('.end');
});

test('keys: V switches 2D/3D, P the schematic, Space pauses and runs the simulation', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  const board2d = page.getByRole('application', { name: 'Breadboard' });
  const sch = page.getByRole('application', { name: 'Schematic' });
  await page.keyboard.press('p');
  await expect(sch).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Schematic' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('p');
  await expect(board2d).toBeVisible();
  await page.keyboard.press('v');
  await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: '3D', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // From the schematic, V and P go back to the breadboard as it was: 3D.
  await page.keyboard.press('p');
  await expect(sch).toBeVisible();
  await page.keyboard.press('v');
  await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('v');
  await expect(board2d).toBeVisible();
  // Space: pause and run; the button too, and Space after clicking it does not toggle twice.
  const sim = page.locator('button.sim').first();
  await expect(sim).toContainText('Pause');
  await page.keyboard.press(' ');
  await expect(sim).toContainText('Run');
  await sim.click();
  await expect(sim).toContainText('Pause');
  await page.keyboard.press(' ');
  await expect(sim).toContainText('Run');
  await page.keyboard.press(' ');
  await expect(sim).toContainText('Pause');
});

test('right click in the components panel shows the pinout', async ({ page }) => {
  await page.goto('/');
  await panel(page).getByRole('button', { name: '555 timer', exact: true }).click({ button: 'right' });
  const pinout = page.getByRole('dialog', { name: 'Pinout of NE555 timer' });
  await expect(pinout).toBeVisible();
  await expect(pinout.getByRole('listitem')).toHaveCount(8);
  await expect(pinout.getByRole('listitem').nth(1)).toContainText('TRIG');
  await expect(pinout.getByRole('listitem').nth(1)).toContainText('starts when it falls below ⅓');
  await expect(page.locator('[data-part]')).toHaveCount(0); // nothing added
  await page.keyboard.press('Escape');
  await expect(pinout).toBeHidden();
  await panel(page).getByRole('button', { name: 'Relay 5 V', exact: true }).click({ button: 'right' });
  await expect(page.getByRole('dialog', { name: 'Pinout of Relay 5 V' })).toContainText('NO (closed when on)');
});

test('potentiometer: set and shown as the resistance on each side of the wiper', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Potentiometer dimmer');
  const pot = page.locator('[data-part="pot"]');
  await pot.hover();
  await expect(page.getByRole('tooltip')).toContainText(/1–2: .*Ω · 2–3: .*Ω/);
  await pot.click({ button: 'right' });
  const win = page.locator('.inspector');
  const field = win.getByRole('textbox').nth(1);
  await field.fill('200');
  await field.press('Tab');
  await expect(win.locator('.detail')).toContainText('1–2: 200 Ω · 2–3: 800 Ω');
  await expect(win.getByRole('slider', { name: 'Resistance 1–2 (leg 1 to wiper)' })).toHaveValue('0.2');
});

test('scope pane: a fixed scale for each axis from the menu', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Signal generator and oscilloscope');
  await page.locator('[data-part="r"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  await page.getByRole('button', { name: 'Scope 1 menu' }).click();
  const m = page.getByRole('menu', { name: 'Scope 1 menu' });
  await expect(m.getByLabel('Voltage up to')).toHaveValue('auto');
  await m.getByLabel('Voltage up to').selectOption('10');
  await expect(m.getByLabel('Automatic scale')).not.toBeChecked();
  await m.getByLabel('Current up to').selectOption('0.01');
  await expect(m.getByLabel('Current up to')).toHaveValue('0.01');
  await page.getByRole('button', { name: 'Scope 1 menu' }).click(); // closes the menu
  await page.waitForTimeout(600);
  await page.goto(page.url());
  await page.getByRole('button', { name: 'Scope 1 menu' }).click();
  await expect(m.getByLabel('Voltage up to')).toHaveValue('10');
  await m.getByLabel('Voltage up to').selectOption('auto');
  await expect(m.getByLabel('Current up to')).toHaveValue('0.01');
});

test('instrument front panels: Square on the generator, RUN/STOP on the oscilloscope', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Op-amp amplifier');
  /** Clicks a panel point (panel units: x from the left edge, y up from the bottom) of an instrument. */
  const click = async (id: string, width: number, x: number, y: number) => {
    const b = (await page.locator(`[data-part="${id}"]`).boundingBox())!;
    const k = b.width / width;
    await page.mouse.click(b.x + x * k, b.y + b.height + y * k);
  };
  const gen = page.locator('[data-part="gen"]');
  await expect(gen).toHaveAttribute('aria-label', /sine/);
  await click('gen', 14, 2.5, -1.1); // Square
  await expect(gen).toHaveAttribute('aria-label', /square/);
  await expect(gen).toContainText('CH1 Square');
  const osc = page.locator('[data-part="osc"]');
  /** The run state shown on the screen (the RUN/STOP key's own label is not it). */
  const stopped = osc.locator('text', { hasText: /^STOP$/ });
  await expect(stopped).toHaveCount(0);
  await click('osc', 20, 17.4, -8.3); // RUN/STOP
  await expect(stopped).toHaveCount(1);
  // The buttons show a hand cursor and a tip.
  const b = (await osc.boundingBox())!;
  await page.mouse.move(b.x + (17.4 * b.width) / 20, b.y + b.height - (8.3 * b.width) / 20);
  await expect(page.getByRole('tooltip')).toContainText('Stopped');
  await expect(osc).toHaveCSS('cursor', 'pointer');
  // Undo brings the scope back to running.
  await page.keyboard.press('Control+z');
  await expect(stopped).toHaveCount(0);
});

test('breadboards move like blocks: drag one below the other, its wire stays connected, undo puts it back', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await menu(page, 'Edit', 'Add breadboard');
  await wire(page, [4, 0], [36, 3]); // + rail of the first board to A4 of the second one (33 columns to the right)
  const w = page.locator('[data-wire]').last();
  await expect(w).toHaveAttribute('aria-label', 'Wire top + rail – B2 A4');
  // Drag the second board by its handle until its handle is 22 rows below the first board's handle.
  const [from, to] = [await page.locator('[data-board="1"]').boundingBox(), await page.locator('[data-board="0"]').boundingBox()];
  const [a, b] = [await hole(page, 0, 3).boundingBox(), await hole(page, 0, 4).boundingBox()];
  const pitch = b!.y - a!.y;
  await page.mouse.move(from!.x + 5, from!.y + 5);
  await page.mouse.down();
  await page.mouse.move(to!.x + 5, to!.y + 5 + 22 * pitch, { steps: 12 });
  await page.mouse.up();
  await expect(hole(page, 3, 25)).toBeVisible(); // A4 of the second board, now below the first
  await expect(hole(page, 36, 3)).toHaveCount(0);
  await expect(w).toHaveAttribute('aria-label', 'Wire top + rail – B2 A4');
  await expect(w).toHaveAttribute('d', 'M4 0 L3 25');
  await page.keyboard.press('Control+z');
  await expect(hole(page, 36, 3)).toBeVisible();
  await expect(w).toHaveAttribute('d', 'M4 0 L36 3');
});

test('each part\'s box covers the body of its 2D drawing, and no more', async ({ page }) => {
  // One of every part (and the variants whose drawing changes size), far apart.
  const list = [...Object.values(PART).map((d) => ({ type: d.type, p: d.defaults })), { type: 'electrolytic', p: { capacitance: 1e-7 } }, { type: 'electrolytic', p: { capacitance: 1e-2 } }, { type: 'reed', p: { magnet: 1 } }, { type: 'label', p: { name: 'GND' } }];
  const parts = list.map((q, k) => ({ id: `p${k}`, type: q.type, x: k * 30, y: 60, rot: 0, p: q.p }));
  await page.goto('/#' + lz.compressToEncodedURIComponent(JSON.stringify({ parts, wires: [] })));
  await expect(page.locator('[data-part]')).toHaveCount(parts.length);
  const drawn = await page.evaluate(() => {
    // A close view: the opening one shows every part that lies beside the board, and letters that small measure wider.
    document.querySelector('[data-part]')!.closest('svg')!.setAttribute('viewBox', '0 0 40 40');
    return [...document.querySelectorAll<SVGGElement>('[data-part] > g')].map((g) => {
      const id = g.parentElement!.dataset.part!;
      const copy = g.cloneNode(true) as SVGGElement;
      g.parentElement!.appendChild(copy);
      // Glow and legs are not part of the body.
      copy.querySelectorAll('[filter], [stroke="#a8a8a8"]').forEach((e) => e.remove());
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      const walk = (el: Element) => {
        for (const c of el.children as HTMLCollectionOf<SVGGraphicsElement>) {
          if (c.tagName === 'g' && !c.getAttribute('transform')) { walk(c); continue; }
          if (!c.getBBox) continue;
          const bb = c.getBBox();
          if (!bb.width && !bb.height) continue;
          const m = copy.getScreenCTM()!.inverse().multiply(c.getScreenCTM()!);
          const sw = parseFloat(c.getAttribute('stroke-width') ?? '0') / 2;
          for (const [x, y] of [[bb.x, bb.y], [bb.x + bb.width, bb.y], [bb.x, bb.y + bb.height], [bb.x + bb.width, bb.y + bb.height]]) {
            const p = new DOMPoint(x, y).matrixTransform(m);
            box.splice(0, 4, Math.min(box[0], p.x - sw), Math.min(box[1], p.y - sw), Math.max(box[2], p.x + sw), Math.max(box[3], p.y + sw));
          }
        }
      };
      walk(copy);
      copy.remove();
      return { id, box };
    });
  });
  for (const { id, box } of drawn) {
    const inst = parts.find((p) => p.id === id)!;
    const def = PART[inst.type];
    const want: Box = typeof def.box === 'function' ? def.box({ ...def.defaults, ...inst.p }) : def.box;
    const name = `${inst.type} ${JSON.stringify(inst.p)}: drawn ${box.map((v) => v.toFixed(2))}, box ${want}`;
    // The box holds the drawing (0.06 for rounding), and is at most 0.4 larger on any side.
    for (const k of [0, 1]) expect(want[k], name).toBeLessThanOrEqual(box[k] + 0.06);
    for (const k of [2, 3]) expect(want[k], name).toBeGreaterThanOrEqual(box[k] - 0.06);
    for (const k of [0, 1]) expect(want[k], name).toBeGreaterThanOrEqual(box[k] - 0.4);
    for (const k of [2, 3]) expect(want[k], name).toBeLessThanOrEqual(box[k] + 0.4);
  }
});

test('logic chips: a NAND chip from the Digital group goes on the board; its pinout says what each pin does', async ({ page }) => {
  await page.goto('/');
  // One "NAND gate" entry: a 74HC00, and the CD4011 (another pinout) in its Model list.
  const nand = panel(page).getByRole('button', { name: 'NAND gate', exact: true });
  await expect(panel(page).getByRole('button', { name: 'CD4011 quad NAND gate', exact: true })).toHaveCount(0);
  await nand.click();
  await expect(page.locator('[data-part="74hc001"]')).toBeVisible();
  await nand.click({ button: 'right' });
  const pinout = page.getByRole('dialog', { name: 'Pinout of 74HC00 quad NAND gate' });
  await expect(pinout.getByRole('listitem')).toHaveCount(14);
  await expect(pinout.getByRole('listitem').nth(2)).toContainText('1Y');
  await expect(pinout.getByRole('listitem').nth(2)).toContainText('low only when both inputs are high');
  await expect(pinout.getByRole('listitem').nth(13)).toContainText('VCC');
  await page.keyboard.press('Escape');
  // Model → CD4011: the same part becomes the CMOS 4000 chip.
  await page.locator('[data-part="74hc001"]').click({ button: 'right' });
  await page.getByRole('region', { name: 'Properties' }).getByLabel('Model').selectOption({ label: 'CD4011' });
  await expect(page.locator('[data-part="74hc001"]')).toHaveAttribute('aria-label', /CD4011 quad NAND gate/);
});

test('overlays: voltage and logic levels of the NAND latch follow SET and RESET; a scope shows them as logic channels', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'NAND latch');
  await page.keyboard.press('l'); // voltage and logic levels overlay
  await expect(page.getByRole('button', { name: /^Overlays/ })).toContainText('2'); // current flow and voltage
  // At power-on the latch has settled one way: the supply rail is at 9 V (green), not 0 V everywhere.
  await expect(hole(page, 5, 0)).toHaveAttribute('data-logic', 'H');
  await expect(hole(page, 5, 0)).toHaveCSS('fill', 'rgb(0, 190, 40)');
  /** Holds a push button down for a moment. */
  const press = async (id: string) => {
    const b = (await page.locator(`[data-part="${id}"]`).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(300);
    await page.mouse.up();
    await page.mouse.move(5, 300);
  };
  // Q is pin 3 (column 6, strip of hole 5,13); /Q pin 4.
  const q = hole(page, 5, 13);
  await press('set');
  await expect(q).toHaveAttribute('data-logic', 'H');
  await expect(page.locator('[data-pin-level="u.3"]')).toHaveAttribute('data-logic', 'H');
  await expect(page.locator('[data-pin-level="u.4"]')).toHaveAttribute('data-logic', 'L');
  await expect(hole(page, 5, 1)).toHaveAttribute('data-logic', 'L'); // − rail
  await expect(hole(page, 5, 1)).toHaveCSS('fill', 'rgb(128, 128, 128)'); // 0 V: gray
  // Q in a scope, shown as a logic channel (the scope's ⋯ menu).
  await hole(page, 5, 14).click({ button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  await page.getByRole('button', { name: 'Scope 1 menu' }).click();
  await page.getByRole('menu', { name: 'Scope 1 menu' }).getByLabel('Logic channels').click();
  const pane = page.getByRole('region', { name: 'Scope 1 (logic)' });
  await expect(pane).toBeVisible();
  const channel = pane.locator('[data-channel="h:5,14"]');
  await expect(channel).toHaveAttribute('data-bit', '1');
  await press('reset');
  await expect(q).toHaveAttribute('data-logic', 'L');
  await expect(page.locator('[data-pin-level="u.3"]')).toHaveAttribute('data-logic', 'L');
  await expect(channel).toHaveAttribute('data-bit', '0');
  // The schematic shows the levels too; L switches the overlay off.
  await page.keyboard.press('p');
  await expect(page.locator('[data-branch][data-logic="L"]').first()).toBeAttached();
  await page.keyboard.press('p');
  await page.keyboard.press('l');
  await expect(q).not.toHaveAttribute('data-logic', /./);
  // The logic view of the scope is saved with the circuit (link).
  await page.waitForTimeout(400);
  expect(lz.decompressFromEncodedURIComponent(new URL(page.url()).hash.slice(1))).toContain('"logic":true');
});

test('overlays: current values with arrows, current dots in the schematic, warnings at a loose pin', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.keyboard.press('3'); // current values
  await expect(page.locator('[data-part-current]').first()).toContainText('mA');
  await expect(page.locator('.amp-arrow').first()).toBeAttached();
  // A resistor alone in a free corner of the board: both legs connected to nothing.
  await page.keyboard.press('5');
  await addPart(page, 'Resistor');
  await expect(page.locator('[data-warning^="r"]').first()).toBeAttached();
  // The schematic has moving current dots.
  await page.keyboard.press('p');
  await expect(page.locator('.dots g.flow').first()).toBeAttached();
  await expect(page.locator('[data-part-current]').first()).toContainText('mA');
});

test('pins only: the NUCLEO on the desk fades too and every pin of it is named', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'STM32 NUCLEO-G0B1RE');
  await page.keyboard.press('7');
  await expect(page.locator('[data-part="nucleo1"]')).toHaveClass(/pins-only/);
  await expect(page.locator('[data-tag^="nucleo1."]')).toHaveCount(108);
  await expect(page.locator('[data-tag="nucleo1.d13"]')).toHaveText('D13');
});

test('a placed wire end drags to another hole; dropped off the board it goes back; undo restores it', async ({ page }) => {
  await page.goto('/');
  await wire(page, [10, 14], [20, 3]);
  const center = async (x: number, y: number) => {
    const b = (await hole(page, x, y).boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2] as const;
  };
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
    await page.mouse.move(...to, { steps: 3 });
    await page.mouse.up();
  };
  const end = page.locator('[data-wire-end="w1.b"]');
  await drag(await center(20, 3), await center(23, 5));
  await expect(end).toHaveAttribute('cx', '23');
  await expect(end).toHaveAttribute('cy', '5');
  await expect(page.locator('[data-wire]')).toHaveCount(1);
  // Dropped where there is no hole: back where it was.
  const away = await center(23, 5);
  await drag(away, [away[0], away[1] - 300]);
  await expect(end).toHaveAttribute('cx', '23');
  await page.keyboard.press('Control+z');
  await page.locator('[data-wire="w1"]').dispatchEvent('focus');
  await expect(end).toHaveAttribute('cx', '20');
  await expect(end).toHaveAttribute('cy', '3');
});

test('Circuits menu is grouped; File → Insert saved circuit adds it on a board of its own', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Circuits', exact: true }).click();
  // Each group is a row that opens its own submenu to the side.
  for (const g of ['Basics', 'Transistors', 'Filters and power', 'Analog ICs', 'Digital']) {
    await page.getByRole('menuitem', { name: g }).hover();
    await expect(page.getByRole('menu', { name: g })).toBeVisible();
  }
  await page.getByRole('menuitem', { name: 'Basics' }).hover();
  await page.getByRole('menu', { name: 'Basics' }).getByRole('menuitem', { name: 'LED with resistor' }).click();
  const parts = await page.locator('[data-part]').count();
  const file = JSON.stringify({ parts: [{ id: 'R1', type: 'resistor', x: 2, y: 3, rot: 0, p: { resistance: 1000 } }], wires: [{ id: 'w1', a: { x: 2, y: 0 }, b: { x: 2, y: 2 }, color: 'red' }] });
  await page.locator('[data-insert-circuit]').setInputFiles({ name: 'one.circuit.json', mimeType: 'application/json', buffer: (globalThis as unknown as { Buffer: { from(s: string): never } }).Buffer.from(file) });
  await expect(page.locator('[data-part]')).toHaveCount(parts + 1);
  await expect(page.getByText('Breadboard 2', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-part]')).toHaveCount(parts);
});

test('generator keypad: typed on its keys and on the keyboard', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Op-amp amplifier');
  const gen = page.locator('[data-part="gen"]');
  // 2, ., 5, k on the panel keypad: 2.5 kHz.
  for (const [x, y] of [[9.92, -3.48], [9.92, -2.82], [9.92, -4.14], [9.92, -2.16]]) await panelClick(page, 'gen', 14, x, y);
  await expect(gen).toHaveAttribute('aria-label', /2\.5 kHz/);
  // The same with the computer's keyboard while the generator is selected: 300 Enter.
  await page.keyboard.type('300');
  await expect(gen).toContainText('300_');
  await page.keyboard.press('Enter');
  await expect(gen).toHaveAttribute('aria-label', /300 Hz/);
  await expect(page.locator('.inspector')).toHaveCount(0);
});

test('property windows can be pinned and moved; the potentiometer turns by its rotor', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Potentiometer dimmer');
  const pot = page.locator('[data-part="pot"]');
  await pot.click({ button: 'right' });
  const win = page.locator('.inspector');
  await win.getByTitle(/^Pin/).click();
  await expect(win).toHaveClass(/pinned/);
  // Dragged by its title bar, it moves; a click elsewhere leaves it open.
  const before = (await win.boundingBox())!;
  await page.mouse.move(before.x + 40, before.y + 12);
  await page.mouse.down();
  await page.mouse.move(before.x + 140, before.y + 72, { steps: 4 });
  await page.mouse.up();
  const after = (await win.boundingBox())!;
  expect(Math.round(after.x - before.x)).toBe(100);
  await page.mouse.click(5, 300);
  await expect(win).toHaveCount(1);
  // The wheel over the rotor turns it (the window follows).
  const field = win.getByRole('textbox', { name: /^Resistance 1–2/ });
  const was = await field.inputValue();
  const b = (await pot.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.45);
  await page.mouse.wheel(0, -100);
  await expect(field).not.toHaveValue(was);
  await win.getByRole('button', { name: 'Close' }).click();
  await expect(win).toHaveCount(0);
});

test('microcontrollers: a Pico runs a MicroPython example and talks in the serial monitor; a Nano runs Blink', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  const pico = page.locator('[data-part="pico1"]');
  await expect(pico).toBeVisible();
  await pico.click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of pico1' });
  // The default program blinks GP15 and says so.
  await expect(win.locator('pre.serial')).toContainText('Blink started', { timeout: 15000 });
  await win.getByLabel('Load an example').selectOption({ label: 'Serial monitor echo' });
  await expect(win.locator('pre.serial')).toContainText('Type something', { timeout: 15000 });
  await win.getByLabel('Text to send to the board').fill('abc');
  await win.getByRole('button', { name: 'Send' }).click();
  await expect(win.locator('pre.serial')).toContainText('1 : ABC', { timeout: 15000 });
  // Own code: an error is shown in the monitor.
  await win.getByLabel('MicroPython program').fill('print(undefined_name)\n');
  await win.getByRole('button', { name: /Run on the board/ }).click();
  await expect(win.locator('pre.serial')).toContainText('NameError', { timeout: 15000 });
  await win.getByRole('button', { name: 'Close' }).click();
  // The Nano takes the Pico's place on the board.
  await pico.click();
  await page.keyboard.press('Delete');
  await addPart(page, 'Arduino Nano');
  const nano = page.locator('[data-part="nano1"]');
  await nano.click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  await expect(page.getByRole('region', { name: 'Program of nano1' }).locator('pre.serial')).toContainText('Blink started', { timeout: 15000 });
});

test('Pico 2: runs its program on the RP2350 emulator, in code and in blocks', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico 2');
  await page.locator('[data-part="pico1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of pico1' });
  await expect(win.locator('pre.serial')).toContainText('Blink started', { timeout: 15000 });
  await win.getByLabel('MicroPython program').fill('import sys\nprint(sys.implementation._machine)\n');
  await win.getByRole('button', { name: /Run on the board/ }).click();
  await expect(win.locator('pre.serial')).toContainText('Raspberry Pi Pico2 with RP2350', { timeout: 15000 });
  await win.getByRole('button', { name: 'Blocks' }).click();
  await expect(win.getByRole('alert')).toContainText('edited by hand'); // the second click goes on
  await win.getByRole('button', { name: 'Blocks' }).click();
  await expect(win.getByLabel('Blocks program').getByText('forever')).toBeVisible({ timeout: 15000 });
  await win.getByRole('button', { name: /Run on the board/ }).click();
  await expect(win.getByText('Running: blocks.')).toBeVisible();
});

test('STM32: the NUCLEO board runs its program and its blue button reaches it', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'STM32 NUCLEO-G0B1RE');
  const board = page.locator('[data-part="nucleo1"]');
  await board.click({ button: 'right', position: { x: 60, y: 60 } });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of nucleo1' });
  await expect(win.locator('pre.serial')).toContainText('Click the blue button', { timeout: 15000 });
  await panelClick(page, 'nucleo1', 27.56, 10.53, -21.01); // B1
  await expect(win.locator('pre.serial')).toContainText('speed 2', { timeout: 15000 });
  await win.getByRole('button', { name: 'Blocks' }).click();
  await expect(win.getByLabel('Blocks program').getByText('forever')).toBeVisible({ timeout: 15000 });
});

test('Arduino: an own sketch compiles in the browser and runs; an error points at its line', async ({ page }) => {
  test.setTimeout(120_000); // the first compile downloads and starts the compiler
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.locator('[data-part="nano1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of nano1' });
  const sketch = win.getByLabel('Arduino sketch');
  await sketch.fill('void setup() {\n  Serial.begin(9600);\n  Serial.println("mine " + String(twice(21)))\n}\nvoid loop() {}\nint twice(int x) { return 2 * x; }\n');
  await win.getByRole('button', { name: /Compile and upload/ }).click();
  const error = win.getByRole('list', { name: 'Compiler messages' }).getByRole('button').first();
  await expect(error).toContainText(/Line [34]:/, { timeout: 60000 }); // the missing ';' (GCC names the line before or after)
  await sketch.fill('void setup() {\n  Serial.begin(9600);\n  Serial.println("mine " + String(twice(21)));\n}\nvoid loop() {}\nint twice(int x) { return 2 * x; }\n');
  await win.getByRole('button', { name: /Compile and upload/ }).click();
  await expect(win.getByText(/Uploaded: \d+ of 32256 bytes/)).toBeVisible({ timeout: 60000 });
  await expect(win.locator('pre.serial')).toContainText('mine 42', { timeout: 15000 });
});

test('blocks: a new Pico program made of blocks becomes MicroPython and runs', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  await page.locator('[data-part="pico1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of pico1' });
  await win.getByRole('button', { name: 'Blocks' }).click();
  await expect(win.getByLabel('Blocks program').getByText('forever')).toBeVisible({ timeout: 15000 });
  await win.getByRole('button', { name: /Run on the board/ }).click();
  await win.getByRole('button', { name: 'Code' }).click();
  await expect(win.getByLabel('MicroPython program')).toHaveValue(/while True:\n  pin25\.value\(1\)/);
  await expect(win.getByText('Running: blocks.')).toBeVisible();
});

test('a display shows what its program writes, in 2D and 3D', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Arduino Nano: character LCD with');
  // The lit dots of the glass: a path of more than 150 small squares once the text is there.
  const dots = page.locator('[data-part="lcd"] path');
  await expect.poll(async () => Math.max(0, ...(await dots.evaluateAll((l) => l.map((p) => (p.getAttribute('d') ?? '').split('M').length)))), { timeout: 20_000 }).toBeGreaterThan(150);
  await page.keyboard.press('v');
  await expect(page.getByLabel('Breadboard 3D')).toBeVisible({ timeout: 30_000 });
});
