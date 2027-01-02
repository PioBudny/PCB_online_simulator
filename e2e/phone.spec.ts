// A phone held upright: the bars fit, grouped menus open by tapping, the components panel starts closed and lies over the
// board; holding a finger opens a window, two fingers zoom.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { menu, middle, tracks } from './helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test('on a phone the bars are on the screen, an example opens by tapping and the panel lies over the board', async ({ page }) => {
  await page.goto('/');
  for (const name of ['Help', '↺ Reset', 'Panels', 'Lay all tracks']) await expect(page.getByRole('button', { name, exact: name !== 'Panels' }).first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('complementary', { name: 'Components' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Circuits', exact: true }).tap();
  await page.locator('.menubar .sub > button').first().tap();
  const example = page.locator('.menubar .flyout [role=menuitem]').first();
  await expect(example).toBeInViewport({ ratio: 1 });
  await example.tap();
  await expect(page.locator('.menubar [role=menu]')).toHaveCount(0);
  const board = page.getByRole('application', { name: 'Board' }), wide = (await board.boundingBox())!.width;
  await page.getByRole('button', { name: 'Show components' }).tap();
  await expect(page.getByRole('searchbox', { name: 'Search components' })).toBeInViewport();
  expect((await board.boundingBox())!.width).toBe(wide);
});

// Real fingers through the browser's protocol: page.touchscreen only taps.
type Pt = [number, number];
const fingers = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, pts: Pt[]) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  return {
    async hold(at: Pt) {
      await send('touchStart', [at]);
      await page.waitForTimeout(800);
      await send('touchEnd', []);
    },
    /** One finger per path, from the first point to the second. */
    async drag(...paths: [Pt, Pt][]) {
      for (let n = 1; n <= paths.length; n++) await send('touchStart', paths.slice(0, n).map((p) => p[0]));
      for (let k = 1; k <= 5; k++) await send('touchMove', paths.map(([a, b]) => [a[0] + ((b[0] - a[0]) * k) / 5, a[1] + ((b[1] - a[1]) * k) / 5] as Pt));
      await send('touchEnd', []);
    },
  };
};
const center = async (l: Locator): Promise<Pt> => {
  const b = (await l.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
};
const viewBox = async (view: Locator) => (await view.getAttribute('viewBox'))!.split(' ').map(Number);

for (const name of ['Board', 'Schematic']) {
  test(`fingers on the ${name.toLowerCase()}: holding a part opens its window, two fingers zoom`, async ({ page }) => {
    await page.goto('/');
    await menu(page, 'Circuits', 'LED with resistor');
    if (name === 'Schematic') await page.getByRole('tab', { name }).tap();
    const view = page.getByRole('application', { name });
    const led = view.locator(name === 'Schematic' ? '[data-sym="D1"]' : '[data-part="D1"]');
    const touch = await fingers(page);
    const at = await center(led), place = await led.getAttribute('transform');
    const before = await viewBox(view);

    await touch.hold(at);
    await expect(page.locator('.inspector')).toContainText('Current through');
    await page.locator('.inspector').getByRole('button', { name: 'Close' }).tap();

    // Spreading the fingers zooms in, and neither finger drags the part or opens a window.
    const [x, y] = at;
    await touch.drag([[x - 30, y], [x - 90, y]], [[x + 30, y], [x + 90, y]]);
    const zoomed = await viewBox(view);
    expect(zoomed[2]).toBeLessThan(before[2] * 0.6);
    await expect(page.locator('.inspector')).toHaveCount(0);

    // Two fingers moving together move the view.
    await touch.drag([[x - 40, y], [x - 40, y + 60]], [[x + 40, y], [x + 40, y + 60]]);
    const moved = await viewBox(view);
    expect(moved[1]).toBeLessThan(zoomed[1]);
    expect(moved[2]).toBeCloseTo(zoomed[2]);
    expect(await led.getAttribute('transform')).toBe(place);
  });
}

test('a track is laid by tapping two pads', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await menu(page, 'Board', 'Take all tracks off');
  await expect(tracks(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Track', exact: true }).tap();
  await page.touchscreen.tap(...(await middle(page, 'R1.b')));
  await page.touchscreen.tap(...(await middle(page, 'D1.a')));
  await expect(tracks(page)).not.toHaveCount(0);
});

test('one finger on the empty schematic moves the view', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).tap();
  const view = page.getByRole('application', { name: 'Schematic' });
  await expect(view.locator('[data-sym="D1"]')).toBeVisible();
  const box = (await view.boundingBox())!;
  const before = await viewBox(view);
  const touch = await fingers(page);
  await touch.drag([[box.x + 20, box.y + box.height * 0.8], [box.x + 90, box.y + box.height * 0.8]]);
  expect((await viewBox(view))[0]).toBeLessThan(before[0]);
});

test('in 3D holding a finger on a part opens its window and two fingers turn and zoom', async ({ page }) => {
  test.setTimeout(90_000); // software 3D on a busy machine: about 30 s
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: '3D' }).tap();
  const touch = await fingers(page);
  // The first screen point where the LED is under the finger.
  const at = () => page.evaluate(() => {
    const scene = (window as unknown as { scene3d?: { pick(e: { clientX: number; clientY: number }): { part?: string } } }).scene3d;
    const r = document.querySelector('canvas[aria-label="Board in 3D"]')?.getBoundingClientRect();
    if (!scene || !r) return null;
    for (let y = r.top; y < r.bottom; y += 6)
      for (let x = r.left; x < r.right; x += 6) if (scene.pick({ clientX: x, clientY: y }).part === 'D1') return [x, y] as [number, number];
    return null;
  });
  // Until the view has its size and has drawn, the picture still moves: wait for two looks that agree.
  let point = null as Awaited<ReturnType<typeof at>>;
  await expect.poll(async () => {
    const was = point;
    point = await at();
    return !!point && String(point) === String(was);
  }, { timeout: 30_000 }).toBe(true);
  await touch.hold(point!);
  await expect(page.locator('.inspector')).toContainText('Current through');
  await page.locator('.inspector').getByRole('button', { name: 'Close' }).tap();
  const far = () => page.evaluate(() => { const s = (window as unknown as { scene3d: { camera: { position: { distanceTo(p: unknown): number } }; controls: { target: unknown } } }).scene3d; return s.camera.position.distanceTo(s.controls.target); });
  const before = await far();
  await touch.drag([[160, 600], [100, 600]], [[230, 600], [290, 600]]);
  await expect.poll(far).toBeLessThan(before * 0.8);
});

test('a lesson stands under the board; a layer tapped while laying makes a via', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Lessons', '4. ');
  const lesson = page.getByRole('complementary', { name: 'Lesson', exact: true });
  const [board, panel] = [(await page.getByRole('application', { name: 'Board' }).boundingBox())!, (await lesson.boundingBox())!];
  expect(board.y + board.height).toBeLessThanOrEqual(panel.y + 1);
  await page.getByRole('button', { name: 'Track', exact: true }).tap();
  const [x, y] = await middle(page, 'R1.b');
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x + 30, y);
  await page.getByRole('button', { name: /Layers/ }).tap();
  await page.locator('[data-layer-button=B]').tap();
  await page.getByRole('button', { name: /▾ Layers/ }).tap();
  await page.touchscreen.tap(x + 90, y);
  await expect(lesson.locator('li.done').first()).toBeVisible();
});
