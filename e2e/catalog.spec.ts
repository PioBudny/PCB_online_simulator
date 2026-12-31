import { test, expect } from '@playwright/test';
import { panel } from './helpers';

test('components search finds a part number; the part window changes its model and shows what is not simulated', async ({ page }) => {
  await page.goto('/');
  const search = panel(page).getByRole('searchbox', { name: 'Search components' });
  await search.fill('1n4007');
  const hit = panel(page).getByRole('button', { name: /Diode › 1N4007/ });
  await expect(hit).toBeVisible();
  // The groups are hidden while searching.
  await expect(panel(page).getByRole('button', { name: 'Semiconductors' })).toBeHidden();
  await hit.click();
  const part = page.locator('[data-part="D1"]');
  await expect(part).toBeVisible();

  await part.click({ button: 'right' });
  const props = page.getByRole('region', { name: 'Properties' });
  const model = props.getByLabel('Model');
  await expect(model).toHaveValue('1N4007');
  await props.locator('[data-footprint]').selectOption(''); // with leads: its own package, nothing to choose
  await expect(props.getByLabel('Package')).toHaveText('DO-41');
  await expect(props.getByText('From datasheet')).toBeVisible();
  await props.getByText(/Not simulated/).click();
  await expect(props.getByText('junction capacitance and switching times')).toBeVisible();
  await expect(props.getByText(/CJO ignored/)).toBeVisible();

  // The generic diode: its own setting and a package to choose.
  await model.selectOption('generic');
  await expect(props.getByLabel('Package')).toBeEnabled();
  await expect(props.getByText('Forward voltage')).toBeVisible();
  await expect(props.getByText('Ideal', { exact: true })).toBeVisible();

  // Polish words find a kind; Escape clears the search.
  await search.fill('wzmacniacz');
  await expect(panel(page).getByRole('button', { name: /^Op-amp \(single\)/ }).first()).toBeVisible();
  await search.press('Escape');
  await expect(panel(page).getByRole('button', { name: 'Semiconductors' })).toBeVisible();
});

test('a SPICE library imported with the file it includes: one part, with the included models in it', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['.include "models.lib"\n.param gain=10\n.subckt AMPX in out gnd\nE1 out gnd in gnd {gain}\nD1 in gnd DX\n.ends\n'], 'amp.lib'));
    data.items.add(new File(['.model DX D(IS=1n)\n'], 'models.lib'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('status').filter({ hasText: 'Imported AMPX' })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'AMPX', exact: true })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'DX', exact: true })).toHaveCount(0);
});
