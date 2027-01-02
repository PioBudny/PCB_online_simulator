import { expect, test } from '@playwright/test';
import { addPart, menu } from './helpers';

// Programs of several microcontrollers: windows, docked tabs and the big Program view with its panels and debugger.
type Page = import('@playwright/test').Page;
/** The panels of the big view. */
const panels = (page: Page) => page.locator('.ide');
const openProgram = async (page: Page, id: string) => {
  await page.locator(`[data-part="${id}"]`).click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
};

test('two boards: their programs switch in one window, and stay open side by side or docked', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await addPart(page, 'Arduino Nano');
  const one = page.getByRole('region', { name: 'Program of A1' });
  const two = page.getByRole('region', { name: 'Program of A2' });
  await openProgram(page, 'A1');
  await one.getByRole('textbox', { name: 'Arduino sketch' }).fill('// first');
  // Chosen in the window: a tab of it.
  await one.getByLabel('Microcontroller').selectOption('A2');
  await expect(two).toBeVisible();
  await expect(one).toBeHidden();
  await two.getByRole('textbox', { name: 'Arduino sketch' }).fill('// second');
  await two.getByRole('tab', { name: /A1/ }).click();
  await expect(one.getByRole('textbox', { name: 'Arduino sketch' })).toHaveValue('// first');
  await one.getByRole('button', { name: 'Close' }).click();
  await expect(two).toBeVisible();

  // Opened from the board: a window of its own, not over the other one.
  await two.getByRole('button', { name: 'Minimize' }).click();
  await page.locator('.win-dock button').click();
  await page.evaluate(() => document.querySelector<HTMLElement>('section.program')!.style.setProperty('left', '1000px'));
  await openProgram(page, 'A1');
  const [a, b] = [(await one.boundingBox())!, (await two.boundingBox())!];
  expect(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1).toBe(true);

  // Docked: a tab for each board; both can be folded out.
  await one.getByRole('button', { name: 'Dock to the side' }).click();
  await two.getByRole('button', { name: 'Dock to the side' }).click();
  await expect(page.getByRole('button', { name: /^Hide program: Arduino Nano · A/ })).toHaveCount(2);
  await expect(two.getByRole('textbox', { name: 'Arduino sketch' })).toHaveValue('// second');
  await page.getByRole('button', { name: 'Hide program: Arduino Nano · A1' }).click();
  await expect(one).toBeHidden();
  await expect(two).toBeVisible();
  // The choice in the title takes the place of the panel it is in.
  await two.getByLabel('Microcontroller').selectOption('A1');
  await expect(one).toBeVisible();
  await expect(two).toBeHidden();
});

test('the big Program view: the code beside the live board, of each board', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('tab', { name: 'Program', exact: true })).toHaveCount(0);
  await addPart(page, 'Arduino Nano');
  await addPart(page, 'Raspberry Pi Pico');
  await page.getByRole('tab', { name: 'Program', exact: true }).click();
  const nano = page.getByRole('region', { name: 'Program of A1' });
  const pico = page.getByRole('region', { name: 'Program of A2' });
  const sketch = nano.getByRole('textbox', { name: 'Arduino sketch' });
  await expect(sketch).toContainText('pinMode');
  await expect(nano.locator('.cm-lineNumbers')).toBeVisible();
  // The code from top to bottom on the left, the terminal top right, the preview under it.
  const box = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!;
  const [text, terminal, preview] = [await box(nano), await box(panels(page).locator('pre.serial:visible')), await box(page.locator('.ide-board'))];
  expect(terminal.x).toBeGreaterThan(text.x + text.width - 1);
  expect(preview.x).toBeGreaterThan(text.x + text.width - 1);
  expect(preview.y).toBeGreaterThan(terminal.y);
  expect(text.height).toBeGreaterThan(preview.height * 1.5);
  await page.getByRole('tab', { name: 'Pins' }).click();
  await expect(panels(page).getByRole('table', { name: 'Pins' })).toContainText('D13');
  // The board beside it is the real one, near.
  const board = (await page.locator('.ide-board [data-part="A1"]').boundingBox())!;
  expect(board.width).toBeGreaterThan(150);

  // "States only" draws every board with a program.
  await page.getByRole('button', { name: 'States only' }).click();
  await expect(page.getByRole('group', { name: 'States of the pins' })).toHaveCount(2);
  // The wheel zooms that picture, dragging moves it, a double click shows all of it again.
  const states = page.locator('svg.states');
  const all = await states.getAttribute('viewBox');
  await states.hover();
  await page.mouse.wheel(0, -300);
  await expect(states).not.toHaveAttribute('viewBox', all!);
  const zoomed = await states.getAttribute('viewBox');
  await page.mouse.down();
  await page.mouse.move(100, 100);
  await page.mouse.up();
  await expect(states).not.toHaveAttribute('viewBox', zoomed!);
  await states.dblclick();
  await expect(states).toHaveAttribute('viewBox', all!);
  await page.getByRole('button', { name: '2D', exact: true }).click();
  // No tabs hang over this view: the Panels button opens and closes the side panels.
  await expect(page.getByRole('button', { name: 'Hide components' })).toHaveCount(0);

  // A compiler's message stands at its line.
  await sketch.fill('void setup() {\n  digitalWrit(13, 1);\n}\nvoid loop() {}\n');
  await sketch.press('Control+Enter');
  await expect(nano.getByLabel('Compiler messages')).toContainText('Line 2', { timeout: 60000 });
  await expect(nano.locator('.cm-lint-marker-error')).toBeVisible();

  // The other board, then both; what was typed stays.
  await page.getByRole('tab', { name: 'Raspberry Pi Pico' }).click();
  await expect(nano).toBeHidden();
  const program = pico.getByRole('textbox', { name: 'MicroPython program' });
  await program.fill('print("hi")\nmissing()\n');
  await page.getByRole('button', { name: /Run on the board/ }).click();
  // The error that stopped the program, at its line.
  await expect(pico.getByLabel('Compiler messages')).toContainText('Line 2', { timeout: 60000 });
  await page.getByRole('tab', { name: 'Arduino Nano' }).click();
  await expect(sketch).toContainText('digitalWrit(13, 1)');

  // Back on the board no window is left open, and the text waits in the small window.
  await page.getByRole('tab', { name: '2D', exact: true }).click();
  await expect(nano).toBeHidden();
  await openProgram(page, 'A1');
  await expect(nano.getByRole('textbox', { name: 'Arduino sketch' })).toHaveValue(/digitalWrit\(13/);
  await nano.getByRole('button', { name: 'Open in the big Program view' }).click();
  await expect(page.locator('.ide')).toBeVisible();

  // Another circuit brings its own programs; without a microcontroller the board is back.
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.locator('.ide-board canvas').first()).toBeVisible({ timeout: 20000 });
  await menu(page, 'File', 'New (empty)');
  await expect(page.locator('.ide')).toHaveCount(0);
});

const debugging = (page: Page) => page.getByRole('toolbar', { name: 'Debugging' });
const variable = (page: Page, name: string) => page.getByRole('table', { name: 'Variables' }).getByRole('row', { name: new RegExp(`^${name} `) });

test('a sketch runs step by step, with breakpoints and its variables', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1700, height: 900 });
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.getByRole('tab', { name: 'Program', exact: true }).click();
  const sketch = page.getByRole('textbox', { name: 'Arduino sketch' });
  await sketch.fill('int count = 0;\nint twice(int x) {\n  int y = x * 2;\n  return y;\n}\nvoid setup() {\n  pinMode(13, OUTPUT);\n}\nvoid loop() {\n  count = count + 1;\n  int t = twice(count);\n  digitalWrite(13, HIGH);\n  delay(1);\n}\n');
  await sketch.press('F5');
  // Without a breakpoint it stops at the first line.
  const state = debugging(page).getByRole('status');
  await expect(state).toHaveText('Stopped at line 7', { timeout: 60000 });
  await expect(page.locator('.cm-stopped')).toHaveText('  pinMode(13, OUTPUT);');
  // The right button's menu of a line: its breakpoint.
  await page.locator('.cm-line', { hasText: 'int t = twice(count);' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add a breakpoint at line 11' }).click();
  await expect(page.getByRole('list', { name: 'Breakpoints' })).toContainText('int t = twice(count);');
  await debugging(page).getByRole('button', { name: 'Continue' }).click();
  await expect(state).toHaveText('Stopped at line 11');
  await expect(variable(page, 'count')).toContainText('1');
  await page.keyboard.press('F11');
  await expect(state).toHaveText('Stopped at line 3');
  await expect(page.getByRole('list', { name: 'Call stack' })).toContainText('twice line 3loop line 11');
  await page.keyboard.press('Shift+F11');
  await expect(state).toHaveText('Stopped at line 11');
  await page.keyboard.press('F10');
  await expect(state).toHaveText('Stopped at line 12');
  await page.keyboard.press('F10');
  await expect(state).toHaveText('Stopped at line 13');
  await expect(variable(page, 't')).toContainText('2');
  // The circuit shows what the line has done.
  await page.getByRole('button', { name: 'States only' }).click();
  await expect(page.getByRole('group', { name: 'States of the pins' }).getByRole('listitem').filter({ hasText: 'D13' })).toContainText(/D134\.\d+ V▶ HIGH/);
  await sketch.press('F5');
  await expect(state).toHaveText(/Stopped/, { timeout: 60000 });
  // An edit ends it: the board runs its program again.
  await sketch.press('End');
  await sketch.pressSequentially(' ');
  await expect(page.getByRole('button', { name: /Start debugging/ })).toBeVisible();
});

test('a MicroPython program runs step by step, and is saved for the real board', async ({ page }) => {
  test.slow();
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  await page.getByRole('tab', { name: 'Program', exact: true }).click();
  const program = page.getByRole('textbox', { name: 'MicroPython program' });
  await program.fill('a = 1\nfor i in range(3):\n    a = a * 2\nprint("a is", a)\n');
  await page.getByRole('button', { name: /Start debugging/ }).click();
  const state = debugging(page).getByRole('status');
  await expect(state).toHaveText('Stopped at line 1', { timeout: 60000 });
  for (const [line, a] of [[2, '1'], [3, '1'], [3, '2']] as const) {
    await page.keyboard.press('F10');
    await expect(state).toHaveText(`Stopped at line ${line}`);
    await expect(variable(page, 'a')).toContainText(a);
  }
  await debugging(page).getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('tab', { name: 'Terminal' }).click();
  await expect(panels(page).locator('pre.serial:visible')).toContainText('a is 8', { timeout: 30000 });

  await menu(page, 'File', 'Export code to…');
  const [uf2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '.uf2' }).click()]);
  expect(uf2.suggestedFilename()).toBe('A1.uf2');
  const { readFileSync } = await import('node:fs');
  const bytes = readFileSync(await uf2.path());
  expect(bytes.readUInt32LE(0)).toBe(0x0a324655);
  expect(bytes.includes('a = a * 2')).toBe(true);
});

test('the panels of the Program view close, move and come back as they were', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.getByRole('tab', { name: 'Program', exact: true }).click();
  const board = page.locator('.ide-board');
  await expect(board.locator('[data-part="A1"]')).toBeVisible();

  const list = page.getByRole('group', { name: 'Layout' });
  await page.getByRole('button', { name: 'Layout' }).click();
  await list.getByLabel('Terminal').uncheck();
  await expect(page.getByRole('tab', { name: 'Terminal' })).toHaveCount(0);
  // The preview dragged to the top of the left half: over the code.
  const code = (await page.getByRole('region', { name: 'Program of A1' }).boundingBox())!;
  await page.getByRole('tab', { name: 'Preview' }).dragTo(page.getByRole('region', { name: 'Program of A1' }), { targetPosition: { x: code.width / 2, y: 20 } });
  await expect.poll(async () => (await board.boundingBox())!.x).toBeLessThan(code.x + 50);
  await page.waitForTimeout(300);
  await page.reload();
  await expect(board.locator('[data-part="A1"]')).toBeVisible();
  expect((await board.boundingBox())!.x).toBeLessThan(code.x + 50);
  await expect(page.getByRole('tab', { name: 'Terminal' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Layout' }).click();
  await page.getByRole('button', { name: 'Reset the layout' }).click();
  await expect(page.getByRole('tab', { name: 'Terminal' })).toBeVisible();
  await expect.poll(async () => (await board.boundingBox())!.x).toBeGreaterThan(code.x + 50);
});

test('the big Program view also holds the design of an FPGA', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'TinyFPGA BX');
  await page.getByRole('tab', { name: 'Program', exact: true }).click();
  const fpga = page.getByRole('region', { name: /Program of/ });
  const design = fpga.getByRole('textbox', { name: /design/ });
  await expect(design).toContainText(/module|entity/);
  await design.fill('module top(input a, output b);\n  assign b = ;\nendmodule\n');
  await design.press('Control+Enter');
  await expect(fpga.locator('.cm-lint-marker-error')).toBeVisible();
  await expect(fpga.getByLabel('Compiler messages')).toContainText('Line 2');
});

test('the board and the schematic have programs of their own; the preview chooses which one is programmed', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.keyboard.press('4');
  const sketch = page.getByRole('textbox', { name: 'Arduino sketch' });
  const preview = page.getByRole('group', { name: 'Preview' });
  await sketch.fill('// on the board');
  // Nothing to program on the schematic yet.
  await expect(preview.getByRole('button', { name: 'Schematic' })).toBeDisabled();
  await page.getByRole('tab', { name: 'Schematic', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Program', exact: true })).toHaveCount(0);
  await addPart(page, 'Arduino Nano');
  await page.getByRole('tab', { name: 'Program', exact: true }).click();
  await expect(sketch).toContainText('pinMode');
  // The symbol shows how the program sets its pins.
  await expect(page.locator('.ide-board [data-state="A1.d13"]')).toHaveClass(/out-(high|low)/, { timeout: 20000 });
  // Back to the board's program: what was typed waits there.
  await preview.getByRole('button', { name: '2D' }).click();
  await expect(sketch).toContainText('// on the board');
  await expect(page.locator('.ide-board [data-board]')).toBeVisible();
});
