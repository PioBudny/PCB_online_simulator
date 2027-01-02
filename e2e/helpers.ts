// Helpers shared by the end-to-end tests.
import type { Page } from '@playwright/test';
import lz from 'lz-string';
import type { Circuit, Doc } from '../src/lib/circuit';

export const part = (page: Page, id: string) => page.locator(`[data-part="${id}"]`);
export const tracks = (page: Page) => page.locator('[data-track]');
export const vias = (page: Page) => page.locator('[data-via]');
export const inspector = (page: Page) => page.locator('.inspector');
/** Diagnostics are shown in the hover tip of the part they are about. */
export const notes = (page: Page) => page.getByRole('tooltip').locator('p');

/** Where a point of the board (pitches from its top left corner) is on the screen. */
export const at = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => {
    const g = document.querySelector<SVGGraphicsElement>('[data-board]')!;
    const p = new DOMPoint(x, y).matrixTransform(g.getScreenCTM()!);
    return [p.x, p.y] as [number, number];
  }, [x, y]);
export const clickAt = async (page: Page, x: number, y: number, o?: Parameters<Page['mouse']['click']>[2]) => page.mouse.click(...(await at(page, x, y)), o);
/** The middle of a pad or of a terminal ("R1.a", "BT1.pos") on the screen. */
export const middle = async (page: Page, on: string): Promise<[number, number]> => {
  const b = (await page.locator(`[data-pad="${on}"], [data-term="${on}"]`).first().boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
};
export const clickPad = async (page: Page, on: string, o?: Parameters<Page['mouse']['click']>[2]) => page.mouse.click(...(await middle(page, on)), o);
/** Drags from one place on the screen to another. */
export const drag = async (page: Page, from: readonly [number, number], to: readonly [number, number]) => {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
};
/** Draws a track from pad to pad, with the bends in between (board coordinates), and picks the select tool again. */
export const track = async (page: Page, a: string, b: string, ...bends: [number, number][]) => {
  await page.keyboard.press('x');
  await clickPad(page, a);
  for (const p of bends) await clickAt(page, ...p);
  const to = await middle(page, b);
  await page.mouse.move(...to, { steps: 3 });
  await page.mouse.click(...to);
  await page.keyboard.press('s');
};
/** A wire from pad to pad, or from the terminal of an instrument. */
export const cable = async (page: Page, a: string, b: string) => {
  await page.keyboard.press('b');
  await clickPad(page, a);
  await clickPad(page, b);
  await page.keyboard.press('s');
};
/** Opens a project from a link. */
export const openDoc = (page: Page, pcb: Partial<Circuit>, more: Partial<Doc> & { lib?: unknown[] } = {}) =>
  page.goto('/#' + lz.compressToEncodedURIComponent(JSON.stringify({ pcb: { parts: [], wires: [], ...pcb }, sch: { parts: [], wires: [] }, ...more })));

export const menu = async (page: Page, top: string, item: string) => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: top, exact: true }).click();
  const target = page.getByRole('menuitem', { name: new RegExp('^' + item.replace(/[()+]/g, '\\$&')) }).first();
  // Grouped menus (Circuits) open a group to the side: try the groups until the item shows.
  const groups = page.locator('.menubar [role=menu] > .sub > [aria-haspopup=menu]');
  for (let k = 0; !(await target.isVisible()) && k < (await groups.count()); k++) await groups.nth(k).hover();
  await target.click();
};
/** The link that File → Copy link to this project puts on the clipboard. */
export const copiedLink = async (page: Page) => {
  await page.evaluate(() => (navigator.clipboard.writeText = async (text) => void (document.documentElement.dataset.copied = text)));
  await menu(page, 'File', 'Copy link');
  return (await page.locator('html').getAttribute('data-copied'))!;
};
export const panel = (page: Page) => page.getByRole('complementary', { name: 'Components' });
export const addPart = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true }).click();
/** Clicks a panel point (panel units: x from the left edge, y up from the bottom) of an instrument `width` wide. */
export const panelClick = async (page: Page, id: string, width: number, x: number, y: number) => {
  const b = (await part(page, id).boundingBox())!;
  const k = b.width / width;
  await page.mouse.click(b.x + x * k, b.y + b.height + y * k);
};
