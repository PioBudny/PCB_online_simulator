// The Arduino compiler served with the site under avr/ (see vite.config.ts): the four tools of
// @horang-corp/avr-gcc-wasm (GCC and binutils for WebAssembly, GPL-3.0; sources: NOTICE.txt) gzipped, and one gzipped
// pack of what they read: the headers for the ATmega328P, the Arduino core and the Servo, Wire and SPI libraries
// (precompiled), the display libraries (./libraries), avr-libc and libgcc. Format of the pack: src/lib/arduino/compile.ts (unpack).
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const pkg = dirname(createRequire(import.meta.url).resolve('@horang-corp/avr-gcc-wasm/package.json'));
export const VERSION = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
/** Display libraries, headers only (written for this simulator). */
const own = join(dirname(fileURLToPath(import.meta.url)), 'libraries');
const TOOLS = ['cc1plus', 'avr-as', 'avr-ld', 'avr-objcopy'];
const OBJECTS = /^(core_.*|lib_(Servo|Wire|twi|SPI))\.o$/;

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
/** Headers kept: all but the other AVR chips' register files, and of the extra libraries only Servo (for AVR). */
const header = (p) =>
  /^\/(sysroot\/gcc|arduino)\//.test(p) ||
  (p.startsWith('/sysroot/avr/') && (!/\/avr\/io\w*\.h$/.test(p) || /\/avr\/io(m328p)?\.h$/.test(p))) ||
  /^\/libraries\/Servo\/src\/(Servo\.h|avr\/)/.test(p);

/** The pack, uncompressed: path → bytes. */
export function packFiles() {
  const a = join(pkg, 'assets');
  const files = walk(join(a, 'fs')).map((f) => [f.slice(join(a, 'fs').length).split('\\').join('/'), f]).filter(([p]) => header(p));
  for (const d of ['objects', 'libs', 'ldscripts']) for (const f of readdirSync(join(a, d))) if (d !== 'objects' || OBJECTS.test(f)) files.push([`/${d}/${f}`, join(a, d, f)]);
  for (const f of readdirSync(own)) files.push([`/libraries/displays/${f}`, join(own, f)]);
  return files.map(([p, f]) => [p, readFileSync(f)]);
}

/** Files to serve under avr/: name → bytes. */
export function compilerFiles() {
  const files = packFiles();
  const head = Buffer.from(JSON.stringify(files.map(([p, b]) => [p, b.length])));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  const out = new Map([['files.pack.z', gzipSync(Buffer.concat([len, head, ...files.map((f) => f[1])]), { level: 9 })]]);
  for (const t of TOOLS) {
    out.set(`${t}.mjs`, readFileSync(join(pkg, 'tools', `${t}.mjs`)));
    out.set(`${t}.wasm.z`, gzipSync(readFileSync(join(pkg, 'tools', `${t}.wasm`)), { level: 9 }));
  }
  out.set('NOTICE.txt', Buffer.from(`Arduino compiler of this site: ${TOOLS.join(', ')} from @horang-corp/avr-gcc-wasm ${VERSION}
(https://github.com/horang-corp/avr-gcc-wasm), GCC and GNU binutils built for WebAssembly, GNU GPL v3 or later.
Sources: https://gcc.gnu.org, https://sourceware.org/binutils, build scripts in the repository above.
Arduino AVR core and Servo/Wire/SPI: LGPL-2.1 (https://github.com/arduino/ArduinoCore-avr); avr-libc: BSD-style
(https://github.com/avrdudes/avr-libc); libgcc: GPL v3 with the GCC Runtime Library Exception.
\n` + readFileSync(join(pkg, 'THIRD_PARTY_NOTICES.md'), 'utf8')));
  return out;
}
