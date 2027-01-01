// The unit lengths are shown and typed in: millimetres, or mils (thousandths of an inch, 0.0254 mm), as chosen in Options.
// Inside, everything stays in millimetres and pitches.
export const units = $state({ mil: false });

const MIL = 0.0254;
export const unitName = () => (units.mil ? 'mil' : 'mm');
/** A length in mm as a number in the chosen unit. */
export const shown = (mm: number, digits = 3) => (units.mil ? +(mm / MIL).toFixed(Math.max(0, digits - 2)) : +mm.toFixed(digits));
/** A length in mm as a text with its unit. */
export const len = (mm: number, digits = 2) => `${shown(mm, digits)} ${unitName()}`;
/** What was typed, in mm: in the chosen unit, or with a unit of its own ("10mil", "0.25 mm", "0.1in"); NaN: no number. */
export function typed(text: string): number {
  const m = /^\s*([+-]?\d*[.,]?\d+)\s*(mm|mils?|in|")?\s*$/i.exec(text);
  if (!m) return NaN;
  const v = parseFloat(m[1].replace(',', '.')), unit = m[2]?.toLowerCase() ?? unitName();
  return unit === 'mm' ? v : unit.startsWith('mil') ? v * MIL : v * 25.4;
}
/** A place typed as "x y" (also with `;` or `,` and a space between), "@" in front: from the last place. */
export function typedPlace(text: string): { x: number; y: number; from: boolean } | null {
  const t = text.trim(), from = t[0] === '@', parts = t.replace(/^@/, '').trim().split(/\s*;\s*|,\s+|\s+(?![a-z"])/i);
  if (parts.length !== 2) return null;
  const [x, y] = parts.map(typed);
  return Number.isNaN(x) || Number.isNaN(y) ? null : { x, y, from };
}
