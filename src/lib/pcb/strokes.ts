// Texts on the board (names, versions, warnings), written in single strokes as a plotter does, so that the page, the 3D view
// and the Gerber files all show the same lines. The letters are the "Simplex Roman" of the Hershey fonts, made by
// Dr. A. V. Hershey at the U.S. National Bureau of Standards; accents are put together here.
import type { Pt } from '../circuit';
import { mm, snap, type BoardText } from './types';

/** Characters 33 to 126: the advance, then the strokes, each a run of x, y (one letter a number, from −3). */
const FONT = 'FIEIS.IXHYIZJYIX IHEHL.PEPL LOAHg.UANg.HNVN.GTUT KLALd.PAPd.UHSFPELEIFGHGJHLIMKNQPSQTRUTUWSYPZLZIYGW MYEGZ.LENGNIMKKLILGJGHHFJELENFQGTGWFYE.USSTRVRXTZVZXYYWYUWSUS NaNaMZLYLXMWOUTSWQYOZKZIYHXGVGTHRIQPMQLRJRHQFOEMFLHLJMMOPTWVYXZZZaYaX FIGHFIEJFJHIJHK HOAMCKFIJHOHSIXKbMeOg HGAICKFMJNONSMXKbIeGg ILKLW.GNQT.QNGT NQHQZ.HQZQ EIVHWGVHUIVIXGZ NHQZQ EHUGVHWIVHU LXAFg KMEJFHIGNGQHVJYMZOZRYTVUQUNTIRFOEME KJILHOEOZ KHJHIIGJFLEPERFSGTITKSMQPGZUZ KIETENMQMSNTOURUTTWRYOZLZIYHXGV KQEGSVS.QEQZ KSEIEHNIMLLOLRMTOURUTTWRYOZLZIYHXGV KTHSFPENEKFIIHNHSIWKYNZOZRYTWUTUSTPRNOMNMKNIPHS KUEKZ.GEUE KLEIFHHHJILKMONROTQUSUVTXSYPZLZIYHXGVGSHQJOMNQMSLTJTHSFPELE KTLSOQQNRMRJQHOGLGKHHJFMENEQFSHTLTQSVQYNZLZIYHW EHNGOHPIOHN.HUGVHWIVHU EHNGOHPIOHN.IVHWGVHUIVIXGZ MXHHQXZ NHNZN.HTZT MHHXQHZ JGJGIHGIFKEOEQFRGSISKRMQNMPMS.MXLYMZNYMX OVMUKSJPJNKMLLOLRMTOURUTTUR.PJNLMOMRNTOU.VJURUTWUYUaSbPbNaKZIXGVFSEPEMFKGIIHKGNGQHTIVKXMYPZSZVYXXYW.WJVRVTWU JMEEZ.MEUZ.HSRS KHEHZ.HEQETFUGVIVKUMTNQO.HOQOTPUQVSVVUXTYQZHZ LVJUHSFQEMEKFIHHJGMGRHUIWKYMZQZSYUWVU KHEHZ.HEOERFTHUJVMVRUUTWRYOZHZ JHEHZ.HEUE.HOPO.HZUZ IHEHZ.HEUE.HOPO LVJUHSFQEMEKFIHHJGMGRHUIWKYMZQZSYUWVUVR.QRVR LHEHZ.VEVZ.HOVO EHEHZ IPEPUOXNYLZJZHYGXFUFS KHEHZ.VEHS.MNVZ HHEHZ.HZTZ MHEHZ.HEPZ.XEPZ.XEXZ LHEHZ.HEVZ.VEVZ LMEKFIHHJGMGRHUIWKYMZQZSYUWVUWRWMVJUHSFQEME KHEHZ.HEQETFUGVIVLUNTOQPHP LMEKFIHHJGMGRHUIWKYMZQZSYUWVUWRWMVJUHSFQEME.PVVb KHEHZ.HEQETFUGVIVKUMTNQOHO.OOVZ KUHSFPELEIFGHGJHLIMKNQPSQTRUTUWSYPZLZIYGW ILELZ.EESE LHEHTIWKYNZPZSYUWVTVE JEEMZ.UEMZ MFEKZ.PEKZ.PEUZ.ZEUZ KGEUZ.UEGZ JEEMOMZ.UEMO KUEGZ.GEUE.GZUZ HHAHg.IAIg.HAOA.HgOg HDERc HMAMg.NANg.GANA.GgNg ILCDQ.LCTQ JDgVg EIJGLGNHOINHMGN KSLSZ.SOQMOLLLJMHOGRGTHWJYLZOZQYSW JHEHZ.HOJMLLOLQMSOTRTTSWQYOZLZJYHW JSOQMOLLLJMHOGRGTHWJYLZOZQYSW KSESZ.SOQMOLLLJMHOGRGTHWJYLZOZQYSW JGRSRSPRNQMOLLLJMHOGRGTHWJYLZOZQYSW HNELEJFIIIZ.FLML KSLSbReQfOgLgJf.SOQMOLLLJMHOGRGTHWJYLZOZQYSW KHEHZ.HPKMMLPLRMSPSZ EGEHFIEHDGE.HLHZ FIEJFKEJDIE.JLJcIfGgEg IHEHZ.RLHV.LRSZ EHEHZ PHLHZ.HPKMMLPLRMSPSZ.SPVMXLaLcMdPdZ KHLHZ.HPKMMLPLRMSPSZ KLLJMHOGRGTHWJYLZOZQYSWTTTRSOQMOLLL JHLHg.HOJMLLOLQMSOTRTTSWQYOZLZJYHW KSLSg.SOQMOLLLJMHOGRGTHWJYLZOZQYSW GHLHZ.HRIOKMMLPL JROQMNLKLHMGOHQJROSQTRVRWQYNZKZHYGW HIEIVJYLZNZ.FLML KHLHVIYKZNZPYSV.SLSZ IFLLZ.RLLZ LGLKZ.OLKZ.OLSZ.WLSZ JGLRZ.RLGZ IFLLZ.RLLZJdHfFgEg JRLGZ.GLRL.GZRZ HMAKBJCIEIGJIKJLLLNJP.KBJDJFKHLIMKMMLOHQLSMUMWLYKZJbJdKf.JRLTLVKXJYIaIcJeKfMg EHAHg HIAKBLCMEMGLIKJJLJNLP.KBLDLFKHJIIKIMJONQJSIUIWJYKZLbLdKf.LRJTJVKXLYMaMcLeKfIg MGTGRHOJNLNNORRTSVSXRYP.GRHPJOLONPRSTTVTXSYPYN IDEDZEZEEFEFZGZGEHEHZIZIEJEJZKZKELELZMZMENENZOZOEPEPZQZQERERZSZSETETZ'.split(' ');
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
type Glyph = { w: number; strokes: [number, number][][] };
const pairs = (s: string) => Array.from({ length: s.length / 2 }, (_, k): [number, number] => [A.indexOf(s[2 * k]) - 3, A.indexOf(s[2 * k + 1]) - 3]);
const CAP = 21, BASE = 22;
const known = new Map<string, Glyph>();

const ring = (x: number, y: number, r: number): [number, number][] => Array.from({ length: 13 }, (_, k) => [x + r * Math.cos((k * Math.PI) / 6), y + r * Math.sin((k * Math.PI) / 6)]);
/** Accents by their Unicode number, drawn round 0 (middle) and the top of the letter (y = 0), or its base below. */
const MARKS: Record<number, (top: number) => [number, number][][]> = {
  0x300: (y) => [[[-3, y - 6], [1, y - 3]]], 0x301: (y) => [[[3, y - 6], [-1, y - 3]]],
  0x302: (y) => [[[-4, y - 3], [0, y - 6], [4, y - 3]]], 0x30c: (y) => [[[-4, y - 6], [0, y - 3], [4, y - 6]]],
  0x303: (y) => [[[-5, y - 3], [-3, y - 5], [0, y - 4], [3, y - 3], [5, y - 5]]],
  0x308: (y) => [[[-3, y - 4], [-3, y - 4.5]], [[3, y - 4], [3, y - 4.5]]], 0x307: (y) => [[[0, y - 4], [0, y - 4.5]]],
  0x30a: (y) => [ring(0, y - 4, 2)], 0x30b: (y) => [[[0, y - 6], [-3, y - 3]], [[5, y - 6], [2, y - 3]]],
  0x327: () => [[[0, 22], [1, 24], [0, 27], [-3, 27]]], 0x328: () => [[[4, 22], [2, 25], [3, 27], [6, 27]]],
};
const SPECIAL: Record<string, () => Glyph> = {
  ł: () => ({ w: glyph('l').w + 2, strokes: [...move(glyph('l'), 1), [[1, 14], [9, 9]]] }),
  Ł: () => ({ w: glyph('L').w, strokes: [...glyph('L').strokes, [[0, 15], [10, 8]]] }),
  ø: () => ({ w: glyph('o').w, strokes: [...glyph('o').strokes, [[3, 23], [16, 7]]] }),
  Ø: () => ({ w: glyph('O').w, strokes: [...glyph('O').strokes, [[3, 23], [19, 0]]] }),
  ß: () => ({ w: 19, strokes: [[[4, 22], [4, 6], [5, 3], [8, 1], [11, 1], [14, 3], [14, 7], [12, 9], [9, 10], [13, 11], [15, 14], [15, 18], [13, 21], [10, 22], [8, 21]]] }),
  µ: () => ({ w: 19, strokes: [...glyph('u').strokes, [[4, 18], [4, 29]]] }),
  Ω: () => ({ w: 22, strokes: [[[3, 22], [8, 22], [8, 19], [4, 14], [3, 10], [4, 5], [8, 1], [14, 1], [18, 5], [19, 10], [18, 14], [14, 19], [14, 22], [19, 22]]] }),
  '°': () => ({ w: 11, strokes: [ring(5.5, 4, 3)] }),
  '±': () => ({ w: 26, strokes: [[[13, 4], [13, 18]], [[5, 11], [21, 11]], [[5, 22], [21, 22]]] }),
  '×': () => ({ w: 22, strokes: [[[5, 8], [17, 20]], [[17, 8], [5, 20]]] }),
};
const move = (g: Glyph, dx: number) => g.strokes.map((s) => s.map(([x, y]): [number, number] => [x + dx, y]));

function glyph(ch: string): Glyph {
  let g = known.get(ch);
  if (!g) known.set(ch, (g = make(ch)));
  return g;
}
function make(ch: string): Glyph {
  if (ch === ' ') return { w: 16, strokes: [] };
  const own = Object.hasOwn(SPECIAL, ch) && SPECIAL[ch]();
  if (own) return own;
  const code = ch.charCodeAt(0) - 33;
  if (code >= 0 && code < FONT.length - 1) {
    const s = FONT[code];
    return { w: 2 * A.indexOf(s[0]), strokes: s.length > 1 ? s.slice(1).split('.').map(pairs) : [] };
  }
  const [base, ...marks] = ch.normalize('NFD');
  if (!marks.length || base === ch) return ch === '?' ? { w: 18, strokes: [] } : glyph('?');
  // An i loses its dot under an accent.
  let { w, strokes } = glyph(base);
  if (base === 'i' && !marks.includes('\u0328')) strokes = strokes.filter((s) => Math.max(...s.map(([, y]) => y)) > 6);
  const top = Math.min(...strokes.flat().map(([, y]) => y));
  return { w, strokes: [...strokes, ...marks.flatMap((m) => (MARKS[m.charCodeAt(0)]?.(top) ?? []).map((s) => s.map(([x, y]): [number, number] => [x + w / 2, y])))] };
}

/** The strokes of a text of cap height `size` round 0, 0 (the middle of its lines and of its letters' height). */
export function strokesOf(text: string, size: number): Pt[][] {
  const k = size / CAP, lines = text.split('\n'), step = 34;
  return lines.flatMap((line, n) => {
    const gs = [...line].map(glyph), w = gs.reduce((s, g) => s + g.w, 0);
    let x = -w / 2;
    const y = (n - (lines.length - 1) / 2) * step - (BASE + 1) / 2;
    return gs.flatMap((g) => { const out = g.strokes.map((s) => s.map(([a, b]) => ({ x: (x + a) * k, y: (y + b) * k }))); x += g.w; return out; });
  });
}
/** The strokes of a board's text where it stands; on the bottom it reads right when the board is turned over. */
export function textLines(t: Pick<BoardText, 'x' | 'y' | 'text' | 'size' | 'rot' | 'layer'>): Pt[][] {
  const a = (t.rot * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)], m = t.layer === 'B' || t.layer === 'BS' ? -1 : 1;
  return strokesOf(t.text, mm(t.size)).map((l) => l.map((p) => ({ x: snap(t.x + m * (p.x * c - p.y * s)), y: snap(t.y + p.x * s + p.y * c) })));
}
export const strokePath = (lines: Pt[][]) => lines.map((l) => `M${l.map((p) => `${p.x} ${p.y}`).join('L')}${l.length === 1 ? 'h0' : ''}`).join('');
