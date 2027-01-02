// Measuring: cursors, measured values and the spectrum of a scope, and the Analyses window.
import { expect, test } from '@playwright/test';
import { menu } from './helpers';

test('a scope measures, shows the spectrum, reads two cursors and saves its data', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'Signal generator and oscilloscope');
  await page.locator('[data-part="R1"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'View in scope' }).click();
  const scope = page.getByRole('region', { name: 'Scope 1' });
  const more = scope.getByRole('button', { name: 'Scope 1 menu' });
  await more.click();
  await scope.getByLabel('Measured values').check();
  await expect(scope.locator('.measures')).toContainText('RMS');
  await expect(scope.locator('.measures')).toContainText(/f\s*[\d.]+\s*k?Hz/, { timeout: 15000 });
  await more.click();

  const plot = (await scope.locator('.plot').boundingBox())!;
  const click = (q: number) => page.mouse.click(plot.x + plot.width * q, plot.y + plot.height / 2);
  await click(0.4);
  await click(0.7);
  await expect(scope.locator('.reads div')).toHaveCount(3);
  await expect(scope.locator('.reads')).toContainText('Δ');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/scope.png` });
  await click(0.5);
  await page.mouse.move(5, 5);
  await expect(scope.locator('.reads')).toHaveCount(0);

  await more.click();
  await scope.getByLabel('Spectrum (FFT)').check();
  await page.mouse.move(plot.x + plot.width * 0.3, plot.y + plot.height / 2);
  await expect(scope.locator('.reads')).toContainText('dBV');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fft.png` });
  const saved = page.waitForEvent('download');
  await scope.getByRole('button', { name: 'Save data (CSV)' }).click();
  expect((await saved).suggestedFilename()).toBe('scope-1.csv');
});

test('the Analyses window: a Bode plot, a sweep and tolerances', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'RC high-pass filter');
  await menu(page, 'Board', 'Analyses');
  const box = page.getByRole('dialog', { name: 'Analyses' });
  await box.locator('[data-an="run"]').click();
  await expect(box.getByRole('img', { name: 'Gain' })).toBeVisible();
  await expect(box.locator('[data-fact="high"]')).toContainText('Hz');
  await box.getByRole('img', { name: 'Gain' }).hover();
  await expect(box.locator('.tip').first()).toContainText('dB');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bode.png` });
  await box.locator('[data-an="kind"]').selectOption('sweep');
  await box.locator('[data-an="run"]').click();
  await expect(box.locator('tbody tr')).toHaveCount(5);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sweep.png` });
  await box.locator('[data-an="kind"]').selectOption('random');
  await box.locator('[data-an="show"]').selectOption('time');
  await box.locator('[data-an="run"]').click();
  await expect(box).toContainText('Standard deviation');
  await expect(box.locator('[data-an="run"]')).toBeVisible({ timeout: 20000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/monte.png` });
});
