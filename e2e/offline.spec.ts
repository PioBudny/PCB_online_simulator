import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { menu } from './helpers';

/** A server of the built site that can be stopped (the shared preview server must stay up). Playwright's offline
 *  emulation and request routing also block the service worker's kept copies, so they cannot stand for "no internet". */
function serveDist() {
  const types: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  const server = createServer(async (req, res) => {
    let file = join('dist', decodeURIComponent(new URL(req.url!, 'http://x').pathname));
    if (file.endsWith('/') || file === 'dist') file = join(file, 'index.html');
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise<{ url: string; stop: () => void }>((done) =>
    server.listen(0, () => {
      const port = (server.address() as { port: number }).port;
      done({ url: `http://localhost:${port}/`, stop: () => (server.close(), server.closeAllConnections()) });
    }),
  );
}

test('the page opens and simulates without internet after one visit', async ({ page }) => {
  test.setTimeout(90_000);
  const site = await serveDist();
  await page.goto(site.url);
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', './manifest.webmanifest');
  // The service worker has kept every file (also the lazily loaded 3D view).
  await page.evaluate(() => navigator.serviceWorker.ready);
  await menu(page, 'Options', 'Offline version');
  await expect(page.getByRole('dialog', { name: 'Offline version' })).toContainText('opens and simulates without internet');
  await page.keyboard.press('Escape');

  site.stop();
  await page.reload();
  await expect(page.locator('[data-board]')).toBeVisible();
  await menu(page, 'Circuits', 'Transistor switch');
  await page.keyboard.press('v');
  // The 3D view comes from the kept copy too (slow in CI: WebGL in software).
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
});

test('the background is chosen in Options and kept', async ({ page }) => {
  await page.goto('/');
  const stage = () => page.locator('.wrap').first().evaluate((e) => getComputedStyle(e).backgroundImage);
  expect(await stage()).toBe('none');
  await menu(page, 'Options', 'Options');
  await page.getByRole('dialog', { name: 'Options' }).getByLabel('Background').selectOption({ label: 'Wooden desk' });
  await page.keyboard.press('Escape');
  await expect.poll(stage).toContain('repeating-linear-gradient');
  await page.reload();
  await expect.poll(stage).toContain('repeating-linear-gradient');
});
