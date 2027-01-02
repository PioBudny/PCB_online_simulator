// A program as a file for the real board. The Nano takes the compiled sketch as it is (Intel HEX). The MicroPython boards
// get one file with MicroPython and the program in it: the firmware, and after it the board's file system with the
// program as main.py, which MicroPython runs at every start. UF2 for the Picos, BIN or HEX for the Nucleo.
import { NUCLEO_FIRMWARE, PICO2_FIRMWARE, PICO_FIRMWARE, pageFile } from './mcu';
import { withLibraries } from './micropython';

export type Format = 'hex' | 'ino' | 'uf2' | 'bin' | 'py';
/** The files that each board can have, the best first, and what to do with them. (Texts to translate.) */
export const FORMATS: Record<string, { format: Format; hint: string }[]> = {
  nano: [
    { format: 'hex', hint: 'The compiled program, for avrdude or AVRDUDESS' },
    { format: 'ino', hint: 'The sketch, for the Arduino IDE' },
  ],
  pico: [
    { format: 'uf2', hint: 'MicroPython with your program: plug the Pico in with BOOTSEL held down and copy the file to its drive. Files already on the board are replaced' },
    { format: 'py', hint: 'Only the program, as main.py: for a board that has MicroPython (Thonny, mpremote)' },
  ],
  nucleo: [
    { format: 'bin', hint: 'MicroPython with your program: copy the file to the drive of the Nucleo. Files already on the board are replaced' },
    { format: 'hex', hint: 'The same for STM32CubeProgrammer' },
    { format: 'py', hint: 'Only the program, as main.py: for a board that has MicroPython (Thonny, mpremote)' },
  ],
};
FORMATS.pico2 = FORMATS.pico;

/** Sectors of flash by their offset. */
type Flash = Map<number, Uint8Array>;
const SECTOR = 4096;

/** Flash of the Picos: where the file system of MicroPython starts and its size (ports/rp2 of MicroPython), and the
 *  number that marks a UF2 file for the chip. */
const RP = {
  pico: { firmware: PICO_FIRMWARE, files: 0xa0000, size: 1408 * 1024, family: 0xe48bff56 },
  pico2: { firmware: PICO2_FIRMWARE, files: 0x100000, size: 3 * 1024 * 1024, family: 0xe48bff59 },
};
/** The file system of the Nucleo in its flash (boards/stm32g0b1xe.ld). */
const NUCLEO = { files: 0x58000, size: 160 * 1024 };

/** The file of a program for its board. */
export async function programFile(type: string, format: Format, program: { src: string; hex?: string }, load = pageFile): Promise<Uint8Array> {
  const text = (s: string) => new TextEncoder().encode(s);
  if (format === 'ino') return text(program.src);
  if (type === 'nano') return text(program.hex!);
  const main = text(withLibraries(program.src));
  if (format === 'py') return main;
  if (type === 'nucleo') {
    const hex = new TextDecoder().decode(await load(NUCLEO_FIRMWARE));
    const files = fat(main, NUCLEO.size);
    if (format === 'hex') return text(withHex(hex, NUCLEO.files, files));
    const { flashOf } = await import('./stm32');
    const flash = flashOf(hex).slice(0, NUCLEO.files + files.length);
    flash.set(files, NUCLEO.files);
    return flash;
  }
  const at = RP[type as keyof typeof RP];
  return withFiles(await load(at.firmware), at, littlefs(main, at.size));
}

/** The firmware's UF2 with sectors of the file system added. The chip's loader erases a sector at every 16th block, so
 *  every sector is there as a whole. */
function withFiles(uf2: Uint8Array, board: { files: number; family: number }, files: Flash): Uint8Array {
  const v = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  const sectors: Flash = new Map(), first: Uint8Array[] = [];
  const START = 0x10000000;
  for (let at = 0; at + 512 <= uf2.length; at += 512) {
    // (The Pico 2's file begins with a block for another family, a workaround for a fault of early chips.)
    if (v.getUint32(at + 28, true) !== board.family) {
      first.push(uf2.slice(at, at + 512));
      continue;
    }
    const to = v.getUint32(at + 12, true) - START, sector = to - (to % SECTOR);
    if (!sectors.has(sector)) sectors.set(sector, new Uint8Array(SECTOR).fill(0xff));
    sectors.get(sector)!.set(uf2.subarray(at + 32, at + 32 + v.getUint32(at + 16, true)), to - sector);
  }
  for (const [at, data] of files) sectors.set(board.files + at, data);
  const out = new Uint8Array(512 * (first.length + 16 * sectors.size)), w = new DataView(out.buffer);
  first.forEach((b, k) => out.set(b, 512 * k));
  let n = 0;
  for (const [at, data] of [...sectors].sort(([a], [b]) => a - b))
    for (let page = 0; page < SECTOR; page += 256, n++) {
      const o = 512 * (first.length + n);
      [0x0a324655, 0x9e5d5157, 0x2000, START + at + page, 256, n, 16 * sectors.size, board.family].forEach((x, k) => w.setUint32(o + 4 * k, x, true));
      out.set(data.subarray(page, page + 256), o + 32);
      w.setUint32(o + 508, 0x0ab16f30, true);
    }
  return out;
}

/** A littlefs 2 file system with one file, main.py (github.com/littlefs-project/littlefs, SPEC.md). */
export function littlefs(data: Uint8Array, size: number): Flash {
  const out: Flash = new Map();
  const block = (k: number) => {
    const b = new Uint8Array(SECTOR).fill(0xff);
    out.set(k * SECTOR, b);
    return b;
  };
  // The file's blocks from block 2 on: each begins with pointers back (to the one before, 2 before, 4 before …, as many
  // as its number has zero bits at the end, and one).
  let head = 1;
  for (let n = 0, at = 0; at < data.length; n++) {
    const b = block((head = 2 + n)), v = new DataView(b.buffer);
    let from = 0;
    if (n) for (let back = 1; n % back === 0; back *= 2, from += 4) v.setUint32(from, 2 + n - back, true);
    b.set(data.subarray(at, at + SECTOR - from), from);
    at += SECTOR - from;
  }
  if ((head + 1) * SECTOR > size) throw new Error('The program is too large for the board.');
  const words = (...w: number[]) => new Uint8Array(Uint32Array.from(w).buffer);
  const ascii = (s: string) => new TextEncoder().encode(s);
  const NONE = 0x3ff;
  const entries: [type: number, id: number, data: Uint8Array][] = [
    [0x401, 0, words()], [0x0ff, 0, ascii('littlefs')], [0x201, 0, words(0x20000, SECTOR, size / SECTOR, 255, 0x7fffffff, 1022)],
    ...(data.length ? [[0x401, 1, words()], [0x001, 1, ascii('main.py')], [0x202, 1, words(head, data.length)]] as [number, number, Uint8Array][] : []),
  ];
  // The directory is kept twice; the one with the higher number counts.
  for (const k of [0, 1]) {
    const b = block(k), v = new DataView(b.buffer);
    v.setUint32(0, k + 1, true);
    let at = 4, before = 0xffffffff;
    const tag = (type: number, id: number, length: number) => {
      const t = ((type << 20) | (id << 10) | length) >>> 0;
      v.setUint32(at, (t ^ before) >>> 0); // (big-endian)
      before = t;
      at += 4;
    };
    for (const [type, id, bytes] of entries) tag(type, id, bytes.length), b.set(bytes, at), (at += bytes.length);
    const end = Math.ceil((at + 8) / 256) * 256;
    tag(0x500, NONE, end - at - 4);
    v.setUint32(at, crc(b.subarray(0, at)), true);
  }
  return out;
}
function crc(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return c >>> 0;
}

/** A FAT12 file system with one file, main.py, as far as it is used. Sectors of 512 bytes: the start, the table, the
 *  directory (4 sectors), then the file. */
export function fat(data: Uint8Array, size: number): Uint8Array {
  const DIR = 4, FIRST = 2 + DIR, n = Math.ceil(data.length / 512);
  if ((FIRST + n) * 512 > size) throw new Error('The program is too large for the board.');
  const out = new Uint8Array((FIRST + n) * 512), v = new DataView(out.buffer);
  const ascii = (s: string, at: number) => out.set(new TextEncoder().encode(s), at);
  out.set([0xeb, 0xfe, 0x90]);
  ascii('MSDOS5.0', 3);
  v.setUint16(11, 512, true);
  out[13] = 1; // sectors in a cluster
  v.setUint16(14, 1, true); // sectors before the table
  out[16] = 1; // tables
  v.setUint16(17, DIR * 16, true);
  v.setUint16(19, size / 512, true);
  out[21] = 0xf8;
  v.setUint16(22, 1, true); // sectors of the table
  out.set([0x80, 0, 0x29], 36);
  ascii('MICROPYTHONFAT12   ', 43);
  v.setUint16(510, 0xaa55, true);
  // The table: 12 bits for each cluster, the number of the next one.
  const entry = (k: number, x: number) => {
    const at = 512 + Math.floor(k * 1.5);
    v.setUint16(at, v.getUint16(at, true) | (k & 1 ? x << 4 : x), true);
  };
  entry(0, 0xff8);
  entry(1, 0xfff);
  for (let k = 0; k < n; k++) entry(2 + k, k < n - 1 ? 3 + k : 0xfff);
  ascii('MAIN    PY ', 1024);
  out[1024 + 11] = 0x20;
  v.setUint16(1024 + 24, 0x5a21, true); // 1 January 2025
  v.setUint16(1024 + 26, n ? 2 : 0, true);
  v.setUint32(1024 + 28, data.length, true);
  out.set(data, FIRST * 512);
  return out;
}

/** An Intel HEX file with more bytes at an offset in the STM32's flash. */
function withHex(hex: string, offset: number, bytes: Uint8Array): string {
  const line = (type: number, at: number, data: ArrayLike<number>) => {
    const all = [data.length, at >> 8, at & 255, type, ...Array.from(data)];
    all.push(-all.reduce((a, b) => a + b, 0) & 255);
    return ':' + all.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('') + '\n';
  };
  let more = '', high = -1;
  for (let k = 0; k < bytes.length; k += 16) {
    const at = 0x08000000 + offset + k;
    if (at >>> 16 !== high) (high = at >>> 16), (more += line(4, 0, [high >> 8, high & 255]));
    more += line(0, at & 0xffff, bytes.subarray(k, k + 16));
  }
  return hex.replace(/:00000001FF\s*$/i, more + ':00000001FF\n');
}
