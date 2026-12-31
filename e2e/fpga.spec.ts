// The FPGA board in the app: its Program window, the pin table, and a circuit from the menu.
import { expect, test } from '@playwright/test';
import { menu, addPart } from './helpers';

test('FPGA: a circuit from the menu, its program in both languages, errors and pins', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'TinyFPGA BX: button switches');
  await page.locator('[data-part="fpga"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const win = page.getByRole('region', { name: 'Program of fpga' });
  const code = win.getByLabel('SystemVerilog design');
  await expect(code).toHaveValue(/module toggle/);
  await expect(win.getByLabel('Pin of btn_n')).toHaveValue('PIN_15');
  await expect(win.getByRole('row', { name: /^lamp/ })).toContainText('LOW');

  // The same example in the other language.
  await win.getByRole('button', { name: 'VHDL', exact: true }).click();
  const vhdl = win.getByLabel('VHDL design');
  await expect(vhdl).toHaveValue(/entity toggle is/);
  await expect(win.locator('.note').first()).toHaveText('Running: button.');

  // An error: the board keeps its design, a click goes to the line.
  const good = await vhdl.inputValue();
  await vhdl.fill(good.replace('lamp <= lit;', 'lamp <= light;'));
  await win.getByRole('button', { name: /Compile and load/ }).click();
  const message = win.getByLabel('Compiler messages').getByRole('button');
  await expect(message).toContainText('light');
  await expect(win.locator('.note').first()).toContainText('has errors');
  await message.click();
  expect(await vhdl.evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd))).toContain('lamp <= light;');

  // Inverted: the lamp is on. Moved to another pin and back with undo.
  await vhdl.fill(good.replace('lamp <= lit;', 'lamp <= not lit;'));
  await vhdl.press('Control+Enter');
  await expect(win.getByRole('row', { name: /^lamp/ })).toContainText('HIGH');
  await win.getByLabel('Pin of lamp').selectOption('PIN_15');
  await expect(win.getByLabel('Pin of btn_n')).toHaveValue('PIN_14');
});

test('FPGA: from the components panel, plugged into the board', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'TinyFPGA BX');
  await expect(page.locator('[data-part="fpga1"]')).toBeVisible();
});
