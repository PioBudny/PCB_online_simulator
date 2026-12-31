// Microcontrollers on the board: their programs, the serial monitor, blocks, the Arduino compiler, a display.
import { test, expect } from '@playwright/test';
import { addPart, menu, panelClick } from './helpers';

test('microcontrollers: a Pico runs a MicroPython example and talks in the serial monitor; a Nano runs Blink', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico');
  const pico = page.locator('[data-part="A1"]');
  await expect(pico).toBeVisible();
  await pico.click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of A1' });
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
  const nano = page.locator('[data-part="A1"]');
  await nano.click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  await expect(page.getByRole('region', { name: 'Program of A1' }).locator('pre.serial')).toContainText('Blink started', { timeout: 15000 });
});

test('Pico 2: runs its program on the RP2350 emulator, in code and in blocks', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Raspberry Pi Pico 2');
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of A1' });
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
  const board = page.locator('[data-part="A1"]');
  await board.click({ button: 'right', position: { x: 60, y: 60 } });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of A1' });
  await expect(win.locator('pre.serial')).toContainText('Click the blue button', { timeout: 15000 });
  await panelClick(page, 'A1', 27.56, 10.53, -21.01); // B1
  await expect(win.locator('pre.serial')).toContainText('speed 2', { timeout: 15000 });
  await win.getByRole('button', { name: 'Blocks' }).click();
  await expect(win.getByLabel('Blocks program').getByText('forever')).toBeVisible({ timeout: 15000 });
});

test('Arduino: an own sketch compiles in the browser and runs; an error points at its line', async ({ page }) => {
  test.setTimeout(120_000); // the first compile downloads and starts the compiler
  await page.goto('/');
  await addPart(page, 'Arduino Nano');
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of A1' });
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
  await page.locator('[data-part="A1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of A1' });
  await win.getByRole('button', { name: 'Blocks' }).click();
  await expect(win.getByLabel('Blocks program').getByText('forever')).toBeVisible({ timeout: 15000 });
  await win.getByRole('button', { name: /Run on the board/ }).click();
  await win.getByRole('button', { name: 'Code' }).click();
  await expect(win.getByLabel('MicroPython program')).toHaveValue(/while True:\n  pin25\.value\(1\)/);
  await expect(win.getByText('Running: blocks.')).toBeVisible();
});

test('a display shows what its program writes, in 2D and 3D', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Arduino Nano: character LCD with I²C');
  // The lit dots of the glass: a path of more than 150 small squares once the text is there.
  const dots = page.locator('[data-part="DS1"] path');
  await expect.poll(async () => Math.max(0, ...(await dots.evaluateAll((l) => l.map((p) => (p.getAttribute('d') ?? '').split('M').length)))), { timeout: 20_000 }).toBeGreaterThan(150);
  await page.keyboard.press('v');
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
});
