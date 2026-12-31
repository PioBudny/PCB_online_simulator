// The schematic: a circuit of its own, with its own simulation.
import { test, expect } from '@playwright/test';
import { addPart, menu, openDoc } from './helpers';

test('schematic view: draws the example, wires join and part symbols, the board stays as it is', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).click();
  const sch = page.getByRole('application', { name: 'Schematic' });
  for (const id of ['BT1', 'R1', 'D1']) await expect(sch.locator(`[data-sym="${id}"]`)).toBeVisible();
  await expect(sch.locator('[data-sym^="$"]')).toHaveCount(2); // ground symbols
  const led = sch.locator('[data-sym="D1"]');
  await led.click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/2\d\.\d mA/);
  await page.keyboard.press('Escape');
  // Hovering a wire shows the voltage of its net.
  const wire = sch.getByRole('button', { name: /Wire to (R1\.b|D1\.a)/ });
  await wire.hover({ force: true }); // a straight line has a flat box
  await expect(page.getByRole('tooltip')).toContainText(/Net · \d/);
  // Delete the wire between the resistor and the LED: the LED goes dark.
  await wire.click({ force: true });
  await page.keyboard.press('Delete');
  await expect(sch.locator('polyline.hit')).toHaveCount(3);
  await led.click({ button: 'right' });
  await expect(page.locator('.inspector')).not.toContainText(/\d mA/);
  await page.keyboard.press('Escape');
  // Wire it again pin to pin: it lights up.
  await sch.locator('[data-pin="R1.b"]').click();
  await sch.locator('[data-pin="D1.a"]').click();
  await led.click({ button: 'right' });
  await expect(page.locator('.inspector')).toContainText(/2\d\.\d mA/);
  await page.keyboard.press('Escape');
  // A part added here is on the schematic only; the link keeps both circuits.
  await addPart(page, 'Resistor');
  await expect(sch.locator('[data-sym="R2"]')).toBeVisible();
  await page.getByRole('tab', { name: '2D' }).click();
  await expect(page.locator('[data-part="R1"]')).toBeVisible();
  await expect(page.locator('[data-part="R2"]')).toHaveCount(0);
  await page.waitForTimeout(600);
  await page.goto(page.url());
  await page.getByRole('tab', { name: 'Schematic' }).click();
  await expect(page.locator('[data-sym="R2"]')).toBeVisible();
});

test('schematic view: the left button draws a box that selects several symbols, which move together; the right button drags the view', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).click();
  const sch = page.getByRole('application', { name: 'Schematic' });
  const [r, d] = [sch.locator('[data-sym="R1"]'), sch.locator('[data-sym="D1"]')];
  await expect(d).toBeVisible();
  // A box from empty space round the resistor and the LED.
  const [br, bd] = [(await r.boundingBox())!, (await d.boundingBox())!];
  const x0 = Math.min(br.x, bd.x) - 4, y0 = Math.min(br.y, bd.y) - 4;
  const x1 = Math.max(br.x + br.width, bd.x + bd.width) + 4, y1 = Math.max(br.y + br.height, bd.y + bd.height) + 4;
  // Start on empty space (not on a wire or a pin) just outside the box's corner.
  const start = await page.evaluate(([x, y]) => {
    for (let k = 0; k < 40; k++) {
      const [px, py] = [x - k * 3, y - k * 3];
      if ((document.elementFromPoint(px, py) as Element | null)?.matches('svg[aria-label="Schematic"]')) return [px, py];
    }
    return [x, y];
  }, [x0, y0]);
  await page.mouse.move(start[0], start[1]);
  await page.mouse.down();
  await page.mouse.move((start[0] + x1) / 2, (start[1] + y1) / 2, { steps: 3 });
  await expect(sch.locator('rect.marquee')).toHaveCount(1);
  await page.mouse.move(x1, y1, { steps: 3 });
  await page.mouse.up();
  await expect(r).toHaveClass(/selected/);
  await expect(d).toHaveClass(/selected/);
  await expect(page.locator('.hint')).toContainText(/\d selected/);
  // The arrow keys move all of them.
  const [tr, td] = [await r.getAttribute('transform'), await d.getAttribute('transform')];
  await page.keyboard.press('ArrowRight');
  await expect(r).not.toHaveAttribute('transform', tr!);
  await expect(d).not.toHaveAttribute('transform', td!);
  // The right button drags the view and keeps the selection.
  const vb = await sch.getAttribute('viewBox');
  await page.mouse.move(start[0], start[1]);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(start[0] + 60, start[1] + 40, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  await expect(sch).not.toHaveAttribute('viewBox', vb!);
  await expect(r).toHaveClass(/selected/);
  await expect(page.locator('.inspector')).toHaveCount(0); // no part window after a drag
  // A click on empty space clears the selection.
  await page.mouse.click(start[0], start[1]);
  await expect(sch.locator('.sym.selected')).toHaveCount(0);
});

test('schematic view: a wire drawn from the middle of a wire joins its net', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Circuits', 'LED with resistor');
  await page.getByRole('tab', { name: 'Schematic' }).click();
  const sch = page.getByRole('application', { name: 'Schematic' });
  await addPart(page, 'Resistor');
  await expect(sch.locator('[data-sym="R2"]')).toBeVisible();
  // Its far end to ground first: no current yet (the other end is open).
  await sch.locator('[data-pin="R2.b"]').click();
  await sch.locator('[data-pin="BT1.neg"]').click();
  const inspect = async () => {
    await sch.locator('[data-sym="R2"]').click({ button: 'right' });
    const text = await page.locator('.inspector').innerText();
    await page.keyboard.press('Escape');
    return text;
  };
  expect(await inspect()).not.toMatch(/\d mA/);
  // Click the middle of the wire between the resistor and the LED, then the new resistor's free pin.
  const wire = sch.locator('polyline.wire[data-branch="D1.a"], polyline.wire[data-branch="R1.b"]').first();
  const pts = (await wire.getAttribute('points'))!.split(' ').map((p) => p.split(',').map(Number));
  const [a, b] = [pts[0], pts[1]];
  const mid = await page.evaluate(
    ([x, y]) => {
      const svg = document.querySelector('svg[aria-label="Schematic"]') as SVGSVGElement;
      const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
      return { x: p.x, y: p.y };
    },
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
  );
  await page.mouse.click(mid.x, mid.y);
  await expect(sch.locator('circle.junction.start')).toHaveCount(1);
  await expect(page.locator('.hint')).toContainText('Click another pin or a wire');
  await sch.locator('[data-pin="R2.a"]').click();
  await expect(sch.locator('circle.junction.start')).toHaveCount(0);
  // The net of the LED's anode now has the new resistor: a junction dot, and current through it.
  await expect(sch.locator('circle.junction:not(.start)')).not.toHaveCount(0);
  await expect.poll(inspect).toMatch(/\d mA/);
});

test('schematic view: a selection goes to a sheet of its own, which is opened, renamed and unpacked', async ({ page }) => {
  await openDoc(page, {}, { sch: { parts: [{ id: 'BT1', type: 'battery', x: 0, y: 0, rot: 0, p: { voltage: 9 } }, { id: 'R1', type: 'resistor', x: 0, y: 0, rot: 0, p: { resistance: 330 } }, { id: 'R2', type: 'resistor', x: 0, y: 0, rot: 0, p: { resistance: 330 } }], wires: [],
    sch: { at: { BT1: { x: 0, y: 0, rot: 1 }, R1: { x: 6, y: 0, rot: 0 }, R2: { x: 14, y: 0, rot: 0 } }, power: [], wires: [['BT1.pos', 'R1.a'], ['R1.b', 'R2.a'], ['R2.b', 'BT1.neg']] } } } as never);
  await page.keyboard.press('1');
  const sym = (id: string) => page.locator(`[data-sym="${id}"]`);
  await sym('R1').click();
  await sym('R2').click({ modifiers: ['Shift'] });
  await page.locator('[data-new-sheet]').click();
  await expect(sym('R1')).toHaveCount(0);
  await expect(page.locator('[data-pin^="$S1."]')).toHaveCount(2);
  await sym('$S1').click({ button: 'right' });
  await page.locator('[data-sheet-name]').fill('Load');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Load' })).toBeVisible();
  await sym('$S1').dblclick();
  await expect(sym('R2')).toBeVisible();
  await expect(sym('BT1')).toHaveCount(0);
  await expect(page.locator('[data-sym^="$"]')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Main sheet' }).click();
  await sym('$S1').click({ button: 'right' });
  await page.locator('[data-sheet-unpack]').click();
  await expect(sym('R1')).toBeVisible();
  await expect(page.locator('.pages')).toHaveCount(0);
});
