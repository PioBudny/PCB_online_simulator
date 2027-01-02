// Where a MicroPython program stopped: the line of the last error it printed on the serial port.
export function traceback(output: string): { line: number; text: string } | undefined {
  const at = output.lastIndexOf('Traceback (most recent call last):');
  if (at < 0) return;
  const rows = output.slice(at).split(/\r?\n/).slice(1);
  // The innermost call in the program itself (a module of the board has a file name of its own), then the error.
  const end = rows.findIndex((r) => !/^\s+File /.test(r));
  if (end < 0 || !rows[end].trim()) return;
  const line = rows.slice(0, end).map((r) => /File "<stdin>", line (\d+)/.exec(r)?.[1]).filter(Boolean).pop();
  return line ? { line: +line, text: rows[end].trim() } : undefined;
}
