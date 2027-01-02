// Lessons: the panel left of the board ticks off steps as the project does what they ask for.
import { test, expect } from '@playwright/test';
import { menu } from './helpers';

const SHOTS = process.env.SHOTS;

test('lessons from the schematic to the files: a hint, a solution, the next one, a step done by hand', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Lessons', '1. Draw a schematic');
  const lesson = page.getByRole('complementary', { name: 'Lesson', exact: true }), done = lesson.locator('li.done');
  await expect(lesson).toContainText('Lesson 1 of 7');
  await expect(page.locator('[data-sym]')).toHaveCount(0);
  await expect(done).toHaveCount(0);
  await lesson.getByRole('button', { name: 'Show a hint' }).click();
  await expect(lesson).toContainText('list of components');
  await lesson.locator('[data-solve]').click();
  await expect(done).toHaveCount(3);
  await expect(lesson).toContainText('Done!');
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Lessons', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '1. Draw a schematic ✓' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The second one: the parts are carried over by hand.
  await lesson.getByRole('button', { name: /^Next:/ }).click();
  await expect(lesson).toContainText('Lesson 2 of 7');
  await expect(done).toHaveCount(0);
  await menu(page, 'Board', 'Schematic and board');
  await page.locator('[data-carry]').click();
  await expect(done).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/lesson2.png` });
  await page.reload();
  await expect(done).toHaveCount(1); // the open lesson is kept

  await menu(page, 'Lessons', '3. Lay the tracks');
  await expect(done).toHaveCount(0);
  await menu(page, 'Board', 'Lay all tracks');
  await expect(done).toHaveCount(3);

  await menu(page, 'Lessons', '6. ');
  await expect(done).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/lesson6.png` });
  await menu(page, 'Board', 'Constraints and DRC');
  await page.locator('[data-group="width"] [data-mend]').first().click();
  await expect(done).not.toHaveCount(0);
  await page.locator('[data-group="dangling"] [data-mend]').first().click();
  await expect(done).toHaveCount(3);

  await menu(page, 'Lessons', '7. ');
  await lesson.locator('[data-solve]').click();
  await expect(done).toHaveCount(2);
  await menu(page, 'File', 'Files for production');
  await Promise.all([page.waitForEvent('download'), page.locator('[data-fab-all]').click()]);
  await expect(done).toHaveCount(3);
  await page.keyboard.press('Escape');
  await lesson.getByRole('button', { name: 'Close the lesson' }).click();
  await expect(lesson).toBeHidden();
});
