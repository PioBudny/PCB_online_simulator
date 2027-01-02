// The board in 3D. CI draws WebGL in software: a frame can take seconds, so most tests use the low quality.
import { test, expect, type Page } from '@playwright/test';
import { addPart, cable, inspector, menu, notes, openDoc, part } from './helpers';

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

  test('the values of currents stand on the parts; the light goes out completely, and a lit LED lights the board', async ({ page }) => {
    await menu(page, 'Circuits', 'LED with resistor');
    await page.keyboard.press('Shift+Digit3');
    await to3d(page);
    await expect.poll(() => page.evaluate(() => (window as unknown as { scene3d: { amps?: { tags: { children: unknown[] } } } }).scene3d.amps?.tags.children.length ?? 0)).toBeGreaterThan(1);
    await page.getByRole('button', { name: '☀ Light' }).click();
    await page.getByLabel('Light brightness').fill('0');
    type Dark = { scene: { background: { getHex(): number } }; lampLights: { intensity: number }[] };
    await expect.poll(() => page.evaluate(() => { const s = (window as unknown as { scene3d: Dark }).scene3d; return [s.scene.background.getHex(), s.lampLights.filter((l) => l.intensity > 0).length]; })).toEqual([0, 1]);
  });

  test('the board can be seen from below', async ({ page }) => {
    await menu(page, 'Circuits', 'LED with resistor');
    await to3d(page);
    await page.getByRole('button', { name: /Layers$/ }).first().click();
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
  // The scene takes long to start with software WebGL.
  await expect(page.getByLabel('Board in 3D')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('2');
  await expect(page.locator('[data-board]')).toBeVisible();
  const on = page.locator('.bar').getByRole('button', { name: /Overlays/ });
  const before = await on.textContent();
  await page.keyboard.press('Shift+Digit3');
  await expect(on).not.toHaveText(before!);
});

test.describe('drawing in 3D', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem('pcb-settings', JSON.stringify({ quality3d: 'low', view: '3d', layer: '3d', panel: false })));
    await openDoc(page, { parts: [{ id: 'R1', type: 'resistor', x: 6, y: 4, rot: 0, p: { resistance: 330 } }, { id: 'R2', type: 'resistor', x: 14, y: 9, rot: 0, p: { resistance: 330 } }],
      pcb: { w: 26, h: 15, layers: 2, tracks: [], vias: [], zones: [], nets: [{ id: 'n1', name: 'A', pins: ['R1.b', 'R2.a'] }], rules: { track: 0.5, power: 0.5, min: 0.2, clear: 0.2, via: 0.8, drill: 0.4, ring: 0.15, edge: 0.5, holes: 0.25, hole: 0.2, silk: 0, parts: 0 } } } as never);
    await expect(page.locator('[data-plate]')).toHaveAttribute('style', /matrix3d/, { timeout: 30_000 });
  });
  const go = async (page: Page, x: number, y: number) => { const p = await place(page, x, y); await page.mouse.move(p.x, p.y, { steps: 3 }); return p; };
  const click = async (page: Page, x: number, y: number) => { const p = await go(page, x, y); await page.mouse.click(p.x, p.y); };

  test('the picture lies on the board; a track, a via and a dragged track; layers and overlays', async ({ page }) => {
    // A pad in the picture is where the scene has it.
    await expect(page.locator('[data-missing]')).toHaveCount(1);
    await page.keyboard.press('x');
    await click(page, 10, 4);
    await click(page, 12, 6);
    await page.keyboard.press('v'); // a via, and on at the bottom: the layers are shown by their colors
    await expect(page.locator('.layers select').first()).toHaveValue('layers');
    await click(page, 14, 9);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-missing]')).toHaveCount(0);
    await expect(page.locator('[data-track]').first()).toBeAttached();
    await expect(page.locator('[data-via]')).toHaveCount(1);
    const pad = (await page.locator('[data-pad="R1.b"] .hole').boundingBox())!, want = await place(page, 10, 4);
    expect(Math.hypot(pad.x + pad.width / 2 - want.x, pad.y + pad.height / 2 - want.y)).toBeLessThan(2);
    // The window of the board by a right click, and an overlay of the 2D board.
    await page.keyboard.press('Escape');
    const p = await go(page, 20, 3);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(inspector(page)).toContainText('Board');
    await page.keyboard.press('Shift+Digit9');
    await page.keyboard.press('Shift+Digit6');
    await expect(page.locator('[data-tag="R1.a"]')).toBeAttached();
  });

  test('parts are moved by their bodies; without their models they are outlines; the view from below is the other side', async ({ page }) => {
    await page.getByRole('button', { name: /Layers$/ }).first().click();
    await page.locator('[data-models]').selectOption('outline');
    await expect(page.locator('[data-plate] [data-part="R1"]')).toBeAttached();
    await page.locator('[data-models]').selectOption('solid');
    const a = await place(page, 8, 4, 0.5), b = await place(page, 8, 7, 0.5);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('[data-missing]')).not.toHaveAttribute('y1', '4');
    await page.keyboard.press('Shift+F');
    await expect(page.locator('[data-plate] g[transform^="translate(26"]').first()).toBeAttached();
    await expect(page.locator('[data-layer-button="B"]')).toHaveAttribute('aria-pressed', 'true');
  });
});
