// Compiling an Arduino sketch for the ATmega328P (Nano) to Intel HEX, the way the Arduino IDE does, with GCC and
// binutils built for WebAssembly (package @horang-corp/avr-gcc-wasm, GPL). cc1plus turns the sketch into assembly,
// avr-as into an object, avr-ld links it with the precompiled Arduino core, avr-objcopy writes the HEX.
// This file has no imports, so it runs in the page's worker (./worker.ts), in unit tests and in
// tools/arduino/build-examples.mjs alike; each of them says how to load a tool and the packed files.

export type Tool = 'cc1plus' | 'avr-as' | 'avr-ld' | 'avr-objcopy';
export const TOOLS: Tool[] = ['cc1plus', 'avr-as', 'avr-ld', 'avr-objcopy'];
/** Emscripten module factory of one tool. */
export type Factory = (opts: object) => Promise<{ FS: { mkdir(p: string): void; writeFile(p: string, d: Uint8Array | string): void; readFile(p: string): Uint8Array }; callMain(args: string[]): number | void }>;
export type Toolchain = {
  /** Headers, core objects and libraries (see unpack). */
  files: Map<string, Uint8Array>;
  tool(name: Tool): Promise<{ factory: Factory; wasm: WebAssembly.Module }>;
};

/** A compiler message at a line of the sketch (line 0: not at a line, e.g. from the linker). */
export type Diagnostic = { line: number; col: number; kind: 'error' | 'warning' | 'note'; text: string };
/** `elf`: the program with its debug information (when compiled for the debugger). */
export type Result = { hex: string; flash: number; ram: number; diagnostics: Diagnostic[]; elf?: Uint8Array } | { hex: null; diagnostics: Diagnostic[] };

/** Program memory left for the sketch next to the Nano's bootloader, and its RAM. */
export const FLASH = 32256;
export const RAM = 2048;

/** Libraries one `#include` can bring in, with the core objects they need. */
export const LIBRARIES: Record<string, string[]> = { 'Servo.h': ['lib_Servo'], 'Wire.h': ['lib_Wire', 'lib_twi'], 'SPI.h': ['lib_SPI'],
  'LiquidCrystal.h': [], 'LiquidCrystal_I2C.h': ['lib_Wire', 'lib_twi'], 'Adafruit_GFX.h': [], 'Adafruit_SSD1306.h': ['lib_Wire', 'lib_twi', 'lib_SPI'],
  'Adafruit_SH110X.h': ['lib_Wire', 'lib_twi', 'lib_SPI'], 'Adafruit_SSD1351.h': ['lib_SPI'], 'Adafruit_BME280.h': ['lib_Wire', 'lib_twi'],
  'OneWire.h': [], 'DallasTemperature.h': [], 'DHT.h': [], 'Adafruit_Sensor.h': [], 'Adafruit_BMP280.h': ['lib_Wire', 'lib_twi'],
  'Keypad.h': [], 'Stepper.h': [], 'Adafruit_NeoPixel.h': [], 'HX711.h': [], 'RTClib.h': ['lib_Wire', 'lib_twi'], 'IRremote.h': [], 'IRremote.hpp': [], 'LedControl.h': [],
  'Adafruit_ST7735.h': ['lib_SPI'], 'SD.h': ['lib_SPI'], 'Adafruit_INA219.h': ['lib_Wire', 'lib_twi'] };

/** The packed files: a gunzipped pack is a little-endian length, a JSON list of [path, size], then the files. */
export function unpack(bytes: Uint8Array): Map<string, Uint8Array> {
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const list = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as [string, number][];
  const files = new Map<string, Uint8Array>();
  let at = 4 + n;
  for (const [p, size] of list) files.set(p, bytes.subarray(at, (at += size)));
  return files;
}

/** Comments, strings and character constants as spaces (same length and lines), so that braces in them don't count. */
function blank(src: string) {
  return src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, ' '));
}

/** The sketch as C++: Arduino.h first, and a declaration of each function before the first one, so that a function
 *  can be called above the place it is written (the IDE does the same). `#line` keeps the sketch's line numbers. */
export function toCpp(src: string): string {
  const code = blank(src);
  const protos: string[] = [];
  let first = -1;
  let depth = 0;
  let from = 0; // start of the current top-level statement
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '{') {
      if (depth++ === 0) {
        const head = code.slice(from, i).replace(/^\s*(#[^\n]*\n\s*)*/, '').trim().replace(/\s+/g, ' ');
        const m = /^((?:[\w:<>,*&]+ )*[\w:<>,*&]*?[\s*&]?)(\w+) ?\(([^()]*)\)( const)?$/.exec(head);
        if (m && m[1].trim() && !/^(if|else|for|while|switch|do|return|class|struct|union|enum|namespace|typedef|template)\b/.test(head) && !m[3].includes('=')) {
          protos.push(head + ';');
          if (first < 0) first = from + code.slice(from).search(/\S/);
        }
      }
    } else if (c === '}') {
      if (--depth === 0) from = i + 1;
    } else if ((c === ';' || c === '\n' && code.slice(from, i).trimStart().startsWith('#')) && depth === 0) from = i + 1;
  }
  const head = `#include <Arduino.h>\n${/\b(at|de)tachInterrupt\b/.test(code) ? '#include <WInterrupts.h>\n' : ''}#line 1 "sketch.ino"\n`;
  if (first < 0) return head + src;
  const lineStart = src.lastIndexOf('\n', first - 1) + 1;
  const line = src.slice(0, lineStart).split('\n').length;
  return head + src.slice(0, lineStart) + protos.join('\n') + `\n#line ${line} "sketch.ino"\n` + src.slice(lineStart);
}

/** Compiler and linker messages of the sketch, from the tools' output. */
export function diagnostics(log: string[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const l of log) {
    const m = /(?:^|\/)sketch\.ino:(\d+):(\d+): (fatal error|error|warning|note): (.*)$/.exec(l);
    if (m) out.push({ line: +m[1], col: +m[2], kind: m[3] === 'fatal error' ? 'error' : (m[3] as Diagnostic['kind']), text: m[4] });
    else if (/undefined reference to/.test(l)) out.push({ line: 0, col: 0, kind: 'error', text: l.replace(/^.*?undefined reference to/, 'Not defined anywhere:') });
    else if (/\berror\b|overflow/i.test(l) && !/In function|^\s*$/.test(l)) out.push({ line: 0, col: 0, kind: 'error', text: l.replace(/^.*?: /, '') });
  }
  for (const d of out) {
    const lib = /^(\S+\.h): No such file/.exec(d.text);
    if (lib) d.text = `${lib[1]} is not available here. Libraries that work: ${Object.keys(LIBRARIES).join(', ')} (and the Arduino core).`;
  }
  return out;
}

async function run(tc: Toolchain, name: Tool, args: string[], inputs: [string, Uint8Array | string][], out: string, log: string[]) {
  const { factory, wasm } = await tc.tool(name);
  const mod = await factory({
    noInitialRun: true,
    print: (l: string) => log.push(l),
    printErr: (l: string) => log.push(l),
    instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
      WebAssembly.instantiate(wasm, imports).then((i) => done(i, wasm));
      return {};
    },
  });
  for (const [path, data] of inputs) {
    let dir = '';
    for (const part of path.split('/').slice(1, -1)) try { mod.FS.mkdir((dir += '/' + part)); } catch { /* exists */ }
    mod.FS.writeFile(path, data);
  }
  // A tool ends with exit(): its status says whether it worked (cc1plus leaves an output file even after errors).
  let status = 0;
  try { status = Number(mod.callMain(args) ?? 0); } catch (e) { status = (e as { status?: number }).status ?? 1; }
  if (status !== 0) return null;
  try { return mod.FS.readFile(out); } catch { return null; }
}

const DEFINES = ['-D__AVR_ATmega328P__', '-D__AVR_DEVICE_NAME__=atmega328p', '-DF_CPU=16000000L', '-DARDUINO=10819', '-DARDUINO_AVR_NANO', '-DARDUINO_ARCH_AVR'];
const INCLUDES = ['/sysroot/gcc/include', '/sysroot/avr/include'].flatMap((d) => ['-isystem', d])
  .concat(['/arduino/core', '/arduino/variant', '/arduino/libraries/Wire/src', '/arduino/libraries/SPI/src', '/libraries/Servo/src', '/libraries/displays'].flatMap((d) => ['-I', d]));
const CXXFLAGS = ['-mn-flash=1', '-mno-skip-bug', '-mmcu=avr5', '-Os', '-std=gnu++11', '-fpermissive', '-fno-exceptions', '-fno-threadsafe-statics', '-fno-rtti', '-fno-enforce-eh-specs', '-ffunction-sections', '-fdata-sections'];

/** Compiles a sketch; `hex` is null when it has errors (in `diagnostics`). For the debugger it gets debug information
 *  and is optimized only as far as its lines and variables stay (at most -Og, as PlatformIO does), if it then still fits. */
export async function compile(src: string, tc: Toolchain, debug = false): Promise<Result> {
  if (!debug) return build(src, tc, CXXFLAGS);
  const flags = [...CXXFLAGS, '-g', '-gdwarf-2'];
  // Without any optimization every variable lasts as long as its function. Libraries count on some (their exact delays).
  for (const level of /^\s*#\s*include/m.test(src) ? ['-Og'] : ['-O0', '-Og']) {
    const r = await build(src, tc, [...flags, level]);
    if (r.hex !== null || !r.diagnostics.some((d) => !d.line)) return r;
  }
  return build(src, tc, flags);
}
async function build(src: string, tc: Toolchain, flags: string[]): Promise<Result> {
  const log: string[] = [];
  const headers = [...tc.files].filter(([p]) => !/^\/(objects|libs|ldscripts)\//.test(p));
  const asm = await run(tc, 'cc1plus', ['-quiet', '-imultilib', 'avr5', ...DEFINES, ...INCLUDES, '/b/sketch.cpp', ...flags, '-o', '/b/sketch.s'], [...headers, ['/b/sketch.cpp', toCpp(src)]], '/b/sketch.s', log);
  const fail = () => {
    const d = diagnostics(log);
    if (!d.some((x) => x.kind === 'error')) d.push({ line: 0, col: 0, kind: 'error', text: log.filter(Boolean).slice(-3).join(' ') || 'The compiler stopped without a message.' });
    return { hex: null, diagnostics: d };
  };
  if (!asm) return fail();
  const obj = await run(tc, 'avr-as', ['-mmcu=atmega328p', '-o', '/b/sketch.o', '/b/sketch.s'], [['/b/sketch.s', asm]], '/b/sketch.o', log);
  if (!obj) return fail();
  const libs = Object.entries(LIBRARIES).filter(([h]) => new RegExp(`#\\s*include\\s*[<"]${h.replace('.', '\\.')}[>"]`).test(src)).flatMap(([, o]) => o);
  // Plain C for the chip (avr-libc) has its own `main` instead of setup() and loop(): the core's main is left out.
  const ownMain = /\bint\s+main\s*\(/.test(blank(src));
  const objects = [...tc.files.keys()].filter((p) => (p.startsWith('/objects/core_') && !(ownMain && p === '/objects/core_main.o')) || libs.some((l) => p === `/objects/${l}.o`));
  const elf = await run(tc, 'avr-ld', ['-m', 'avr5', '-Tdata=0x800100', '--gc-sections', '-o', '/b/sketch.elf', '/libs/crtatmega328p.o', '/b/sketch.o', ...objects, '-L/libs', '-lm', '-lc', '-lgcc'],
    [...tc.files].filter(([p]) => !headers.some(([h]) => h === p)).concat([['/b/sketch.o', obj]]), '/b/sketch.elf', log);
  if (!elf) return fail();
  const hexBytes = await run(tc, 'avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', '/b/sketch.elf', '/b/sketch.hex'], [['/b/sketch.elf', elf]], '/b/sketch.hex', log);
  if (!hexBytes) return fail();
  const hex = new TextDecoder().decode(hexBytes);
  let flash = 0;
  for (const l of hex.split('\n')) if (l.slice(7, 9) === '00') flash += parseInt(l.slice(1, 3), 16);
  const ram = ramUse(elf);
  const diags = diagnostics(log);
  if (flash > FLASH) return { hex: null, diagnostics: [...diags, { line: 0, col: 0, kind: 'error', text: `The program needs ${flash} bytes of program memory; the Nano has ${FLASH}.` }] };
  if (ram > RAM) return { hex: null, diagnostics: [...diags, { line: 0, col: 0, kind: 'error', text: `Global variables need ${ram} bytes of RAM; the Nano has ${RAM}.` }] };
  return { hex, flash, ram, diagnostics: diags, ...(flags !== CXXFLAGS && { elf }) };
}

/** RAM taken by global variables: the sizes of the ELF's .data and .bss sections. */
function ramUse(elf: Uint8Array): number {
  const v = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  const shoff = v.getUint32(32, true), shentsize = v.getUint16(46, true), shnum = v.getUint16(48, true), shstrndx = v.getUint16(50, true);
  const sec = (i: number) => shoff + i * shentsize;
  const strtab = v.getUint32(sec(shstrndx) + 16, true);
  let ram = 0;
  for (let i = 0; i < shnum; i++) {
    let name = '';
    for (let k = strtab + v.getUint32(sec(i), true); elf[k]; k++) name += String.fromCharCode(elf[k]);
    if (name === '.data' || name === '.bss' || name === '.noinit') ram += v.getUint32(sec(i) + 20, true);
  }
  return ram;
}
