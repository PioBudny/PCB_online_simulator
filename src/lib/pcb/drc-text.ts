// The findings of the design rule check in words: for the Problems list, the marks on the board and their tips.
import type { Circuit } from '../circuit';
import { tr } from '../i18n';
import type { Mend } from '../mend';
import type { Msg } from '../messages';
import type { Violation } from './drc';
import { drc } from './drc';
import { len } from '../units.svelte';
import { toMm } from './types';

const n = (x?: number) => len(x ?? 0);

/** What it is called: a track, a via, or the pad's own name. */
function nameOf(c: Circuit, ref: string) {
  const net = c.pcb!.tracks.some((t) => t.id === ref) ? tr('a track') : c.pcb!.vias.some((v) => v.id === ref) ? tr('a via') : c.pcb!.texts?.some((t) => t.id === ref) ? tr('a text') : null;
  return net ?? ref;
}
export function violationText(c: Circuit, v: Violation): { text: string; fix: string } {
  const [a, b] = v.refs.map((r) => nameOf(c, r)), id = (r: string) => c.pcb!.nets.find((x) => x.id === r)?.name ?? r, net = (ref: string) => c.pcb!.nets.find((x) => x.pins.includes(ref))?.name ?? ref;
  switch (v.rule) {
    case 'short': return { text: tr`Nets ${net(v.refs[0])} and ${net(v.refs[1])} are joined by copper (${a}, ${b}).`, fix: tr('Take off the track that joins them, or say that they are one net.') };
    case 'clearance': return { text: tr`${a} and ${b} are ${n(v.value)} apart: at least ${n(v.least)} is needed.`, fix: tr('Move one of them away.') };
    case 'width': return { text: tr`A track ${n(v.value)} wide: the least is ${n(v.least)}.`, fix: tr('Make it wider in its window.') };
    case 'ring': return !v.refs[0].includes('.') ? { text: tr`The copper ring of a via is ${n(v.value)}: the least is ${n(v.least)}.`, fix: tr('Make the via larger or its hole smaller.') } : { text: tr`The copper round the hole of ${a} is ${n(v.value)}: the least is ${n(v.least)}.`, fix: tr('Make the pad larger or its hole smaller, in the window of the part.') };
    case 'drill': return { text: tr`The hole of ${a} is ${n(v.value)}: the smallest is ${n(v.least)}.`, fix: tr('Make the hole larger.') };
    case 'holes': return { text: tr`Two holes are ${n(v.value)} apart: at least ${n(v.least)} is needed.`, fix: tr('Move the via away.') };
    case 'edge': if (!v.value) return { text: tr`${a} goes over the edge of the board.`, fix: tr('Move it inwards or make the board larger.') };
      return { text: tr`${a} is ${n(v.value)} from the edge of the board: ${n(v.least)} is needed.`, fix: tr('Move it inwards or make the board larger.') };
    case 'missing': return { text: tr`${v.refs[1]} and ${v.refs[2]} belong to net ${c.pcb!.nets.find((x) => x.id === v.refs[0])?.name ?? ''} but no copper joins them yet.`, fix: tr('Draw the track (X), or let the autorouter do it.') };
    case 'overlap': return v.value ? { text: tr`${a} and ${b} are ${n(v.value)} apart: at least ${n(v.least)} is needed.`, fix: tr('Move one of them away.') } : { text: tr`${a} and ${b} are on top of each other.`, fix: tr('Move one of them, or put it on the other side (F).') };
    case 'outside': if (v.refs[0].startsWith('c:')) return { text: tr('A hole or opening lies outside the board: it will not be made.'), fix: tr('Move it onto the board, or delete it.') };
      return { text: tr`${a} has pads outside the board.`, fix: tr('Move it onto the board or drag the edge of the board out.') };
    case 'dangling': return { text: tr`${a} ends without joining anything.`, fix: tr('Lead it to a pad or take it off.') };
    case 'silk': return { text: v.value ? tr`${a} is ${n(v.value)} from pad ${b}: ${n(v.least)} is needed.` : tr`${a} lies on pad ${b}: solder does not hold there.`, fix: tr('Move the text away.') };
    case 'angle': return { text: tr`Two tracks meet at ${Math.round(v.value ?? 0)}°: less than a right angle.`, fix: tr('Lead one of them round at 45°.') };
    case 'length': return { text: tr`Net ${id(v.refs[0])} is ${n(v.value)} long: its class allows ${n(v.least)}.`, fix: tr('Lead it a shorter way.') };
    case 'vias': return { text: tr`Net ${id(v.refs[0])} has ${v.value ?? 0} vias: its class allows ${v.least ?? 0}.`, fix: tr('Lead it with fewer changes of the layer.') };
    case 'deep': return { text: tr`The hole of a via is ${+(v.value ?? 0).toFixed(1)} times as deep as it is wide: ${v.least ?? 0} is the most.`, fix: tr('Make the hole larger, or let the via join fewer layers.') };
    case 'layer': return { text: tr`${a} runs on a layer that its class (${tr(v.refs[1])}) keeps off.`, fix: tr('Move it to another layer, or allow this one in the table of layers.') };
    case 'match': return { text: tr`Net ${id(v.refs[0])} is ${n(v.value)} long: group ${v.refs[1]} asks for ${n(v.least)}.`, fix: (v.value ?? 0) < (v.least ?? 0) ? tr('Make it longer with meanders (U).') : tr('Lead it a shorter way.') };
    case 'loose': return { text: tr`${id(v.refs[0])} and ${id(v.refs[1])} run apart for ${n(v.value)}: their class allows ${n(v.least)}.`, fix: tr('Lay them side by side with the pair tool (D).') };
    case 'ohms': return { text: tr`Net ${id(v.refs[1])} has about ${Math.round(v.value ?? 0)} Ω here: its class asks for ${v.least ?? 0} Ω.`, fix: tr('Another width of the track changes it: see Board → Track impedance….') };
    case 'skew': return { text: tr`${id(v.refs[0])} and ${id(v.refs[1])} differ by ${n(v.value)} in length: their class allows ${n(v.least)}.`, fix: tr('Make the shorter one longer with meanders (U).') };
  }
}

/** What one click can do about a finding. */
export function mendOf(c: Circuit, v: Violation): Mend | undefined {
  const b = c.pcb!, ref = v.refs[0], via = b.vias.find((x) => x.id === ref), up = (x: number) => Math.ceil(x * 100 - 1e-6) / 100;
  switch (v.rule) {
    case 'width': return b.tracks.some((t) => t.id === ref) ? { kind: 'width', track: ref, w: v.least! } : undefined;
    case 'drill': case 'ring': {
      if (!via) return;
      const h = Math.max(toMm(via.h), v.rule === 'drill' ? v.least! : 0);
      return { kind: 'via', via: ref, h: up(h), d: up(Math.max(toMm(via.d), up(h) + 2 * (v.rule === 'ring' ? v.least! : b.rules.ring))) };
    }
    case 'clearance': case 'short': case 'edge': case 'holes': case 'layer': case 'angle': {
      const ids = v.refs.filter((r) => b.tracks.some((t) => t.id === r) || b.vias.some((x) => x.id === r));
      return ids.length ? { kind: 'again', ids } : undefined;
    }
    case 'dangling': return { kind: 'erase', id: `t:${ref}` };
    case 'outside': return ref.startsWith('c:') ? { kind: 'erase', id: ref } : { kind: 'inside', part: ref };
    case 'overlap': return { kind: 'aside', part: v.refs[1] };
  }
}
/** The findings as messages; missing connections come as one. */
export function drcMessages(c: Circuit): Msg[] {
  const list = drc(c), missing = list.filter((v) => v.rule === 'missing');
  const out = list.filter((v) => v.rule !== 'missing').map((v): Msg => {
    const t = violationText(c, v), part = c.parts.find((p) => p.id === v.refs[0].split('.')[0])?.id, track = v.refs.find((r) => /^[tv]\d+$/.test(r) && [...c.pcb!.tracks, ...c.pcb!.vias].some((x) => x.id === r));
    return { level: v.severity === 'error' ? 'error' : 'warn', ...t, rule: v.rule, at: v.at, ...(mendOf(c, v) && { mend: mendOf(c, v) }), ...(track ? { track } : part && { part }) };
  });
  if (missing.length === 1) out.push({ level: 'info', ...violationText(c, missing[0]), rule: 'missing', at: missing[0].at, mend: { kind: 'route' } });
  else if (missing.length) out.push({ level: 'info', text: tr`${missing.length} connections are not laid yet.`, fix: tr('Draw the tracks (X), or let the autorouter do it.'), rule: 'missing', at: missing[0].at, mend: { kind: 'route' } });
  return out;
}
