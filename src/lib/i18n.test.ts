import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import ts from 'typescript';
import { BACKDROPS } from './backdrops';
import { bom, SECTION_NAMES } from './bom';
import { FILE_FORMATS } from './file-formats';
import { browserLang, LANGS, setLang, tr } from './i18n';
import * as de from './lang/de';
import * as es from './lang/es';
import * as fr from './lang/fr';
import * as it from './lang/it';
import * as pl from './lang/pl';
import { OVERLAYS } from './overlays';
import { COMMANDS } from './debug/types';
import { FORMATS } from './firmware';
import { PARTS, VARIANTS } from './parts';
import { FAMILIES } from './parts/families';
import { HDL_EXAMPLES } from './hdl/examples';
import { LESSONS } from './lessons';
import { ARDUINO_EXAMPLES, NUCLEO_EXAMPLES, PICO_EXAMPLES } from './parts/mcu';
import { FIDELITY } from './parts/models';
import { GROUPS } from './parts/types';
import { EXAMPLES } from './examples-list';
import { ALIGN, ROUTE_MODES, SHAPES, TOOLS } from './pcb/tool.svelte';
import { BUILDS, FINISHES, KIND_NAMES, MASKS, MATERIALS } from './pcb/stack';
import { TEAR_FIELDS } from './pcb/teardrop';
import { readyVias } from './pcb/viatypes';
import { CHECKS, classesOf, emptyPcb, LAYER_NAMES, PRESETS, PRINT_NAMES, RULE_FIELDS } from './pcb/types';
import { fabFiles } from './pcb/fab';
import { READY } from './testboard';

const ALL = { pl, de, fr, es, it };
const LANGUAGES = Object.keys(ALL) as (keyof typeof ALL)[];

afterEach(async () => {
  vi.unstubAllGlobals();
  await setLang('en');
});

/** The texts given to tr('…') and tr`…` in the sources. */
function used(): Map<string, string> {
  const out = new Map<string, string>();
  const files = ['src/App.svelte', ...['src/components', 'src/lib', 'src/lib/parts', 'src/lib/pcb', 'src/lib/boards', 'src/lib/schematic', 'src/lib/debug', 'src/lib/arduino'].flatMap((d) => readdirSync(d).filter((f) => /\.(svelte|ts)$/.test(f) && !/i18n|test\.ts$/.test(f)).map((f) => `${d}/${f}`))];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/new (?:File|Merge|Import)Error\('([^']+)'/g)) out.set(m[1], f);
    for (const m of src.matchAll(/\btr(?=['"`(])/g)) {
      const code = ts.createSourceFile('x.ts', src.slice(m.index, m.index + 5000), ts.ScriptTarget.Latest, true);
      let done = false;
      const find = (n: ts.Node): void => {
        if (done) return;
        if (ts.isCallExpression(n) && n.expression.getText() === 'tr' && n.getStart() === 0) {
          done = true;
          const a = n.arguments[0];
          if (a && ts.isStringLiteralLike(a)) out.set(a.text, f);
        } else if (ts.isTaggedTemplateExpression(n) && n.getStart() === 0 && n.tag.getText() === 'tr') {
          done = true;
          const t = n.template;
          out.set(ts.isNoSubstitutionTemplateLiteral(t) ? t.text : t.head.text + t.templateSpans.map((s, k) => `{${k}}${s.literal.text}`).join(''), f);
        } else ts.forEachChild(n, find);
      };
      find(code);
    }
  }
  return out;
}

/** The texts of the tables, which are translated where they are shown. */
function tables(): Map<string, string> {
  const out = new Map<string, string>();
  const add = (from: string, ...texts: (string | undefined)[]) => texts.forEach((t) => t && out.set(t, from));
  for (const d of [...PARTS, ...VARIANTS]) {
    add(d.type, d.name, d.label(d.defaults), d.detail?.(d.defaults), ...d.pins.flatMap((p) => [p.name, p.does]));
    for (const p of Object.values(d.params).filter((p) => p.label !== 'Program')) add(d.type, p.label, ...('options' in p ? p.options.map(([, t]) => t) : []));
    for (const m of d.models ?? []) add(d.type, m.about, m.values, ...(m.omits ?? []), ...(m.id === 'generic' ? [m.name] : []));
  }
  add('families', ...FAMILIES.map((f) => f.name));
  add('groups', ...GROUPS);
  add('examples', ...EXAMPLES.flatMap((e) => [e.name, e.group]));
  add('programs', ...[...ARDUINO_EXAMPLES, ...PICO_EXAMPLES, ...NUCLEO_EXAMPLES].map((e) => e.name));
  add('designs', ...HDL_EXAMPLES.map((e) => e.name));
  add('lessons', ...LESSONS.flatMap((l) => [l.title, l.goal, l.learned, ...l.steps.flatMap((s) => [s.text, s.hint])]));
  add('backdrops', ...BACKDROPS.map((b) => b.label));
  add('overlays', ...OVERLAYS.flatMap((o) => [o.name, o.hint]));
  add('debugger', ...COMMANDS.map((c) => c.name));
  add('firmware', ...Object.values(FORMATS).flatMap((l) => l.map((f) => f.hint)), 'The program is too large for the board.');
  add('models', ...Object.values(FIDELITY).flatMap((f) => [f.label, f.tip]));
  add('layers', ...Object.values(LAYER_NAMES), ...PRESETS.map((p) => p.name), ...RULE_FIELDS.map((f) => f[1]), ...Object.values(CHECKS).map((k) => k[1]), ...Object.values(PRINT_NAMES), ...classesOf(emptyPcb(10, 10, 4)).slice(0, 3).map((c) => c.name));
  add('tools', ...TOOLS.flatMap((t) => [t.name, t.hint]), ...ROUTE_MODES.map((m) => m[1]), ...SHAPES.map((m) => m[1]), ...ALIGN.map((m) => m[1]), 'The schematic', 'The board from above, as it is drawn', 'The board as it will look; everything can be drawn there too', 'The programs of the microcontrollers, with the board or the schematic beside them');
  add('stack', ...MATERIALS.map((m) => m.name), ...BUILDS.map((b) => b.name), ...Object.values(MASKS).map((m) => m.name), ...Object.values(FINISHES).map((m) => m.name), ...Object.values(KIND_NAMES), ...readyVias(4).map((v) => v.name));
  add('gerber', 'A tool that is not defined is used.', 'A command that is not known is left out.', 'Blocks (AB) are not drawn.', 'Bent slots are drawn straight.');
  add('teardrops', ...TEAR_FIELDS.map((f) => f[1]));
  add('windows', 'Board', 'Parts', 'Values', 'Connections', 'Program', 'Text', ...READY.flatMap((e) => fabFiles(e.circuit(), 'x').map((f) => f.what)));
  add('files', ...FILE_FORMATS.flatMap((f) => [f.title, f.what, f.how, ...f.notes, f.example.does]));
  add('bom', ...Object.values(SECTION_NAMES), 'Section', 'Qty', 'Designators', 'Type', 'Value');
  for (const e of READY) for (const l of bom(e.circuit()).lines) add('bom', l.item, l.kind, l.value, l.pkg, l.notes);
  return out;
}

/** Nothing to translate: names, numbers and units. */
const SAME = /\b(MOSFET|Arduino|Nano|Raspberry|Pi|Pico)\b/g;
const same = (s: string) => (!/^(to|in) /.test(s) && !/[a-z]{3}/i.test(s.replace(/\{\d+\}/g, '').replace(SAME, '').replace(/\b[A-Z\d-]+\b/g, ''))) || /^(Arduino Nano|TinyFPGA BX|Raspberry Pi Pico|(STM32 )?NUCLEO-G0B1RE)\b[^:]*$/.test(s);

test('every text of the interface has its Polish version', async () => {
  await setLang('pl');
  const missing = [...used(), ...tables()].filter(([k]) => !same(k) && !Object.hasOwn(pl.texts, k) && tr(k) === k);
  expect(missing).toEqual([]);
});

test.each(LANGUAGES)('%s has the same texts and patterns as Polish, each once', (l) => {
  const { texts, patterns } = ALL[l];
  expect(Object.keys(pl.texts).filter((k) => !Object.hasOwn(texts, k))).toEqual([]);
  expect(Object.keys(texts).filter((k) => !Object.hasOwn(pl.texts, k))).toEqual([]);
  // In the same order: the first pattern that fits is used.
  expect(patterns.map(([en]) => en)).toEqual(pl.patterns.map(([en]) => en));
});

/** Words that are the same in English and in the other language. */
const BOTH = {
  pl: /^(plus|minus|segment|analogWrite|analogRead|program|pin|kHz|bit|test)$/,
  de: /^(analogWrite|analogRead|orange|radial|linear|parallel|kHz)$/,
  fr: /^(double|plus|diac|triac|opto|moment|instrumentation|unit|analogWrite|analogRead|bit|segment|orange|crocodile|long|radial|cathode|anode|signal|points|kHz|trigger|test|non|gain|rail|transistor|diodes?|drain|bus|bits|base|distance)$/,
  es: /^(color|diac|triac|sensor|analogWrite|analogRead|bit|pin|digital|banana|radial|control|transistor|decimal|bus|bits|kHz)$/,
  it: /^(diac|triac|gate|per|ampere|unit|zero|analogWrite|analogRead|bit|pin|clock|trigger|banana|non|latch|display|debugger|reset|transistor|buffer|flip|flop|drain|kHz)$/,
};
test.each(LANGUAGES)('no text is only partly in %s (a pattern that fits, but a piece without its text)', async (l) => {
  await setLang(l);
  const words = (s: string): string[] => s.match(/(?<![\w/])[a-z][a-zA-Z]{2,}/g) ?? [];
  const mixed = [...used(), ...tables()].map(([k]) => k).filter((k) => !Object.hasOwn(ALL[l].texts, k) && tr(k) !== k)
    .map((k) => [tr(k), words(k).filter((w) => !BOTH[l].test(w) && words(tr(k)).includes(w))]).filter(([, w]) => w.length);
  expect(mixed).toEqual([]);
});

test.each(LANGUAGES)('values, tags and spaces round the English text are kept in %s', (l) => {
  const marks = (s: string) => [...(s.match(/\{\d+\}|<\/?\w+>/g) ?? []).sort(), /^ */.exec(s)![0].length, / *$/.exec(s)![0].length].join(' ');
  expect([...Object.entries(ALL[l].texts), ...ALL[l].patterns].filter(([en, out]) => marks(en) !== marks(out))).toEqual([]);
});

test('texts are put into the chosen language', async () => {
  const name = 'x.json';
  expect(tr`Opened ${name}`).toBe('Opened x.json');
  expect(tr('Light|theme')).toBe('Light');
  await setLang('pl');
  expect(tr`Opened ${name}`).toBe('Otwarto x.json');
  expect(tr('Light|theme')).toBe('Jasny');
  expect(tr('pin 3: 1Y (gate 1 output)')).toBe('nóżka 3: 1Y (wyjście bramki 1)');
  expect(tr('no such text')).toBe('no such text');
  await setLang('de');
  expect(tr('pin 3: 1Y (gate 1 output)')).toBe('Pin 3: 1Y (Ausgang von Gatter 1)');
  // The last one chosen wins, also while another is still loading.
  await Promise.all([setLang('fr'), setLang('en')]);
  expect(tr('Undo')).toBe('Undo');
});

test('the first visit follows the browser', () => {
  const visitor = (...languages: string[]) => (vi.stubGlobal('navigator', { languages, language: languages[0] }), browserLang());
  expect(LANGS.map(([l]) => visitor(`${l}-XX`))).toEqual(LANGS.map(([l]) => l));
  expect(visitor('cs-CZ', 'de-DE', 'en')).toBe('de');
  expect(visitor('ja')).toBe('en');
});
