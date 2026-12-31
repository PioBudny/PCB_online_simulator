// Reads files for production back: Gerber (RS-274X and X2, by the Ucamco Gerber Layer Format specification) and Excellon
// drill files, as shapes to draw. It knows nothing of the board they were made from, so what the viewer shows is what a
// board maker gets; it also opens files of other programs. Millimetres, y up.
import ClipperLib from 'clipper-lib';
import type { Pt } from '../circuit';

/** One thing drawn: filled rings (even–odd) or a line with round ends; `dark: false` takes away what is there. */
export type Mark = { dark: boolean; fill?: Pt[][]; line?: Pt[]; w?: number; /** A flashed pad, a region. */ kind: 'flash' | 'region' | 'line' | 'hole' };
export type Kind = 'copper' | 'mask' | 'paste' | 'print' | 'outline' | 'drill' | 'other';
export type Sheet = {
  name: string; kind: Kind; side?: 'top' | 'bottom' | 'inner'; /** Copper layers from the top; drills: the layers they join. */ at?: number; span?: [number, number]; plated?: boolean;
  marks: Mark[]; box: { x0: number; y0: number; x1: number; y1: number } | null; /** Widths of lines (mm), sizes of holes. */ widths: number[]; tools: { d: number; n: number }[]; notes: string[];
};

const TAU = 2 * Math.PI;
const circle = (x: number, y: number, r: number, n = 40): Pt[] => Array.from({ length: n }, (_, i) => ({ x: x + r * Math.cos((i * TAU) / n), y: y + r * Math.sin((i * TAU) / n) }));
const turned = (p: Pt, deg: number): Pt => { const a = (deg * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)]; return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }; };
const rect = (w: number, h: number, x = 0, y = 0): Pt[] => [{ x: x - w / 2, y: y - h / 2 }, { x: x + w / 2, y: y - h / 2 }, { x: x + w / 2, y: y + h / 2 }, { x: x - w / 2, y: y + h / 2 }];
/** An arc in short straight pieces, without its first point. */
function arc(a: Pt, b: Pt, c: Pt, cw: boolean, multi: boolean): Pt[] {
  const r = Math.hypot(a.x - c.x, a.y - c.y), from = Math.atan2(a.y - c.y, a.x - c.x);
  let sweep = Math.atan2(b.y - c.y, b.x - c.x) - from;
  if (cw) { while (sweep >= -1e-9) sweep -= TAU; } else while (sweep <= 1e-9) sweep += TAU;
  if (!multi && Math.abs(sweep) > TAU - 1e-6) sweep = 0;
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / 0.15));
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? b : { x: c.x + r * Math.cos(from + (sweep * (i + 1)) / n), y: c.y + r * Math.sin(from + (sweep * (i + 1)) / n) }));
}

/** An arithmetic expression of a macro: numbers, $n, + - x X / and brackets. */
function sum(s: string, v: number[]): number {
  const t = s.match(/\$\d+|\d*\.?\d+|[-+xX/()]/g) ?? [];
  let k = 0;
  const atom = (): number => {
    const x = t[k++];
    if (x === '(') { const r = plus(); k++; return r; }
    if (x === '-') return -atom();
    if (x === '+') return atom();
    return x === undefined ? 0 : x[0] === '$' ? (v[+x.slice(1)] ?? 0) : +x;
  };
  const times = (): number => { let r = atom(); while (/^[xX/]$/.test(t[k] ?? '')) r = t[k++] === '/' ? r / atom() : r * atom(); return r; };
  const plus = (): number => { let r = times(); while (/^[-+]$/.test(t[k] ?? '')) r = t[k++] === '-' ? r - times() : r + times(); return r; };
  return plus();
}

type Path = { X: number; Y: number }[];
const SCALE = 1e6;
const join = (a: Path[], b: Path[], how: number): Path[] => {
  const c = new ClipperLib.Clipper(), out: Path[] = [], N = ClipperLib.PolyFillType.pftNonZero;
  c.AddPaths(a, ClipperLib.PolyType.ptSubject, true); c.AddPaths(b, ClipperLib.PolyType.ptClip, true);
  c.Execute(how, out, N, N);
  return out;
};
/** A macro as rings: its pieces put together, or taken away, one after another. */
function macro(body: string[], args: number[], unit: number): Pt[][] {
  const v = [0, ...args];
  let all: Path[] = [];
  const put = (on: boolean, ring: Pt[]) => {
    const p = ring.map((q) => ({ X: Math.round(q.x * unit * SCALE), Y: Math.round(q.y * unit * SCALE) }));
    if (p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.X * b.Y - b.X * a.Y; }, 0) < 0) p.reverse();
    all = join(all, [p], on ? ClipperLib.ClipType.ctUnion : ClipperLib.ClipType.ctDifference);
  };
  for (const line of body) {
    const def = /^\$(\d+)=(.*)$/.exec(line);
    if (def) { v[+def[1]] = sum(def[2], v); continue; }
    if (/^0\b/.test(line) || line.startsWith('0 ')) continue;
    const [code, ...m] = line.split(',').map((x) => sum(x, v)), spin = (ring: Pt[], deg = 0) => ring.map((p) => turned(p, deg));
    if (code === 1) put(m[0] !== 0, spin(circle(m[2], m[3], m[1] / 2), m[4]));
    else if (code === 20 || code === 2) {
      const l = Math.hypot(m[4] - m[2], m[5] - m[3]) || 1, n = { x: (-(m[5] - m[3]) / l) * (m[1] / 2), y: ((m[4] - m[2]) / l) * (m[1] / 2) };
      put(m[0] !== 0, spin([{ x: m[2] + n.x, y: m[3] + n.y }, { x: m[2] - n.x, y: m[3] - n.y }, { x: m[4] - n.x, y: m[5] - n.y }, { x: m[4] + n.x, y: m[5] + n.y }], m[6]));
    } else if (code === 21) put(m[0] !== 0, spin(rect(m[1], m[2], m[3], m[4]), m[5]));
    else if (code === 22) put(m[0] !== 0, spin(rect(m[1], m[2], m[3] + m[1] / 2, m[4] + m[2] / 2), m[5]));
    else if (code === 4) put(m[0] !== 0, spin(Array.from({ length: m[1] }, (_, i) => ({ x: m[2 + 2 * i], y: m[3 + 2 * i] })), m[4 + 2 * m[1]]));
    else if (code === 5) put(m[0] !== 0, spin(circle(0, 0, m[4] / 2, m[1]).map((p) => ({ x: p.x + m[2], y: p.y + m[3] })), m[5]));
    else if (code === 7) {
      const [x, y, outer, inner, gap, deg] = m;
      put(true, circle(x, y, outer / 2)); put(false, circle(x, y, inner / 2));
      for (const [w, h] of [[outer * 1.1, gap], [gap, outer * 1.1]]) put(false, spin(rect(w, h, x, y), deg));
    }
  }
  return all.map((r) => r.map((p) => ({ x: p.X / SCALE, y: p.Y / SCALE })));
}

/** What a file is: by its X2 attribute, else by its name (KiCad, Protel and Eagle endings). */
function whatIs(name: string, fn: string): Pick<Sheet, 'kind' | 'side' | 'at' | 'span' | 'plated'> {
  const [k, ...a] = fn.split(',').map((x) => x.trim());
  const side = (s = '') => (/top/i.test(s) ? 'top' as const : /bot/i.test(s) ? 'bottom' as const : /inr/i.test(s) ? 'inner' as const : undefined);
  if (k === 'Copper') return { kind: 'copper', side: side(a[1]), at: +a[0].slice(1) || 1 };
  if (k === 'Soldermask') return { kind: 'mask', side: side(a[0]) };
  if (k === 'Paste') return { kind: 'paste', side: side(a[0]) };
  if (k === 'Legend') return { kind: 'print', side: side(a[0]) };
  if (k === 'Profile') return { kind: 'outline' };
  if (k === 'Plated' || k === 'NonPlated') return { kind: 'drill', plated: k === 'Plated', span: [+a[0] || 1, +a[1] || 2] };
  const n = name.toLowerCase(), end = n.slice(n.lastIndexOf('.') + 1), has = (r: RegExp) => r.test(n);
  const inner = /in(\d+)[_.-]?cu/.exec(n) ?? /^(?:g|gl|gp)(\d+)$/.exec(end);
  const s = has(/f[_.-](cu|mask|paste|silk)|top/) || /^(gtl|gts|gtp|gto|cmp|stc|plc|crc)$/.test(end) ? 'top' as const : has(/b[_.-](cu|mask|paste|silk)|bottom|bot[_.-]/) || /^(gbl|gbs|gbp|gbo|sol|sts|pls|crs)$/.test(end) ? 'bottom' as const : undefined;
  if (has(/mask/) || /^(gts|gbs|stc|sts)$/.test(end)) return { kind: 'mask', side: s };
  if (has(/paste/) || /^(gtp|gbp|crc|crs)$/.test(end)) return { kind: 'paste', side: s };
  if (has(/silk|legend/) || /^(gto|gbo|plc|pls)$/.test(end)) return { kind: 'print', side: s };
  if (has(/edge|outline|profile/) || /^(gko|gm1|gml|gm|dim)$/.test(end)) return { kind: 'outline' };
  if (inner) return { kind: 'copper', side: 'inner', at: +inner[1] + 1 };
  if (has(/_cu\b|copper/) || /^(gtl|gbl|cmp|sol)$/.test(end)) return { kind: 'copper', side: s, at: s === 'bottom' ? 99 : 1 };
  return { kind: 'other' };
}

function finish(name: string, fn: string, marks: Mark[], widths: number[], tools: Sheet['tools'], notes: string[]): Sheet {
  let box: Sheet['box'] = null;
  const see = (p: Pt, r: number) => { box ??= { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; box.x0 = Math.min(box.x0, p.x - r); box.y0 = Math.min(box.y0, p.y - r); box.x1 = Math.max(box.x1, p.x + r); box.y1 = Math.max(box.y1, p.y + r); };
  // The outline is the middle of its line.
  const is = whatIs(name, fn);
  for (const m of marks) { for (const r of m.fill ?? []) for (const p of r) see(p, 0); for (const p of m.line ?? []) see(p, is.kind === 'outline' ? 0 : m.w! / 2); }
  return { name, ...is, marks, box, widths: [...new Set(widths.map((w) => +w.toFixed(4)))].sort((a, b) => a - b), tools, notes: [...new Set(notes)] };
}

type Tool = { rings: Pt[][]; w: number };
export function readGerber(text: string, name: string): Sheet {
  const marks: Mark[] = [], notes: string[] = [], widths: number[] = [], tools = new Map<number, Tool>(), macros = new Map<string, string[]>();
  let unit = 1, dec = [6, 6], digits = [4, 4], trail = false, fn = '', dark = true, mode = 1, multi = true, region: Pt[][] | null = null, now: Tool | undefined, at: Pt = { x: 0, y: 0 }, run: Pt[] | null = null;
  let mirror = '', angle = 0, scale = 1, rep: { from: number; nx: number; ny: number; dx: number; dy: number } | null = null, block = 0, last = 2;
  const flush = () => { if (run && run.length && now) marks.push({ dark, line: run, w: now.w * scale, kind: 'line' }), widths.push(now.w * scale); run = null; };
  const repeat = () => {
    if (!rep) return;
    const own = marks.splice(rep.from), move = (p: Pt, x: number, y: number) => ({ x: p.x + x, y: p.y + y });
    for (let i = 0; i < rep.nx; i++) for (let j = 0; j < rep.ny; j++) for (const m of own) { const [x, y] = [i * rep.dx, j * rep.dy]; marks.push({ ...m, ...(m.fill && { fill: m.fill.map((r) => r.map((p) => move(p, x, y))) }), ...(m.line && { line: m.line.map((p) => move(p, x, y)) }) }); }
    rep = null;
  };
  const num = (s: string, axis: 0 | 1) => {
    if (s.includes('.')) return +s * unit;
    const neg = s.startsWith('-'), d = s.replace(/^[-+]/, '');
    return ((neg ? -1 : 1) * +(trail ? d.padEnd(digits[axis] + dec[axis], '0') : d) * unit) / 10 ** dec[axis];
  };
  const word = (w: string) => {
    if (/^G0?4/.test(w)) { const f = /^G0?4 ?#@! ?TF\.FileFunction,(.*)$/.exec(w); if (f) fn = f[1]; return; }
    let rest = w;
    for (let g = /^G(\d+)/.exec(rest); g; g = /^G(\d+)/.exec(rest)) {
      const n = +g[1];
      rest = rest.slice(g[0].length);
      if (n >= 1 && n <= 3) { if (n !== mode) mode = n; }
      else if (n === 36) flush(), (region = []);
      else if (n === 37) { if (region?.length) marks.push({ dark, fill: region.filter((r) => r.length > 2), kind: 'region' }); region = null; }
      else if (n === 74) multi = false; else if (n === 75) multi = true;
      else if (n === 70) unit = 25.4; else if (n === 71) unit = 1;
    }
    if (!rest) return;
    const pick = /^D(\d+)$/.exec(rest);
    if (pick && +pick[1] >= 10) { flush(); now = tools.get(+pick[1]); if (!now) notes.push('A tool that is not defined is used.'); return; }
    const c = /^(?:X([-+\d.]+))?(?:Y([-+\d.]+))?(?:I([-+\d.]+))?(?:J([-+\d.]+))?(?:D0?(\d))?$/.exec(rest);
    if (!c) { if (!/^M0?[0-2]/.test(rest)) notes.push('A command that is not known is left out.'); return; }
    const to = { x: c[1] === undefined ? at.x : num(c[1], 0), y: c[2] === undefined ? at.y : num(c[2], 1) }, op = c[5] ? +c[5] : last;
    last = op;
    if (op === 2) { flush(); if (region) region.push([to]); }
    else if (op === 1) {
      let mid = { x: at.x + (c[3] ? num(c[3], 0) : 0), y: at.y + (c[4] ? num(c[4], 1) : 0) };
      if (mode > 1 && !multi) {
        // Single quadrant: the offsets have no sign; the middle is where both ends are equally far and the turn is short.
        const [i, j] = [c[3] ? num(c[3], 0) : 0, c[4] ? num(c[4], 1) : 0];
        const list = [[i, j], [-i, j], [i, -j], [-i, -j]].map(([x, y]) => ({ x: at.x + x, y: at.y + y }));
        const err = (m: Pt) => { const s = Math.atan2(to.y - m.y, to.x - m.x) - Math.atan2(at.y - m.y, at.x - m.x), t = ((mode === 2 ? -s : s) + 2 * TAU) % TAU; return Math.abs(Math.hypot(to.x - m.x, to.y - m.y) - Math.hypot(at.x - m.x, at.y - m.y)) + (t > Math.PI / 2 + 0.01 ? 1e3 : 0); };
        mid = list.reduce((p, q) => (err(q) < err(p) ? q : p));
      }
      const more = mode === 1 ? [to] : arc(at, to, mid, mode === 2, multi);
      if (region) { if (!region.length) region.push([at]); region[region.length - 1].push(...more); }
      else (run ??= [at]).push(...more);
    } else if (op === 3 && now) {
      flush();
      const place = (p: Pt): Pt => { const m = { x: mirror.includes('X') ? -p.x : p.x, y: mirror.includes('Y') ? -p.y : p.y }, q = turned({ x: m.x * scale, y: m.y * scale }, angle); return { x: q.x + to.x, y: q.y + to.y }; };
      marks.push({ dark, fill: now.rings.map((r) => r.map(place)), kind: 'flash' });
    }
    at = to;
  };
  const extended = (w: string, more: string[]) => {
    const f = /^FS([LT])A?X(\d)(\d)Y(\d)(\d)/.exec(w);
    if (f) { trail = f[1] === 'T'; digits = [+f[2], +f[4]]; dec = [+f[3], +f[5]]; }
    else if (w.startsWith('MO')) unit = w.startsWith('MOIN') ? 25.4 : 1;
    else if (w.startsWith('TF.FileFunction,')) fn = w.slice(16);
    else if (w.startsWith('AM')) macros.set(w.slice(2), more);
    else if (w.startsWith('AD')) {
      const d = /^ADD(\d+)([^,]+),?(.*)$/.exec(w);
      if (!d) return;
      const a = d[3] ? d[3].split('X').map(Number) : [], k = a.map((x) => x * unit), hole = (r?: number) => (r ? [circle(0, 0, r / 2)] : []);
      let t: Tool;
      if (d[2] === 'C') t = { rings: [circle(0, 0, k[0] / 2), ...hole(k[1])], w: k[0] };
      else if (d[2] === 'R') t = { rings: [rect(k[0], k[1]), ...hole(k[2])], w: Math.min(k[0], k[1]) };
      else if (d[2] === 'O') {
        const r = Math.min(k[0], k[1]) / 2, [x, y] = [k[0] / 2 - r, k[1] / 2 - r];
        t = { rings: [circle(0, 0, r, 40).map((p) => ({ x: p.x + (Math.abs(p.x) < 1e-9 ? 0 : Math.sign(p.x) * x), y: p.y + (Math.abs(p.y) < 1e-9 ? 0 : Math.sign(p.y) * y) })), ...hole(k[2])], w: 2 * r };
      } else if (d[2] === 'P') t = { rings: [circle(0, 0, k[0] / 2, a[1]).map((p) => turned(p, a[2] ?? 0)), ...hole(k[3])], w: k[0] };
      else if (macros.has(d[2])) t = { rings: macro(macros.get(d[2])!, a, unit), w: 0 };
      else { notes.push('A tool that is not defined is used.'); return; }
      tools.set(+d[1], t);
    } else if (w.startsWith('LP')) flush(), (dark = w[2] !== 'C');
    else if (w.startsWith('LM')) mirror = w.slice(2) === 'N' ? '' : w.slice(2);
    else if (w.startsWith('LR')) angle = +w.slice(2) || 0;
    else if (w.startsWith('LS')) scale = +w.slice(2) || 1;
    else if (w.startsWith('SR')) {
      flush(); repeat();
      const s = /^SRX(\d+)Y(\d+)I([\d.]+)J([\d.]+)/.exec(w);
      if (s && +s[1] * +s[2] <= 400) rep = { from: marks.length, nx: +s[1], ny: +s[2], dx: +s[3] * unit, dy: +s[4] * unit };
    } else if (w.startsWith('AB')) { block++; notes.push('Blocks (AB) are not drawn.'); }
  };
  // Commands end with *, extended ones stand between % signs.
  let i = 0;
  const flat = text.replace(/[\r\n]+/g, '');
  while (i < flat.length) {
    if (flat[i] === '%') {
      const e = flat.indexOf('%', i + 1), body = flat.slice(i + 1, e < 0 ? undefined : e).split('*').filter(Boolean);
      if (body[0]?.startsWith('AM')) extended(body[0], body.slice(1)); else for (const w of body) extended(w, []);
      i = e < 0 ? flat.length : e + 1;
    } else {
      let e = flat.indexOf('*', i);
      if (e < 0) e = flat.length;
      const w = flat.slice(i, e).trim();
      if (w && !(block % 2)) word(w);
      if (/^M0?2/.test(w)) break;
      i = e + 1;
    }
  }
  flush(); repeat();
  return finish(name, fn, marks, widths, [], notes);
}

export function readDrill(text: string, name: string): Sheet {
  const marks: Mark[] = [], notes: string[] = [], size = new Map<number, number>(), count = new Map<number, number>();
  let unit = 1, lead = false, dec = 3, all = 6, fn = '', head = true, d = 0, at: Pt = { x: 0, y: 0 }, down = false, path: Pt[] = [], rel = false;
  // Without a decimal point: `LZ` keeps the leading zeros, so the missing ones are at the end.
  const num = (s: string) => { if (s.includes('.')) return +s * unit; const neg = s[0] === '-', t = s.replace(/^[-+]/, ''); return ((neg ? -1 : 1) * +(lead ? t.padEnd(all, '0') : t) * unit) / 10 ** dec; };
  const hole = (p: Pt) => { count.set(d, (count.get(d) ?? 0) + 1); marks.push({ dark: true, line: [p, p], w: d, kind: 'hole' }); };
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    const f = /^; ?#@! ?TF\.FileFunction,(.*)$/.exec(l), form = /FILE_FORMAT=(\d):(\d)/.exec(l);
    if (f) fn = f[1];
    if (form) (dec = +form[2]), (all = +form[1] + +form[2]);
    if (!l || l[0] === ';') continue;
    if (l === '%' || l === 'M95') { head = false; continue; }
    if (/^(METRIC|INCH|M71|M72)/.test(l)) {
      const metric = /^(METRIC|M71)/.test(l), z = /(0+)\.(0+)/.exec(l);
      unit = metric ? 1 : 25.4;
      if (!form && /^[MI][EN]/.test(l)) (dec = z ? z[2].length : metric ? 3 : 4), (all = z ? z[1].length + z[2].length : 6);
      if (l.includes('LZ')) lead = true;
      continue;
    }
    const t = /^T(\d+)(?:.*?C([\d.]+))?/.exec(l);
    if (t) { if (t[2]) size.set(+t[1], +t[2] * unit); if (!head || !t[2]) d = size.get(+t[1]) ?? d; continue; }
    if (/^M(30|00)/.test(l)) break;
    if (/^M15/.test(l)) { down = true; path = [at]; continue; }
    if (/^M1[67]/.test(l)) { if (path.length > 1) count.set(d, (count.get(d) ?? 0) + 1), marks.push({ dark: true, line: path, w: d, kind: 'hole' }); down = false; path = []; continue; }
    if (/^G90/.test(l)) { rel = false; continue; }
    if (/^G91/.test(l)) { rel = true; continue; }
    const [first, second] = l.split('G85'), xy = (s: string): Pt | null => { const x = /X([-+\d.]+)/.exec(s), y = /Y([-+\d.]+)/.exec(s); if (!x && !y) return null; const p = { x: x ? num(x[1]) : rel ? 0 : at.x, y: y ? num(y[1]) : rel ? 0 : at.y }; return rel ? { x: at.x + p.x, y: at.y + p.y } : p; };
    const p = xy(first);
    if (!p) continue;
    if (second !== undefined) { at = p; const q = xy(second) ?? p; count.set(d, (count.get(d) ?? 0) + 1); marks.push({ dark: true, line: [p, q], w: d, kind: 'hole' }); at = q; continue; }
    const g = /^G0?([0123])(?!\d)/.exec(l), arcs = /A([\d.]+)|I([-\d.]+)J([-\d.]+)/.test(l);
    if (down) { path.push(p); if (g && +g[1] > 1 && arcs) notes.push('Bent slots are drawn straight.'); }
    else if (!g || g[1] !== '0') hole(p);
    at = p;
  }
  const s = finish(name, fn, marks, [], [...count].map(([d, n]) => ({ d, n })).sort((a, b) => a.d - b.d), notes);
  return s.kind === 'drill' ? s : { ...s, kind: 'drill', plated: !/npth/i.test(name), span: undefined, side: undefined };
}

/** A file read as what it is; null when it is neither. */
export function readFab(name: string, text: string): Sheet | null {
  const start = text.slice(0, 4000);
  if (/%FS[LT]/.test(start) || /%MO(MM|IN)/.test(start)) return readGerber(text, name);
  if (/^\s*(;[^\n]*\n|\s)*M48/.test(start) || (/\.(drl|txt|xln|exc)$/i.test(name) && /^T\d+/m.test(start) && /^X/m.test(text))) return readDrill(text, name);
  return null;
}

/** From the top of the board to the bottom, drills last. */
export const inOrder = (l: Sheet[]) => {
  const rank = (s: Sheet) => {
    if (s.kind === 'copper') return 10 + (s.at ?? 50);
    if (s.kind === 'drill') return 200; if (s.kind === 'outline') return 190; if (s.kind === 'other') return 210;
    const k = { print: 0, paste: 1, mask: 2 }[s.kind];
    return s.side === 'bottom' ? 150 - k : k;
  };
  return [...l].sort((a, b) => rank(a) - rank(b));
};
