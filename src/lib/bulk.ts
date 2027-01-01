// Changing many parts at once (the window of a selection, the table of parts): what a part's settings are, reading a typed value, and the
// cases all of them come in.
import type { PartInst } from './circuit';
import { PART } from './parts';
import type { Param } from './parts/types';
import { modelOf } from './parts/models';
import { caseName, footprintsOf, offBoard } from './pcb/footprints';
import { tr } from './i18n';
import { formatSI, parseSI, snap, type Series } from './units';

type NumParam = Extract<Param, { range: unknown }>;
export const isNumber = (s: Param): s is NumParam => 'range' in s;

/** The settings a part shows first: no hidden and advanced ones, those of a generic part only for the generic model. */
export function settingsOf(inst: PartInst): [string, Param][] {
  const def = PART[inst.type], generic = !def.models || modelOf(def, inst.p)?.id === 'generic';
  return Object.entries(def.params).filter(([, s]) => !s.hidden && !s.advanced && (!s.generic || generic));
}
/** The value a part is known by (the resistance of a resistor): its first number with a unit, else its first number. */
export function mainOf(inst: PartInst): [string, NumParam] | undefined {
  const l = settingsOf(inst).filter((e): e is [string, NumParam] => isNumber(e[1]));
  return l.find(([, s]) => s.unit) ?? l[0];
}
const whole = (s: NumParam, inst: PartInst) => (s.of ? +inst.p[s.of] : 1);
export const showNumber = (s: NumParam, inst: PartInst, v: number) => (s.unit ? formatSI(v * whole(s, inst), s.unit) : s.range[1] > 1 ? String(v) : `${Math.round(v * 100)}%`);
/** A typed value as the part keeps it; null when it cannot be read or is out of range. */
export function readNumber(s: NumParam, inst: PartInst, text: string, series: Series): number | null {
  const pct = !s.unit && s.range[1] <= 1, got = pct ? parseFloat(text.replace(',', '.')) / 100 : parseSI(text, s.unit ?? ''), k = whole(s, inst);
  if (got === null || !Number.isFinite(got) || got < s.range[0] * k || got > s.range[1] * k) return null;
  return (s.series ? Math.min(s.range[1] * k, Math.max(s.range[0] * k, snap(got, series))) : got) / k;
}
export const rangeText = (s: NumParam, inst: PartInst) => tr`Type a value from ${showNumber(s, inst, s.range[0])} to ${showNumber(s, inst, s.range[1])}`;

/** The cases every one of these parts can have: ids with their names. */
export function casesOf(parts: readonly Pick<PartInst, 'type'>[]): { id: string; name: string }[] {
  const types = [...new Set(parts.map((p) => p.type))];
  if (!types.length || types.some(offBoard)) return [];
  const lists = types.map((t) => footprintsOf(t));
  return lists[0].filter((f) => lists.every((l) => l.some((g) => g.id === f.id))).map((f) => ({ id: f.id, name: tr(caseName(f)) }));
}
