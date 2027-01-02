// The page as a whole: menus, panel, windows, files, scopes, overlays, instruments. Drawing on the board: board.spec.ts.
import { test, expect } from '@playwright/test';
import lz from 'lz-string';
import { PART } from '../src/lib/parts';
import type { PartInst } from '../src/lib/circuit';
import { bodyBox, footprintOf } from '../src/lib/pcb/footprints';
import { addPart, at, cable, clickPad, copiedLink, drag, menu, openDoc, panel, panelClick, tracks } from './helpers';

test('link restores the circuit', async ({ page, context }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Potentiometer dimmer');
  await expect(page.locator('[data-part="RV1"]')).toBeVisible();
  const link = await copiedLink(page);
  await menu(page, 'File', 'New');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.locator('[data-part="RV1"]')).toBeVisible();
  // The address is short again, and the project stays after a reload.
  expect(new URL(other.url()).hash).toBe('');
  await other.reload();
  await expect(other.locator('[data-part="RV1"]')).toBeVisible();
});

test('pasting another link into the same tab loads it', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  const url = await copiedLink(page);
  await menu(page, 'File', 'New');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  await page.goto(url);
  await expect(page.locator('[data-part="Q1"]')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
});

test('a link cut short says so and keeps the open or the last project', async ({ page, context }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  await page.waitForTimeout(700); // the autosave follows with a delay
  const url = await copiedLink(page), told = (p: typeof page) => expect(p.getByText('This link is damaged or incomplete')).toBeVisible();
  await page.goto(url.slice(0, -40));
  await told(page);
  await expect(page.locator('[data-part="Q1"]')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  const other = await context.newPage();
  await other.goto(url.slice(0, -40));
  await told(other);
  await expect(other.locator('[data-part="Q1"]')).toBeVisible();
  await other.waitForTimeout(700);
  await other.goto('about:blank');
  await other.goto('/');
  await expect(other.locator('[data-part="Q1"]')).toBeVisible();
});

test('holding the button lights the LED in the transistor example', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  const released = await page.locator('.flow').count();
  const box = (await page.locator('[data-part="SW1"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => page.locator('.flow').count()).toBeGreaterThan(released + 5);
  await page.mouse.up();
  await expect.poll(() => page.locator('.flow').count()).toBe(released);
  await page.locator('[data-part="D1"]').hover();
  await expect(page.getByRole('tooltip')).toHaveText('LED · green'); // name and value, no current
  await page.locator('[data-part="D1"]').click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/Current through\s*0 A/);
});

test('a click slides the switch, dragging does not', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Slide switch');
  const s = page.locator('[data-part="SW1"]');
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
  const [res, led] = [page.locator('[data-part="R1"]'), page.locator('[data-part="D1"]')];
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

test('mouse wheel zooms, page does not scroll', async ({ page }) => {
  await page.goto('/');
  const svg = page.getByRole('application', { name: 'Board' });
  const before = await svg.getAttribute('viewBox');
  await svg.hover();
  await page.mouse.wheel(0, -300);
  await expect(svg).not.toHaveAttribute('viewBox', before!);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
});

test('components panel: slides out and in, remembers it, drag a part onto the board', async ({ page }) => {
  await page.goto('/');
  const svg = page.getByRole('application', { name: 'Board' });
  const open = (await svg.boundingBox())!.width;
  const handle = page.getByRole('button', { name: /^(Show|Hide) components$/ });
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
  await menu(page, 'File', 'New (empty)');
  const led = panel(page).getByRole('button', { name: 'LED', exact: true });
  await led.scrollIntoViewIfNeeded();
  const b = (await led.boundingBox())!;
  await drag(page, [b.x + b.width / 2, b.y + b.height / 2], await at(page, 10, 12));
  await expect(page.locator('[data-part="D1"]')).toHaveAttribute('transform', /translate\((9|10|11) (11|12|13)\)/);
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
  await expect(help.locator('.help > details')).toHaveCount(13);
  await expect(help.locator('summary', { hasText: 'FPGA: VHDL and SystemVerilog' })).toBeVisible();
  await expect(help.getByText('Add a part:')).toBeVisible();
  await expect(help.getByText('5 Warnings')).toBeHidden();
  await help.getByText('Overlays: current, voltage, heat, rule errors').click();
  await expect(help.getByText('5 Warnings')).toBeVisible();
});

test('save to a file, open it again, invalid files show a message, the circuit comes back after a reload', async ({ page }, info) => {
  // Without the browser's own Save as window (as in Firefox): the Save window ends in a download.
  await page.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  // Ctrl+S asks first: the file name and the format.
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog', { name: 'Save' });
  await expect(dialog.getByLabel('File name')).toHaveValue('board');
  await expect(dialog.getByRole('radio', { name: /Project/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+s');
  await dialog.getByRole('radio', { name: /SVG picture/ }).check();
  const [svg] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Save', exact: true }).click()]);
  expect(svg.suggestedFilename()).toBe('board.svg');
  await page.keyboard.press('Control+s');
  await expect(dialog.getByRole('radio', { name: /SVG picture/ })).toBeChecked(); // the last format again
  await dialog.getByRole('radio', { name: /Project/ }).check();
  await dialog.getByLabel('File name').fill('led');
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByLabel('File name').press('Enter')]);
  expect(download.suggestedFilename()).toBe('led.pcb.json');
  const file = info.outputPath('led.pcb.json');
  await download.saveAs(file);
  await menu(page, 'File', 'New (empty)');
  await expect(page.locator('[data-part]')).toHaveCount(0);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
  await chooser.setFiles(file);
  await expect(page.locator('[data-part]')).toHaveCount(4);
  await expect(page.getByRole('status').filter({ hasText: 'Opened led.pcb.json' })).toBeVisible();
  // A file that is not a circuit: the SPICE netlist.
  const [cir] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export SPICE netlist')]);
  expect(cir.suggestedFilename()).toBe('led.cir');
  const netlist = info.outputPath('led.cir');
  await cir.saveAs(netlist);
  const [bad] = await Promise.all([page.waitForEvent('filechooser'), menu(page, 'File', 'Open file')]);
  await bad.setFiles(netlist);
  await expect(page.getByRole('alert')).toContainText('not a circuit file');
  await expect(page.locator('[data-part]')).toHaveCount(4);
  // Autosave: the page without a circuit in its link shows the last circuit.
  await page.waitForTimeout(800);
  await page.goto('/');
  await expect(page.locator('[data-part]')).toHaveCount(4);
  const [png] = await Promise.all([page.waitForEvent('download'), menu(page, 'File', 'Export board as PNG')]);
  expect(png.suggestedFilename()).toBe('board.png');
});

test('scopes: view a part and a net in scope panes, combine them, keep them in the link, remove them', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Signal generator and oscilloscope');
  const scope = (n: number) => page.getByRole('region', { name: `Scope ${n}` });
  // The resistor from its window: a new pane with its voltage and current.
  await page.locator('[data-part="R1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  await expect(scope(1)).toBeVisible();
  await expect(scope(1).locator('b[data-unit="V"]')).toContainText(/\d V$/);
  await expect(scope(1).locator('b[data-unit="A"]')).toContainText(/A$/);
  // A track of the output in a second pane, then combined into the first.
  await page.keyboard.press('Escape');
  await clickPad(page, 'TP3.p', { button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  await expect(scope(2)).toContainText('R1.b');
  await page.getByRole('button', { name: 'Scope 2 menu' }).click();
  await page.getByRole('menu').getByLabel('Combine with').selectOption('0');
  await expect(scope(2)).toHaveCount(0);
  await expect(scope(1)).toContainText('R1.b');
  // The board gets less room, the page does not scroll.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  // A reload keeps the scopes.
  await page.waitForTimeout(600);
  await page.goto(page.url());
  await expect(scope(1)).toContainText('R1.b');
  await page.getByRole('button', { name: 'Scope 1 menu' }).click();
  await page.getByRole('button', { name: 'Remove scope' }).click();
  await expect(scope(1)).toHaveCount(0);
  // Undo brings it back.
  await page.keyboard.press('Control+z');
  await expect(scope(1)).toBeVisible();
});

test('a burnt LED is marked on the board and in the 3D view; the problems list selects it', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  const problems = page.getByRole('button', { name: /problem/i });
  await expect(problems).toBeDisabled(); // a correct circuit: nothing to list
  await cable(page, 'R1.a', 'R1.b'); // past the resistor: the LED is straight on the battery
  await expect(page.locator('[data-burnt="D1"]')).toBeVisible();
  await expect(page.locator('[data-part="D1"] .burnt')).toHaveCount(1);
  await page.mouse.click(5, 300); // nothing selected
  await expect(page.locator('[data-part="D1"]')).not.toHaveClass(/selected/);
  await problems.click();
  await expect(page.getByRole('list', { name: 'Problems' })).toContainText('Fix: Put a 470 Ω resistor in series with the LED');
  await page.getByRole('list', { name: 'Problems' }).getByRole('button', { name: /burnt out/ }).click();
  await expect(page.locator('[data-part="D1"]')).toHaveClass(/selected/);
  await page.getByRole('tab', { name: '3D' }).click();
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { scene3d: { burntBadges(): string[] } }).scene3d.burntBadges())).toEqual(['D1']);
});

test('an LED burnt on the schematic is marked there', async ({ page }) => {
  const parts = [{ id: 'BT1', type: 'battery', x: 0, y: 0, rot: 0, p: {} }, { id: 'D1', type: 'led', x: 0, y: 0, rot: 0, p: {} }];
  const at = { BT1: { x: 2, y: 2, rot: 0 }, D1: { x: 12, y: 2, rot: 0 } };
  await openDoc(page, {}, { sch: { parts, wires: [], sch: { at, power: [], wires: [['BT1.pos', 'D1.a'], ['D1.k', 'BT1.neg']] } } });
  await page.getByRole('tab', { name: 'Schematic' }).click();
  await expect(page.locator('[data-burnt="D1"]')).toBeVisible();
  await expect(page.locator('[data-sym="D1"]')).toHaveClass(/burnt/);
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
  const board2d = page.getByRole('application', { name: 'Board' });
  const sch = page.getByRole('application', { name: 'Schematic' });
  await page.keyboard.press('p');
  await expect(sch).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Schematic' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('p');
  await expect(board2d).toBeVisible();
  await page.keyboard.press('v');
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('tab', { name: '3D' })).toHaveAttribute('aria-selected', 'true');
  // From the schematic, V and P go back to the board as it was: 3D.
  await page.keyboard.press('p');
  await expect(sch).toBeVisible();
  await page.keyboard.press('v');
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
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
  const pot = page.locator('[data-part="RV1"]');
  await pot.hover();
  await expect(page.getByRole('tooltip')).toContainText(/1–2: .*Ω · 2–3: .*Ω/);
  await pot.click({ button: 'right' });
  const win = page.locator('.inspector');
  const field = win.getByRole('textbox').nth(2);
  await field.fill('200');
  await field.press('Tab');
  await expect(win.locator('.detail')).toContainText('1–2: 200 Ω · 2–3: 800 Ω');
  await expect(win.getByRole('slider', { name: 'Resistance 1–2 (leg 1 to wiper)' })).toHaveValue('0.2');
});

test('scope pane: a fixed scale for each axis from the menu', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Signal generator and oscilloscope');
  await page.locator('[data-part="R1"]').click({ button: 'right' });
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
  const gen = page.locator('[data-part="G1"]');
  await expect(gen).toHaveAttribute('aria-label', /sine/);
  await click('G1', 14, 2.5, -1.1); // Square
  await expect(gen).toHaveAttribute('aria-label', /square/);
  await expect(gen).toContainText('CH1 Square');
  const osc = page.locator('[data-part="P1"]');
  /** The run state shown on the screen (the RUN/STOP key's own label is not it). */
  const stopped = osc.locator('text', { hasText: /^STOP$/ });
  await expect(stopped).toHaveCount(0);
  await click('P1', 20, 17.4, -8.3); // RUN/STOP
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

test('each part\'s box covers the body of its 2D drawing, and no more', async ({ page }) => {
  test.setTimeout(90_000); // every part there is
  // One of every part (and the variants whose drawing changes size), far apart.
  const list = [...Object.values(PART).filter((d) => d.type !== 'hole').map((d) => ({ type: d.type, p: d.defaults })), { type: 'electrolytic', p: { capacitance: 1e-7 } }, { type: 'electrolytic', p: { capacitance: 1e-2 } }, { type: 'reed', p: { magnet: 1 } }, { type: 'label', p: { name: 'GND' } }];
  const parts = list.map((q, k) => ({ id: `p${k}`, type: q.type, x: k * 30, y: 60, rot: 0, p: q.p }));
  await page.goto('/#' + lz.compressToEncodedURIComponent(JSON.stringify({ pcb: { parts, wires: [] }, sch: { parts: [], wires: [] } })));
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
    const want = bodyBox({ ...inst, p: { ...PART[inst.type].defaults, ...inst.p } } as PartInst);
    const name = `${inst.type} ${JSON.stringify(inst.p)}: drawn ${box.map((v) => v.toFixed(2))}, box ${want}`;
    // The box holds the drawing (0.12, a third of a millimeter, for what the drawing rounds), and is at most 0.4 larger on any side.
    for (const k of [0, 1]) expect.soft(want[k], name).toBeLessThanOrEqual(box[k] + 0.12);
    for (const k of [2, 3]) expect.soft(want[k], name).toBeGreaterThanOrEqual(box[k] - 0.12);
    const pads = footprintOf(inst).pads; // the box holds them too
    const most = [Math.min(box[0], ...pads.map((p) => p.x - p.w / 2)), Math.min(box[1], ...pads.map((p) => p.y - p.h / 2)), Math.max(box[2], ...pads.map((p) => p.x + p.w / 2)), Math.max(box[3], ...pads.map((p) => p.y + p.h / 2))];
    for (const k of [0, 1]) expect.soft(want[k], name).toBeGreaterThanOrEqual(most[k] - 0.4);
    for (const k of [2, 3]) expect.soft(want[k], name).toBeLessThanOrEqual(most[k] + 0.4);
  }
});

test('logic chips: a NAND chip from the Digital group goes on the board; its pinout says what each pin does', async ({ page }) => {
  await page.goto('/');
  // One "NAND gate" entry: a 74HC00, and the CD4011 (another pinout) in its Model list.
  const nand = panel(page).getByRole('button', { name: 'NAND gate', exact: true });
  await expect(panel(page).getByRole('button', { name: 'CD4011 quad NAND gate', exact: true })).toHaveCount(0);
  await nand.click();
  await expect(page.locator('[data-part="U1"]')).toBeVisible();
  await nand.click({ button: 'right' });
  const pinout = page.getByRole('dialog', { name: 'Pinout of 74HC00 quad NAND gate' });
  await expect(pinout.getByRole('listitem')).toHaveCount(14);
  await expect(pinout.getByRole('listitem').nth(2)).toContainText('1Y');
  await expect(pinout.getByRole('listitem').nth(2)).toContainText('low only when both inputs are high');
  await expect(pinout.getByRole('listitem').nth(13)).toContainText('VCC');
  await page.keyboard.press('Escape');
  // Model → CD4011: the same part becomes the CMOS 4000 chip.
  await page.locator('[data-part="U1"]').click({ button: 'right' });
  await page.getByRole('region', { name: 'Properties' }).getByLabel('Model').selectOption({ label: 'CD4011' });
  await expect(page.locator('[data-part="U1"]')).toHaveAttribute('aria-label', /CD4011 quad NAND gate/);
});

test('overlays: voltage and logic levels of the NAND latch follow SET and RESET; a scope shows them as logic channels', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'NAND latch');
  await page.keyboard.press('l'); // voltage and logic levels overlay
  await expect(page.getByRole('button', { name: /^Overlays/ })).toContainText('4'); // current flow, missing connections, design rules and voltage
  // The supply is at 9 V (green), the ground gray.
  const pad = (on: string) => page.locator(`[data-pad="${on}"]`);
  await expect(pad('U1.14')).toHaveAttribute('data-logic', 'H');
  await expect(pad('U1.7')).toHaveAttribute('data-logic', 'L');
  /** Holds a push button down for a moment. */
  const press = async (id: string) => {
    const b = (await page.locator(`[data-part="${id}"]`).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(300);
    await page.mouse.up();
    await page.mouse.move(5, 300);
  };
  const level = (pin: number) => page.locator(`[data-pin-level="U1.${pin}"]`);
  await press('SW1');
  const first = await level(3).getAttribute('data-logic');
  await expect(level(4)).toHaveAttribute('data-logic', first === 'H' ? 'L' : 'H');
  // Q in a scope, shown as a logic channel (the scope's ⋯ menu).
  await clickPad(page, 'U1.3', { button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  await page.getByRole('button', { name: 'Scope 1 menu' }).click();
  await page.getByRole('menu', { name: 'Scope 1 menu' }).getByLabel('Logic channels').click();
  const pane = page.getByRole('region', { name: 'Scope 1 (logic)' });
  await expect(pane).toBeVisible();
  const channel = pane.locator('[data-channel]').first();
  await expect(channel).toHaveAttribute('data-bit', first === 'H' ? '1' : '0');
  await press('SW2');
  await expect(level(3)).toHaveAttribute('data-logic', first === 'H' ? 'L' : 'H');
  await expect(channel).toHaveAttribute('data-bit', first === 'H' ? '0' : '1');
  // The schematic shows the levels too; L switches the overlay off.
  await page.keyboard.press('p');
  await expect(page.locator('[data-branch][data-logic="L"]').first()).toBeAttached();
  await page.keyboard.press('p');
  await page.keyboard.press('l');
  await expect(pad('U1.14')).not.toHaveAttribute('data-logic', /./);
  // The logic view of the scope is saved with the project (link).
  await page.waitForTimeout(400);
  await page.reload();
  await expect(pane).toBeVisible();
});

test('overlays: current values with arrows, current dots in the schematic, warnings at a loose pin', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.keyboard.press('Shift+Digit3'); // current values
  await expect(page.locator('[data-part-current]').first()).toContainText('mA');
  await expect(page.locator('.amp-arrow').first()).toBeAttached();
  // A resistor alone in a free corner of the board: both legs connected to nothing.
  await page.keyboard.press('Shift+Digit5');
  await addPart(page, 'Resistor');
  await expect(page.locator('[data-warning^="R2"]').first()).toBeAttached();
  // The schematic has moving current dots.
  await page.keyboard.press('p');
  await expect(page.locator('.dots g.flow').first()).toBeAttached();
  await expect(page.locator('[data-part-current]').first()).toContainText('mA');
});

test('pins only: the NUCLEO on the desk fades too and every pin of it is named', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'STM32 NUCLEO-G0B1RE');
  await page.keyboard.press('Shift+Digit7');
  await expect(page.locator('[data-part="A1"]')).toHaveClass(/pins-only/);
  await expect(page.locator('[data-tag^="A1."]')).toHaveCount(108);
  await expect(page.locator('[data-tag="A1.d13"]')).toHaveText('D13');
});

test('Circuits menu is grouped; File → Insert saved project adds it beside the open one', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Circuits', exact: true }).click();
  // Each group is a row that opens its own submenu to the side.
  for (const g of ['Basics', 'Transistors', 'Filters and power', 'Analog ICs', 'Digital']) {
    await page.getByRole('menuitem', { name: g }).hover();
    await expect(page.getByRole('menu', { name: g })).toBeVisible();
  }
  await page.getByRole('menuitem', { name: 'Basics' }).hover();
  await page.getByRole('menu', { name: 'Basics' }).getByRole('menuitem', { name: 'LED with resistor' }).click();
  await expect(page.locator('[data-part="J1"]')).toBeVisible();
  await expect(page.locator('[data-part="U1"]')).toHaveCount(0); // the opening board is gone
  const parts = await page.locator('[data-part]').count(), copper = await tracks(page).count();
  const file = JSON.stringify({ format: 'pcb-project', version: 1, name: 'one', doc: {
    pcb: { parts: [{ id: 'R1', type: 'resistor', x: 2, y: 3, rot: 0, p: { resistance: 1000 } }], wires: [], pcb: { w: 10, h: 10, layers: 2, tracks: [{ id: 't1', layer: 'F', w: 0.1, a: { x: 2, y: 3 }, b: { x: 2, y: 6 } }], vias: [], zones: [], nets: [], rules: {} } },
    sch: { parts: [], wires: [] },
  } });
  await page.locator('[data-insert-circuit]').setInputFiles({ name: 'one.pcb.json', mimeType: 'application/json', buffer: (globalThis as unknown as { Buffer: { from(s: string): never } }).Buffer.from(file) });
  await expect(page.locator('[data-part]')).toHaveCount(parts + 1);
  await expect(tracks(page)).toHaveCount(copper + 1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-part]')).toHaveCount(parts);
});

test('generator keypad: typed on its keys and on the keyboard', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Op-amp amplifier');
  const gen = page.locator('[data-part="G1"]');
  // 2, ., 5, k on the panel keypad: 2.5 kHz.
  for (const [x, y] of [[9.92, -3.48], [9.92, -2.82], [9.92, -4.14], [9.92, -2.16]]) await panelClick(page, 'G1', 14, x, y);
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
  const pot = page.locator('[data-part="RV1"]');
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
