// Reads the compound files (OLE, "structured storage") that Altium saves in: a small file system of 512- or 4096-byte sectors
// chained by a table. The layout is Microsoft's [MS-CFB].
export class CompoundFile {
  private view: DataView;
  private bytes: Uint8Array;
  private size: number;
  private fat: Uint32Array;
  private mini: Uint32Array;
  private small: Uint8Array;
  private files = new Map<string, { start: number; size: number }>();

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    const v = (this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    if (!isCompound(bytes)) throw new Error('not a compound file');
    const u32 = (at: number) => v.getUint32(at, true);
    this.size = 1 << v.getUint16(30, true);
    if (this.size !== 512 && this.size !== 4096) throw new Error('bad sector size');
    const per = this.size / 4, most = Math.ceil(bytes.length / this.size), heads: number[] = [];
    // Where the table's own sectors are: 109 in the header, more in a chain.
    for (let k = 0; k < 109; k++) if (u32(76 + k * 4) < 0xfffffffa) heads.push(u32(76 + k * 4));
    for (let s = u32(68), n = u32(72); n-- > 0 && s < most; s = u32(this.at(s) + (per - 1) * 4)) for (let k = 0; k < per - 1; k++) { const q = u32(this.at(s) + k * 4); if (q < 0xfffffffa) heads.push(q); }
    this.fat = this.words(heads.filter((s) => s < most).map((s) => this.at(s)));
    this.mini = this.words(this.chain(u32(60)).map((s) => this.at(s)));
    // The directory: a tree of names; storages are folders.
    const dir = this.read(u32(48)), dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength), count = Math.floor(dir.length / 128);
    const entry = (k: number) => {
      const o = k * 128, len = Math.min(64, dv.getUint16(o + 64, true));
      let name = '';
      for (let j = 0; j + 2 < len; j += 2) name += String.fromCharCode(dv.getUint16(o + j, true));
      return { name, type: dir[o + 66], left: dv.getUint32(o + 68, true), right: dv.getUint32(o + 72, true), child: dv.getUint32(o + 76, true), start: dv.getUint32(o + 116, true), size: dv.getUint32(o + 120, true) };
    };
    if (!count) throw new Error('no directory');
    const root = entry(0), seen = new Set<number>([0]), stack: [number, string][] = [[root.child, '']];
    this.small = this.read(root.start, root.size);
    while (stack.length) {
      const [k, path] = stack.pop()!;
      if (k >= count || seen.has(k)) continue;
      seen.add(k);
      const e = entry(k), full = path + e.name;
      stack.push([e.left, path], [e.right, path]);
      if (e.type === 1) stack.push([e.child, `${full}/`]);
      else if (e.type === 2) this.files.set(full.toLowerCase(), { start: e.start, size: e.size });
    }
  }
  private at = (sector: number) => (sector + 1) * this.size;
  private words(at: number[]) {
    const per = this.size / 4, out = new Uint32Array(at.length * per);
    at.forEach((o, n) => { for (let k = 0; k < per; k++) out[n * per + k] = o + k * 4 + 4 <= this.bytes.length ? this.view.getUint32(o + k * 4, true) : 0xffffffff; });
    return out;
  }
  private chain(start: number, table = this.fat) {
    const out: number[] = [];
    for (let s = start; s < table.length && out.length <= table.length; s = table[s]) out.push(s);
    return out;
  }
  private read(start: number, size?: number) {
    const list = this.chain(start), out = new Uint8Array(list.length * this.size);
    list.forEach((s, k) => out.set(this.bytes.subarray(this.at(s), Math.min(this.bytes.length, this.at(s) + this.size)), k * this.size));
    return size === undefined ? out : out.subarray(0, size);
  }
  /** Names of all streams, in lower case ("tracks6/data"). */
  names = () => [...this.files.keys()];
  /** The bytes of a stream; empty when there is none. */
  get(name: string): Uint8Array {
    const f = this.files.get(name.toLowerCase());
    if (!f || !f.size) return new Uint8Array();
    if (f.size >= 4096) return this.read(f.start, f.size);
    // Short streams lie in 64-byte pieces of one long one.
    const list = this.chain(f.start, this.mini), out = new Uint8Array(list.length * 64);
    list.forEach((s, k) => out.set(this.small.subarray(s * 64, s * 64 + 64), k * 64));
    return out.subarray(0, f.size);
  }
}
export const isCompound = (b: Uint8Array) => b.length > 1536 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((x, k) => b[k] === x);
