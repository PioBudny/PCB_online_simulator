// The microSD card that comes with the simulator: 32 MB, FAT16, with one text file on it. Only sectors that hold
// something are kept.
const SECTORS = 65536, RESERVED = 4, FAT = 64, ROOT = 32, CLUSTER = 4;
export const SD_FILE = { name: 'HELLO.TXT', text: 'Hello from the card!\r\n' };

export function sdImage(): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>(), enc = new TextEncoder();
  const sector = (k: number) => {
    if (!out.has(k)) out.set(k, new Uint8Array(512));
    return out.get(k)!;
  };
  // The volume starts at sector 0, without a partition table (as cards formatted by a camera or a program may be).
  const boot = sector(0), view = new DataView(boot.buffer);
  boot.set([0xeb, 0x3c, 0x90]), boot.set(enc.encode('MSDOS5.0'), 3);
  view.setUint16(11, 512, true), (boot[13] = CLUSTER), view.setUint16(14, RESERVED, true), (boot[16] = 2);
  view.setUint16(17, ROOT * 16, true), (boot[21] = 0xf8), view.setUint16(22, FAT, true), view.setUint16(24, 63, true), view.setUint16(26, 255, true);
  view.setUint32(32, SECTORS, true), (boot[36] = 0x80), (boot[38] = 0x29), view.setUint32(39, 0x12345678, true);
  boot.set(enc.encode('PLYTKA     FAT16   '), 43), boot.set([0x55, 0xaa], 510);
  for (const at of [RESERVED, RESERVED + FAT]) sector(at).set([0xf8, 0xff, 0xff, 0xff, 0xff, 0xff]); // clusters 0, 1; 2 = the file
  const root = RESERVED + 2 * FAT, dir = sector(root), d = new DataView(dir.buffer), text = enc.encode(SD_FILE.text);
  dir.set(enc.encode('HELLO   TXT')), (dir[11] = 0x20);
  for (const k of [16, 18, 24]) d.setUint16(k, ((2026 - 1980) << 9) | (1 << 5) | 1, true);
  d.setUint16(26, 2, true), d.setUint32(28, text.length, true);
  sector(root + ROOT).set(text);
  return out;
}
