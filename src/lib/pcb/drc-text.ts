// The findings of the design rule check in words: for the Problems list, the marks on the board and their tips.
import type { Circuit } from '../circuit';
import { tr } from '../i18n';
import type { Msg } from '../messages';
import type { Rule, Violation } from './drc';
import { drc } from './drc';

export const RULE_NAMES: Record<Rule, string> = {
  short: 'Two nets joined', clearance: 'Copper too near', width: 'Track too thin', ring: 'Too little copper round a hole', holes: 'Holes too near', edge: 'Too near the edge',
  missing: 'Not connected yet', overlap: 'Parts on top of each other', outside: 'Part off the board', dangling: 'Leads nowhere',
};
const n = (x?: number) => `${+(x ?? 0).toFixed(2)} mm`;

/** What it is called: a track, a via, or the pad's own name. */
function nameOf(c: Circuit, ref: string) {
  const net = c.pcb!.tracks.some((t) => t.id === ref) ? tr('a track') : c.pcb!.vias.some((v) => v.id === ref) ? tr('a via') : null;
  return net ?? ref;
}
export function violationText(c: Circuit, v: Violation): { text: string; fix: string } {
  const [a, b] = v.refs.map((r) => nameOf(c, r)), net = (ref: string) => c.pcb!.nets.find((x) => x.pins.includes(ref))?.name ?? ref;
  switch (v.rule) {
    case 'short': return { text: tr`Nets ${net(v.refs[0])} and ${net(v.refs[1])} are joined by copper (${a}, ${b}).`, fix: tr('Take off the track that joins them, or say that they are one net.') };
    case 'clearance': return { text: tr`${a} and ${b} are ${n(v.value)} apart: at least ${n(v.least)} is needed.`, fix: tr('Move one of them away.') };
    case 'width': return { text: tr`A track ${n(v.value)} wide: the least is ${n(v.least)}.`, fix: tr('Make it wider in its window.') };
    case 'ring': return { text: tr`The copper ring of a via is ${n(v.value)}: the least is ${n(v.least)}.`, fix: tr('Make the via larger or its hole smaller.') };
    case 'holes': return { text: tr`Two holes are ${n(v.value)} apart: at least ${n(v.least)} is needed.`, fix: tr('Move the via away.') };
    case 'edge': return { text: tr`${a} is ${n(v.value)} from the edge of the board: ${n(v.least)} is needed.`, fix: tr('Move it inwards or make the board larger.') };
    case 'missing': return { text: tr`${v.refs[1]} and ${v.refs[2]} belong to net ${c.pcb!.nets.find((x) => x.id === v.refs[0])?.name ?? ''} but no copper joins them yet.`, fix: tr('Draw the track (X), or let the autorouter do it.') };
    case 'overlap': return { text: tr`${a} and ${b} are on top of each other.`, fix: tr('Move one of them, or put it on the other side (F).') };
    case 'outside': return { text: tr`${a} has pads outside the board.`, fix: tr('Move it onto the board or drag the edge of the board out.') };
    case 'dangling': return { text: tr`${a} ends without joining anything.`, fix: tr('Lead it to a pad or take it off.') };
  }
}

/** The findings as messages; missing connections come as one. */
export function drcMessages(c: Circuit): Msg[] {
  const list = drc(c), missing = list.filter((v) => v.rule === 'missing');
  const out = list.filter((v) => v.rule !== 'missing').map((v): Msg => {
    const t = violationText(c, v), part = c.parts.find((p) => p.id === v.refs[0].split('.')[0])?.id, track = v.refs.find((r) => /^[tv]\d+$/.test(r) && [...c.pcb!.tracks, ...c.pcb!.vias].some((x) => x.id === r));
    return { level: v.severity === 'error' ? 'error' : 'warn', ...t, rule: v.rule, at: v.at, ...(track ? { track } : part && { part }) };
  });
  if (missing.length === 1) out.push({ level: 'info', ...violationText(c, missing[0]), rule: 'missing', at: missing[0].at });
  else if (missing.length) out.push({ level: 'info', text: tr`${missing.length} connections are not laid yet.`, fix: tr('Draw the tracks (X), or let the autorouter do it.'), rule: 'missing', at: missing[0].at });
  return out;
}
