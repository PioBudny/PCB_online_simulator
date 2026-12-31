// The board in 3D. CI draws WebGL in software: a frame can take seconds, so most tests use the low quality.
import { test, expect, type Page } from '@playwright/test';
import { addPart, cable, inspector, menu, notes, part } from './helpers';

type Scene = {
  project(x: number, y: number, z: number): { x: number; y: number };
  dots: { count: number }; frames: number;
  markedPins(): string[]; burntBadges(): string[];
  renderer: { getPixelRatio(): number }; sun: { castShadow: boolean };
  setRough(on: boolean): void; sharpen(): void;
};
const scene = <T>(page: Page, f: (s: Scene) => T) => page.evaluate(`(${f})(window.scene3d)`) as Promise<T>;
const place = (page: Page, x: number, y: number, z = 0) =>
  page.evaluate(([x, y, z]) => (window as unknown as { scene3d: Scene }).scene3d.project(x, y, z), [x, y, z]);
const dots = (page: Page) => scene(page, (s) => s.dots.count);
const to3d = async (page: Page) => {
  await page.keyboard.press('v');
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
};

test.describe('low quality', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.getItem('pcb-settings') ?? localStorage.setItem('pcb-settings', JSON.stringify({ quality3d: 'low' })));
    await page.goto('/');
  });

  test('shows the circuit, animates current, opens windows, a dragged part keeps its tracks', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await menu(page, 'Circuits', 'LED with resistor');
    await to3d(page);
    await expect.poll(() => dots(page), { timeout: 20_000 }).toBeGreaterThan(5);
    // R1 is at (6, 3).
    let p = await place(page, 6, 3, 0.2);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(inspector(page)).toContainText('Resistor');
    await page.keyboard.press('Escape');
    // Dragged a pitch to the right: its tracks follow, so the current goes on.
    p = await place(page, 6, 3, 0.2);
    const q = await place(page, 7, 3, 0.2);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(q.x, q.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.press('v');
    await expect(part(page, 'R1')).not.toHaveAttribute('transform', /translate\(6 3\)/);
    await part(page, 'D1').click({ button: 'right' });
    await expect(inspector(page)).toContainText(/Current through\s*2\d(\.\d)? mA/);
    expect(errors).toEqual([]);
  });

  test('a wire between two pads: the battery is shorted, its tip says so', async ({ page }) => {
    await menu(page, 'Circuits', 'LED with resistor');
    await cable(page, 'J1.1', 'J1.2');
    await to3d(page);
    const b = await place(page, -3, -4, 3.6); // the battery stands beside the board
    await page.mouse.move(b.x, b.y);
    await expect(notes(page)).toContainText('short circuit');
  });

  test('legs hidden under a body are marked: labels while hovered in 2D, see-through body in 3D only while dragged', async ({ page }) => {
    await addPart(page, 'Buzzer (with generator)');
    const buzzer = page.locator('[data-part]');
    await expect(page.locator('text.pin-tag')).toHaveText(['+', '−']); // a new part is selected
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 300);
    await expect(page.locator('text.pin-tag')).toHaveCount(0);
    await buzzer.hover();
    await expect(page.locator('text.pin-tag')).toHaveText(['+', '−']);
    const [x, y] = /translate\((\S+) (\S+)\)/.exec((await buzzer.getAttribute('transform'))!)!.slice(1).map(Number);
    await to3d(page);
    const pins = () => scene(page, (s) => s.markedPins());
    const top = await place(page, x + 1.5, y, 3.9);
    await page.mouse.move(top.x, top.y);
    await page.waitForTimeout(300);
    expect(await pins()).toEqual([]);
    await page.mouse.down();
    await page.mouse.move(top.x + 30, top.y, { steps: 4 });
    await expect.poll(pins).toEqual(['+', '−']);
    await page.mouse.up();
    await expect.poll(pins).toEqual([]);
  });

  test('draws frames only while something changes or moves', async ({ page }) => {
    const frames = () => scene(page, (s) => s.frames);
    await menu(page, 'Circuits', 'LED with resistor');
    await to3d(page);
    await expect.poll(() => dots(page), { timeout: 20_000 }).toBeGreaterThan(5);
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
    const box = (await page.getByLabel('Board in 3D').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 20, { steps: 5 });
    await page.mouse.up({ button: 'right' });
    await expect.poll(frames, { timeout: 20_000 }).toBeGreaterThan(idle);
  });

  test('the board can be seen from below', async ({ page }) => {
    await menu(page, 'Circuits', 'LED with resistor');
    await to3d(page);
    await page.getByRole('button', { name: 'From below' }).click();
    await expect(page.getByRole('button', { name: 'From below' })).toHaveAttribute('aria-pressed', 'true');
  });
});

test('a big board: a slow turning view is drawn with fewer pixels and gets sharp again', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await menu(page, 'Circuits', '10 NE555 blinkers');
  await to3d(page);
  await expect.poll(() => scene(page, (s) => s.frames), { timeout: 30_000 }).toBeGreaterThan(1);
  const got = await scene(page, (s) => {
    const full = s.renderer.getPixelRatio();
    s.setRough(true);
    const rough = s.renderer.getPixelRatio();
    s.sharpen();
    return { full, rough };
  });
  expect(got.rough).toBeLessThan(got.full);
  await expect.poll(() => scene(page, (s) => s.renderer.getPixelRatio()), { timeout: 30_000 }).toBe(got.full);
});

test.describe('on a high-density screen', () => {
  test.use({ deviceScaleFactor: 2 });
  test('3D quality in the options: Low without shadows at one pixel per CSS pixel, High', async ({ page }) => {
    test.setTimeout(180_000); // High (the default) at 2× takes seconds a frame
    const state = () => scene(page, (s) => ({ ratio: s.renderer.getPixelRatio(), shadows: s.sun.castShadow }));
    await page.goto('/');
    await menu(page, 'Circuits', 'LED with resistor');
    await to3d(page);
    await expect.poll(state, { timeout: 30_000 }).toEqual({ ratio: 2, shadows: true }); // High by default
    await menu(page, 'Options', 'Options');
    await page.getByLabel('3D quality').selectOption('low');
    await expect.poll(state, { timeout: 30_000 }).toEqual({ ratio: 1, shadows: false });
    await page.getByLabel('3D quality').selectOption('high');
    await expect.poll(state, { timeout: 30_000 }).toEqual({ ratio: 2, shadows: true });
  });
});

test('1, 2 and 3 show the schematic, the board and the board in 3D; Shift with a digit is an overlay', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('1');
  await expect(page.getByRole('tab', { name: 'Schematic' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('3');
  await expect(page.locator('canvas').first()).toBeVisible();
  await page.keyboard.press('2');
  await expect(page.locator('[data-board]')).toBeVisible();
  const on = page.locator('.views').getByRole('button', { name: /Overlays/ });
  const before = await on.textContent();
  await page.keyboard.press('Shift+Digit3');
  await expect(on).not.toHaveText(before!);
});
