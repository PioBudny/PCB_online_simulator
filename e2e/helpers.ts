// Helpers shared by the end-to-end tests.
import type { Page } from '@playwright/test';

export const hole = (page: Page, x: number, y: number) => page.locator(`[data-hole="${x},${y}"]`);
export const wire = async (page: Page, a: [number, number], b: [number, number]) => {
  await hole(page, ...a).click();
  await hole(page, ...b).click();
};
export const menu = async (page: Page, top: string, item: string) => {
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: top, exact: true }).click();
  const target = page.getByRole('menuitem', { name: new RegExp('^' + item.replace(/[()]/g, '\\$&')) });
  // Grouped menus (Circuits) open a group to the side: try the groups until the item shows.
  const groups = page.locator('.menubar [role=menu] > .sub > [aria-haspopup=menu]');
  for (let k = 0; !(await target.isVisible()) && k < (await groups.count()); k++) await groups.nth(k).hover();
  await target.click();
};
export const panel = (page: Page) => page.getByRole('complementary', { name: 'Components' });
export const addPart = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true }).click();
/** Clicks a panel point (panel units: x from the left edge, y up from the bottom) of an instrument `width` wide. */
export const panelClick = async (page: Page, id: string, width: number, x: number, y: number) => {
  const b = (await page.locator(`[data-part="${id}"]`).boundingBox())!;
  const k = b.width / width;
  await page.mouse.click(b.x + x * k, b.y + b.height + y * k);
};
