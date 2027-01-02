import { expect, test } from 'vitest';
import { nextIndent } from './indent';

test('a new line keeps the indentation and steps in after a block opener', () => {
  expect(nextIndent('x = 1', '    ')).toBe('');
  expect(nextIndent('a\n  b = 1', '    ')).toBe('  ');
  expect(nextIndent('void loop() {', '  ')).toBe('  ');
  expect(nextIndent('while True:\n    if x:', '    ')).toBe('        ');
});
