// The Program windows' editors: Enter keeps the line's indentation (one step more after a line that opens a block).
/** What a new line starts with, for the text before the caret. `step`: one level of indentation. */
export function nextIndent(before: string, step: string): string {
  const line = before.slice(before.lastIndexOf('\n') + 1);
  return line.match(/^[ \t]*/)![0] + (/[{:(\[]\s*$/.test(line) ? step : '');
}

/** Enter in a code editor; true when it was that key. The browser's own insert keeps Ctrl+Z working. */
export function autoIndent(e: KeyboardEvent, step: string): boolean {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return false;
  const t = e.currentTarget as HTMLTextAreaElement;
  e.preventDefault();
  document.execCommand('insertText', false, '\n' + nextIndent(t.value.slice(0, t.selectionStart), step));
  return true;
}
