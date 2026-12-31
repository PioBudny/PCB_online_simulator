// Makes the list the library window searches (public/kicad/symbols.txt, footprints.txt) from KiCad's libraries, unpacked beside
// each other as <folder>/symbols and <folder>/footprints (gitlab.com/kicad/libraries, the tag in src/lib/library.ts):
//   KICAD_LIBS=<folder> npx vitest run scripts/kicad/index.test.ts
// The symbols and footprints themselves are not kept here: the page reads the chosen one from KiCad's server.
import { test } from 'vitest';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { readFootprint, readSymbol } from '../../src/lib/boards/kicad-lib';
import { modelOfSymbol } from '../../src/lib/library-models';
import { partFile, plainFootprint } from '../../src/lib/library-part';
import { KICAD_TAG } from '../../src/lib/library';

const root = process.env.KICAD_LIBS;
test.runIf(root)('the list of KiCad\'s libraries', async () => {
  const S = `${root}/symbols/`, F = `${root}/footprints/`, about = (what: string) => `# ${what} of KiCad's libraries ${KICAD_TAG} (gitlab.com/kicad/libraries), CC BY-SA 4.0 with KiCad's exception for designs`;
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim(), sorted = (dir: string, end: string) => readdirSync(dir).filter((x) => x.endsWith(end)).map((x) => x.slice(0, -end.length)).sort((a, b) => (a < b ? -1 : 1));
  // Footprints: "@library", then its names.
  const feet: string[] = [about('Footprints')], known = new Set<string>();
  for (const lib of sorted(F, '.pretty')) {
    feet.push(`@${lib}`);
    for (const f of sorted(`${F}${lib}.pretty/`, '.kicad_mod')) {
      try { readFootprint(readFileSync(`${F}${lib}.pretty/${f}.kicad_mod`, 'utf8')); } catch { continue; }
      feet.push(f); known.add(`${lib}:${f}`);
    }
  }
  // Symbols: "@library", then name, pins, how it is simulated (o own part, l like a family, p nothing to simulate, n no), footprint, description, words.
  const out: string[] = [about('Symbols')], left: string[] = [];
  for (const lib of sorted(S, '.kicad_symdir')) {
    out.push(`@${lib}`);
    let before = '';
    for (const f of sorted(`${S}${lib}.kicad_symdir/`, '.kicad_sym')) {
      const file = (n: string) => readFileSync(`${S}${lib}.kicad_symdir/${n.replace(/\//g, '{slash}')}.kicad_sym`, 'utf8');
      try {
        const s = await readSymbol(file(f), async (b) => file(b)), m = modelOfSymbol(s, lib);
        partFile(s, plainFootprint(s), m.how === 'like' ? m.model : { elements: [] });
        const text = `${flat(s.description)}\t${flat(s.words)}`;
        out.push([f, s.pins.reduce((n, p) => n + 1 + p.same.length, 0), m.how[0], known.has(s.footprint) ? s.footprint : '', text === before ? '"' : text].join('\t'));
        before = text;
      } catch (e) { left.push(`${lib}:${f} ${(e as Error).message.slice(0, 100)}`); }
    }
  }
  if (!existsSync('public/kicad')) throw new Error('run it in the folder of the project');
  writeFileSync('public/kicad/footprints.txt', feet.join('\n') + '\n');
  writeFileSync('public/kicad/symbols.txt', out.join('\n') + '\n');
  if (process.env.LEFT) writeFileSync(process.env.LEFT, left.join('\n'));
}, 600_000);
