// Lessons: the panel left of the board ticks off steps as the circuit is built, wired and used on the page.
import { test, expect } from '@playwright/test';
import { addPart, hole, menu, wire } from './helpers';

test('the first lesson, built by hand', async ({ page }) => {
  await page.goto('/');
  await addPart(page, 'Resistor');
  await menu(page, 'Lessons', '1. Light an LED');
  const lesson = page.getByRole('complementary', { name: 'Lesson', exact: true });
  const done = lesson.locator('li.done');
  await expect(lesson).toContainText('Lesson 1 of 7');
  await expect(page.locator('[data-part]')).toHaveCount(0); // an empty board
  await expect(done).toHaveCount(0);

  await lesson.getByRole('button', { name: 'Show a hint' }).click();
  await expect(lesson).toContainText('Click “9 V battery” in the components panel');

  await addPart(page, '9 V battery');
  await expect(done).toHaveCount(0);
  await page.locator('[data-term="battery1.pos"]').click();
  await hole(page, 1, 0).click();
  await page.locator('[data-term="battery1.neg"]').click();
  await hole(page, 1, 1).click();
  await expect(done).toHaveCount(1);

  // A solution brings the rest; the last step stays to do.
  await lesson.getByRole('button', { name: 'Show a solution' }).click();
  await expect(done).toHaveCount(2);
  await page.reload();
  await expect(done).toHaveCount(2); // the open lesson is kept
  await page.locator('[data-part="r"]').click({ button: 'right' });
  const value = page.locator('.inspector input[type=text]').first();
  await value.fill('2.2k');
  await value.press('Enter');
  await expect(done).toHaveCount(3);
  await expect(lesson).toContainText('Done!');

  await lesson.getByRole('button', { name: 'Next: Switch the LED with a button' }).click();
  await expect(lesson).toContainText('Lesson 2 of 7');
  await expect(done).toHaveCount(0);
  await lesson.getByRole('button', { name: 'Close the lesson' }).click();
  await expect(lesson).toBeHidden();
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('button', { name: 'Lessons', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '1. Light an LED ✓' })).toBeVisible();
});

test('a button held with the mouse; what is wrong is said in the lesson', async ({ page }) => {
  await page.goto('/');
  await menu(page, 'Lessons', '2. ');
  const lesson = page.getByRole('complementary', { name: 'Lesson', exact: true });
  await wire(page, [5, 0], [5, 1]); // a short circuit
  await expect(lesson).toContainText('short circuit');
  await lesson.getByRole('button', { name: 'Show a solution' }).click();
  await expect(lesson.locator('li.done')).toHaveCount(1);
  await expect(lesson).not.toContainText('short circuit');
  await page.locator('[data-part="s"]').hover();
  await page.mouse.down();
  await expect(lesson.locator('li.done')).toHaveCount(2);
  await page.mouse.up();
  await expect(lesson).toContainText('Done!');
});

test('the Nano: a faster program finishes the lesson', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await menu(page, 'Lessons', '7. ');
  const lesson = page.getByRole('complementary', { name: 'Lesson', exact: true });
  await lesson.getByRole('button', { name: 'Show a solution' }).click();
  await expect(lesson.locator('li.done')).toHaveCount(1, { timeout: 30_000 });
  await page.locator('[data-part="nano"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Program…' }).click();
  const editor = page.locator('textarea').first();
  await editor.fill((await editor.inputValue()).replaceAll('delay(500)', 'delay(100)'));
  await page.getByRole('button', { name: 'Compile and upload' }).click();
  await expect(lesson).toContainText('Done!', { timeout: 60_000 });
});
