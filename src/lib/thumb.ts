// The fast path of the Cortex-M0+ emulator, for the boards that use the core of rp2040js (Pico: rp2040.ts, NUCLEO:
// stm32.ts). That core looks each instruction up in a long list of comparisons and lets the chip look at its clock after
// each one; a program that never sleeps then takes several times longer than on the real board. `runPlain` runs
// stretches of instructions that touch only registers, RAM and flash, where nothing else in the chip can happen, and
// leaves all the others (peripherals, interrupts, sleep, special registers) to the core. Results and cycle counts are
// the same as the core's (thumb.test.ts runs both side by side).
import type { Simulator } from 'rp2040js';

type Core = Simulator['rp2040']['core'];
type Region = { at: number; size: number; b8: Uint8Array; b16: Uint16Array; b32: Int32Array };
/** What a program can read (and in RAM also write) with no side effects. `boot` is what the chip has at address 0. */
export type PlainMemory = { ram: Region; flash: Region; boot: Region };
/** The core's registers as signed numbers: they stay small integers for the JavaScript engine. */
export const signed = (core: Core) => new Int32Array(core.registers.buffer, core.registers.byteOffset, 16);

export const region = (at: number, bytes: Uint8Array | Uint32Array): Region => {
  const { buffer, byteOffset, byteLength } = bytes;
  return { at, size: byteLength, b8: new Uint8Array(buffer, byteOffset, byteLength), b16: new Uint16Array(buffer, byteOffset, byteLength >> 1), b32: new Int32Array(buffer, byteOffset, byteLength >> 2) };
};

/** What the end of the loop does with the address an instruction worked out: load or store a word, half or byte. */
const LDR = 1, LDRH = 2, LDRB = 3, LDRSB = 4, LDRSH = 5, STR = 6, STRH = 7, STRB = 8;
/** Not a plain instruction: nothing was done, the core takes it. */
const OTHER = 9;
const HANDLER = 1;

/** Runs plain instructions until `limit` cycles have passed (the last one may go over, as in the core) or one comes
 *  that is not plain. `R`: the core's registers (`signed`). Returns the cycles that passed: 0 if the very next instruction is the core's. */
export function runPlain(core: Core, R: Int32Array, m: PlainMemory, limit: number): number {
  const { ram, flash, boot } = m;
  const ram8 = ram.b8, ram16 = ram.b16, ram32 = ram.b32, ramAt = ram.at | 0, ramSize = ram.size;
  const flashAt = flash.at | 0, flashSize = flash.size, bootSize = boot.size;
  const handler = (core as unknown as { currentMode: number }).currentMode === HANDLER;
  // N is the sign of `n`, Z is `z === 0`.
  let n = core.N ? -1 : 0, z = core.Z ? 0 : 1, c = core.C, v = core.V;
  let pc = R[15] & ~1, cycles = 0;
  let code = flash.b16, codeAt = flashAt, codeSize = flashSize;

  while (cycles < limit) {
    let o = (pc - codeAt) >>> 0;
    if (o >= codeSize) {
      const from = (pc - flashAt) >>> 0 < flashSize ? flash : (pc - ramAt) >>> 0 < ramSize ? ram : pc >>> 0 < bootSize ? boot : null;
      if (!from) break;
      (code = from.b16), (codeAt = from.at | 0), (codeSize = from.size);
      o = (pc - codeAt) >>> 0;
    }
    const op = code[o >> 1];
    let next = pc + 2, took = 1, access = 0, a = 0, t = op & 7;
    switch (op >> 9) {
      case 0x00: case 0x01: case 0x02: case 0x03: { // LSLS (immediate)
        const by = (op >> 6) & 31, x = R[(op >> 3) & 7];
        if (by) c = ((x >>> (32 - by)) & 1) === 1;
        n = z = R[t] = x << by;
        break;
      }
      case 0x04: case 0x05: case 0x06: case 0x07: { // LSRS (immediate)
        const by = (op >> 6) & 31, x = R[(op >> 3) & 7];
        c = ((x >>> (by ? by - 1 : 31)) & 1) === 1;
        n = z = R[t] = by ? x >>> by : 0;
        break;
      }
      case 0x08: case 0x09: case 0x0a: case 0x0b: { // ASRS (immediate)
        const by = (op >> 6) & 31, x = R[(op >> 3) & 7];
        c = ((x >>> (by ? by - 1 : 31)) & 1) === 1;
        n = z = R[t] = x >> (by || 31);
        break;
      }
      case 0x0c: case 0x0e: { // ADDS (register, 3 bits)
        const x = R[(op >> 3) & 7], y = op & 0x400 ? (op >> 6) & 7 : R[(op >> 6) & 7], s = (x + y) | 0;
        c = s >>> 0 < x >>> 0;
        v = ((x ^ s) & (y ^ s)) < 0;
        n = z = R[t] = s;
        break;
      }
      case 0x0d: case 0x0f: { // SUBS (register, 3 bits)
        const x = R[(op >> 3) & 7], y = op & 0x400 ? (op >> 6) & 7 : R[(op >> 6) & 7], s = (x - y) | 0;
        c = x >>> 0 >= y >>> 0;
        v = ((x ^ y) & (x ^ s)) < 0;
        n = z = R[t] = s;
        break;
      }
      case 0x10: case 0x11: case 0x12: case 0x13: // MOVS
        n = z = R[(op >> 8) & 7] = op & 255;
        break;
      case 0x14: case 0x15: case 0x16: case 0x17: case 0x1c: case 0x1d: case 0x1e: case 0x1f: { // CMP, SUBS (8 bits)
        const x = R[(op >> 8) & 7], y = op & 255, s = (x - y) | 0;
        c = x >>> 0 >= y;
        v = (x & (x ^ s)) < 0;
        n = z = s;
        if (op & 0x1000) R[(op >> 8) & 7] = s;
        break;
      }
      case 0x18: case 0x19: case 0x1a: case 0x1b: { // ADDS (8 bits)
        const x = R[(op >> 8) & 7], y = op & 255, s = (x + y) | 0;
        c = s >>> 0 < y;
        v = (~x & s) < 0;
        n = z = R[(op >> 8) & 7] = s;
        break;
      }
      case 0x20: case 0x21: { // Two registers
        const y = R[(op >> 3) & 7], x = R[t], by = y & 255;
        switch ((op >> 6) & 15) {
          case 0: n = z = R[t] = x & y; break; // ANDS
          case 1: n = z = R[t] = x ^ y; break; // EORS
          case 2: // LSLS
            if (by) c = by <= 32 && ((x >>> (32 - by)) & 1) === 1;
            n = z = R[t] = by < 32 ? x << by : 0;
            break;
          case 3: // LSRS
            if (by) c = by <= 32 && ((x >>> (by - 1)) & 1) === 1;
            n = z = R[t] = by < 32 ? (x >>> by) | 0 : 0;
            break;
          case 4: // ASRS
            if (by) c = ((x >> Math.min(31, by - 1)) & 1) === 1;
            n = z = R[t] = x >> Math.min(31, by);
            break;
          case 5: { // ADCS
            const s = (x + y + +c) | 0;
            c = (x >>> 0) + (y >>> 0) + +c > 0xffffffff;
            v = ((x ^ s) & (y ^ s)) < 0;
            n = z = R[t] = s;
            break;
          }
          case 6: { // SBCS
            const s = (x - y - +!c) | 0;
            c = x >>> 0 >= (y >>> 0) + +!c;
            v = ((x ^ y) & (x ^ s)) < 0;
            n = z = R[t] = s;
            break;
          }
          case 7: { // RORS
            const s = (x >>> (by & 31)) | (x << (32 - (by & 31)));
            if (by) c = s < 0;
            n = z = R[t] = s;
            break;
          }
          case 8: n = z = x & y; break; // TST
          case 9: // RSBS
            c = y === 0;
            v = y === -0x80000000;
            n = z = R[t] = -y | 0;
            break;
          case 10: { // CMP
            const s = (x - y) | 0;
            c = x >>> 0 >= y >>> 0;
            v = ((x ^ y) & (x ^ s)) < 0;
            n = z = s;
            break;
          }
          case 11: { // CMN
            const s = (x + y) | 0;
            c = s >>> 0 < x >>> 0;
            v = ((x ^ s) & (y ^ s)) < 0;
            n = z = s;
            break;
          }
          case 12: n = z = R[t] = x | y; break; // ORRS
          case 13: n = z = R[t] = Math.imul(x, y); break; // MULS
          case 14: n = z = R[t] = x & ~y; break; // BICS
          default: n = z = R[t] = ~y; // MVNS
        }
        break;
      }
      case 0x22: case 0x23: { // ADD, CMP, MOV with any register; BX, BLX
        const from = (op >> 3) & 15, to = ((op >> 4) & 8) | t, y = from === 15 ? pc + 4 : R[from];
        switch ((op >> 8) & 3) {
          case 1: {
            if (from === 15 || to === 15) { // (never in a program)
              access = OTHER;
              break;
            }
            const x = R[to], s = (x - y) | 0;
            c = x >>> 0 >= y >>> 0;
            v = ((x ^ y) & (x ^ s)) < 0;
            n = z = s;
            break;
          }
          case 3: // BX, BLX
            if (from === 15 || t || (handler && y >>> 28 === 15)) {
              access = OTHER; // (the end of an interrupt)
              break;
            }
            if (op & 0x80) R[14] = next | 1;
            next = y & ~1;
            took = 2;
            break;
          default: {
            const s = op & 0x200 ? y : ((to === 15 ? pc + 4 : R[to]) + y) | 0;
            if (to === 15) (next = s & ~1), (took = 2);
            else R[to] = to === 13 ? s & ~3 : s;
          }
        }
        break;
      }
      case 0x24: case 0x25: case 0x26: case 0x27: // LDR (literal)
        (a = ((pc + 4) & ~3) + ((op & 255) << 2)), (t = (op >> 8) & 7), (access = LDR);
        break;
      case 0x28: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = STR); break;
      case 0x29: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = STRH); break;
      case 0x2a: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = STRB); break;
      case 0x2b: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = LDRSB); break;
      case 0x2c: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = LDR); break;
      case 0x2d: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = LDRH); break;
      case 0x2e: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = LDRB); break;
      case 0x2f: (a = R[(op >> 3) & 7] + R[(op >> 6) & 7]), (access = LDRSH); break;
      case 0x30: case 0x31: case 0x32: case 0x33: (a = R[(op >> 3) & 7] + ((op >> 4) & 0x7c)), (access = STR); break;
      case 0x34: case 0x35: case 0x36: case 0x37: (a = R[(op >> 3) & 7] + ((op >> 4) & 0x7c)), (access = LDR); break;
      case 0x38: case 0x39: case 0x3a: case 0x3b: (a = R[(op >> 3) & 7] + ((op >> 6) & 31)), (access = STRB); break;
      case 0x3c: case 0x3d: case 0x3e: case 0x3f: (a = R[(op >> 3) & 7] + ((op >> 6) & 31)), (access = LDRB); break;
      case 0x40: case 0x41: case 0x42: case 0x43: (a = R[(op >> 3) & 7] + ((op >> 5) & 0x3e)), (access = STRH); break;
      case 0x44: case 0x45: case 0x46: case 0x47: (a = R[(op >> 3) & 7] + ((op >> 5) & 0x3e)), (access = LDRH); break;
      case 0x48: case 0x49: case 0x4a: case 0x4b: (a = R[13] + ((op & 255) << 2)), (t = (op >> 8) & 7), (access = STR); break;
      case 0x4c: case 0x4d: case 0x4e: case 0x4f: (a = R[13] + ((op & 255) << 2)), (t = (op >> 8) & 7), (access = LDR); break;
      case 0x50: case 0x51: case 0x52: case 0x53: R[(op >> 8) & 7] = (pc & ~3) + 4 + ((op & 255) << 2); break; // ADR
      case 0x54: case 0x55: case 0x56: case 0x57: R[(op >> 8) & 7] = R[13] + ((op & 255) << 2); break; // ADD from SP
      case 0x58: // ADD, SUB SP
        if (op & 0x100) access = OTHER;
        else R[13] += op & 0x80 ? -((op & 127) << 2) : (op & 127) << 2;
        break;
      case 0x59: { // SXTH, SXTB, UXTH, UXTB
        const x = R[(op >> 3) & 7];
        if (op & 0x100) access = OTHER;
        else R[t] = op & 0x80 ? (op & 0x40 ? x & 255 : x & 0xffff) : op & 0x40 ? (x << 24) >> 24 : (x << 16) >> 16;
        break;
      }
      case 0x5a: { // PUSH
        let count = 0;
        for (let k = op & 0x1ff; k; k &= k - 1) count++;
        let at = (R[13] - 4 * count - ramAt) >>> 0;
        if (at + 4 * count > ramSize) {
          access = OTHER;
          break;
        }
        R[13] -= 4 * count;
        for (let k = 0; k < 8; k++) if (op & (1 << k)) (ram32[at >> 2] = R[k]), (at += 4), took++;
        if (op & 0x100) ram32[at >> 2] = R[14];
        break;
      }
      case 0x5e: { // POP
        let count = 0;
        for (let k = op & 0x1ff; k; k &= k - 1) count++;
        let at = (R[13] - ramAt) >>> 0;
        if (at + 4 * count > ramSize || (op & 0x100 && handler && ram32[(at >> 2) + count - 1] >>> 28 === 15)) {
          access = OTHER;
          break;
        }
        R[13] += 4 * count;
        for (let k = 0; k < 8; k++) if (op & (1 << k)) (R[k] = ram32[at >> 2]), (at += 4), took++;
        if (op & 0x100) (next = ram32[at >> 2] & ~1), (took += 2);
        break;
      }
      case 0x60: case 0x61: case 0x62: case 0x63: case 0x64: case 0x65: case 0x66: case 0x67: { // STMIA, LDMIA
        const base = (op >> 8) & 7, load = op & 0x800;
        let count = 0;
        for (let k = op & 255; k; k &= k - 1) count++;
        let at = (R[base] - ramAt) >>> 0, words = ram32;
        if (load && at + 4 * count > ramSize) {
          at = (R[base] - flashAt) >>> 0;
          words = flash.b32;
          if (at + 4 * count > flashSize) at = -1;
        } else if (at + 4 * count > ramSize) at = -1;
        if (at < 0 || at & 3) {
          access = OTHER;
          break;
        }
        const end = R[base] + 4 * count;
        for (let k = 0; k < 8; k++)
          if (op & (1 << k)) {
            if (load) R[k] = words[at >> 2];
            else ram32[at >> 2] = R[k];
            (at += 4), took++;
          }
        if (!(op & (1 << base))) R[base] = end;
        break;
      }
      case 0x68: case 0x69: case 0x6a: case 0x6b: case 0x6c: case 0x6d: case 0x6e: case 0x6f: { // B (condition)
        let yes = false;
        switch ((op >> 8) & 15) {
          case 0: yes = z === 0; break;
          case 1: yes = z !== 0; break;
          case 2: yes = c; break;
          case 3: yes = !c; break;
          case 4: yes = n < 0; break;
          case 5: yes = n >= 0; break;
          case 6: yes = v; break;
          case 7: yes = !v; break;
          case 8: yes = c && z !== 0; break;
          case 9: yes = !c || z === 0; break;
          case 10: yes = n < 0 === v; break;
          case 11: yes = n < 0 !== v; break;
          case 12: yes = z !== 0 && n < 0 === v; break;
          case 13: yes = z === 0 || n < 0 !== v; break;
          default: access = OTHER; // (UDF, SVC)
        }
        if (yes) (next = pc + 4 + ((op << 24) >> 23)), (took = 2);
        break;
      }
      case 0x70: case 0x71: case 0x72: case 0x73: // B
        (next = pc + 4 + ((op << 21) >> 20)), (took = 2);
        break;
      case 0x78: case 0x79: case 0x7a: case 0x7b: { // BL
        const op2 = o + 2 < codeSize ? code[(o >> 1) + 1] : 0;
        if ((op2 & 0xd000) !== 0xd000) {
          access = OTHER;
          break;
        }
        const s = (op >> 10) & 1, i1 = 1 ^ s ^ ((op2 >> 13) & 1), i2 = 1 ^ s ^ ((op2 >> 11) & 1);
        R[14] = (pc + 4) | 1;
        next = (pc + 4 + ((s ? -0x1000000 : 0) | (i1 << 23) | (i2 << 22) | ((op & 0x3ff) << 12) | ((op2 & 0x7ff) << 1))) | 0;
        took = 3;
        break;
      }
      default:
        access = OTHER;
    }
    if (access === OTHER) break;
    if (access) {
      took = 2;
      const at = (a - ramAt) >>> 0;
      if (at < ramSize) {
        switch (access) {
          case LDR: if (at & 3) access = 0; else R[t] = ram32[at >> 2]; break;
          case LDRH: if (at & 1) access = 0; else R[t] = ram16[at >> 1]; break;
          case LDRB: R[t] = ram8[at]; break;
          case LDRSB: R[t] = (ram8[at] << 24) >> 24; break;
          case LDRSH: if (at & 1) access = 0; else R[t] = (ram16[at >> 1] << 16) >> 16; break;
          case STR: if (at & 3) access = 0; else ram32[at >> 2] = R[t]; break;
          case STRH: if (at & 1) access = 0; else ram16[at >> 1] = R[t]; break;
          default: ram8[at] = R[t];
        }
        if (!access) break; // (not aligned)
      } else {
        const inFlash = (a - flashAt) >>> 0 < flashSize;
        if (access >= STR || (!inFlash && a >>> 0 >= bootSize)) break;
        const from = inFlash ? flash : boot, at = (a - from.at) >>> 0;
        if (at & (access === LDR ? 3 : access === LDRH || access === LDRSH ? 1 : 0)) break;
        switch (access) {
          case LDR: R[t] = from.b32[at >> 2]; break;
          case LDRH: R[t] = from.b16[at >> 1]; break;
          case LDRB: R[t] = from.b8[at]; break;
          case LDRSB: R[t] = (from.b8[at] << 24) >> 24; break;
          default: R[t] = (from.b16[at >> 1] << 16) >> 16;
        }
      }
    }
    pc = next;
    cycles += took;
  }

  R[15] = pc;
  core.N = n < 0;
  core.Z = z === 0;
  core.C = c;
  core.V = v;
  core.cycles += cycles;
  return cycles;
}
