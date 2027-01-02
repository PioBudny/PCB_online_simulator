import { expect, test } from 'vitest';
import { traceback } from './traceback';

const HEAD = 'Traceback (most recent call last):\r\n';
test('the line of the program where the last error happened', () => {
  expect(traceback('hello\r\n')).toBeUndefined();
  expect(traceback(HEAD + '  File "<stdin>", line 9, in <module>\r\n  File "<stdin>", line 3, in f\r\nNameError: name \'x\' isn\'t defined\r\n')).toEqual({ line: 3, text: "NameError: name 'x' isn't defined" });
  expect(traceback(HEAD + '  File "<stdin>", line 2, in <module>\r\n  File "ssd1306.py", line 40, in show\r\nOSError: [Errno 5] EIO\r\n')?.line).toBe(2);
  // Still being printed.
  expect(traceback(HEAD + '  File "<stdin>", line 9')).toBeUndefined();
});
