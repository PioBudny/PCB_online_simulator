import { test, expect } from '@playwright/test';
import { menu } from './helpers';


test('bill of materials: the parts of the transistor switch, CSV download, and as a Save format', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { showSaveFilePicker?: unknown; blobs: Blob[] };
    delete w.showSaveFilePicker;
    // Keeps the downloaded files' contents to check them.
    w.blobs = [];
    const make = URL.createObjectURL;
    URL.createObjectURL = (b: Blob | MediaSource) => (b instanceof Blob && w.blobs.push(b), make(b));
  });
  /** The text of the last downloaded file, byte order mark included. */
  const lastFile = () =>
    page.evaluate(async () => {
      const blobs = (window as unknown as { blobs: Blob[] }).blobs;
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await blobs[blobs.length - 1].arrayBuffer());
    });
  await page.goto('/');
  await menu(page, 'Circuits', 'Transistor switch');
  await menu(page, 'File', 'Bill of materials');
  const dialog = page.getByRole('dialog', { name: 'Bill of materials' });
  await expect(dialog).toBeVisible();
  const parts = dialog.locator('table[data-section="parts"]');
  await expect(parts.getByRole('row', { name: /R1 Resistor 330 Ω 0\.25 W 5% \(E24\)/ })).toBeVisible();
  await expect(parts.getByRole('row', { name: /Q1 BC546B NPN transistor TO-92/ })).toBeVisible();
  await expect(dialog.locator('table[data-section="wiring"]')).toContainText('Breadboard 400 points');
  await expect(dialog.locator('table[data-section="tools"]')).toHaveCount(0);
  const [csv] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download CSV' }).click()]);
  expect(csv.suggestedFilename()).toBe('circuit.bom.csv');
  const text = await lastFile();
  expect(text.charCodeAt(0)).toBe(0xfeff);
  expect(text).toContain('Components,1,R1,Resistor 330 Ω 0.25 W 5% (E24)');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  // The same list from the Save window.
  await page.keyboard.press('Control+s');
  const save = page.getByRole('dialog', { name: 'Save' });
  await save.getByRole('radio', { name: /Bill of materials/ }).check();
  await save.getByLabel('File name').fill('switch');
  const [file] = await Promise.all([page.waitForEvent('download'), save.getByRole('button', { name: 'Save', exact: true }).click()]);
  expect(file.suggestedFilename()).toBe('switch.bom.csv');
  expect(await lastFile()).toContain('Q1,BC546B NPN transistor');
});
