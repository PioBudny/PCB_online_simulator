// A ZIP file from texts and bytes (stored, not packed: Gerber files are small), and the parts of one read back.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: { name: string; data: string | Uint8Array }[], when = new Date()): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], list: Uint8Array[] = [];
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), date = (Math.max(0, when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  let at = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    // Shared by both headers: version, UTF-8 names, stored, time, sizes.
    const head = (sign: number, more: number[], tail: number) => {
      const b = new DataView(new ArrayBuffer(4 + more.length * 2 + 26 + tail));
      b.setUint32(0, sign, true);
      more.forEach((v, k) => b.setUint16(4 + 2 * k, v, true));
      const o = 4 + 2 * more.length;
      [20, 0x800, 0, time, date].forEach((v, k) => b.setUint16(o + 2 * k, v, true));
      b.setUint32(o + 10, crc, true), b.setUint32(o + 14, data.length, true), b.setUint32(o + 18, data.length, true), b.setUint16(o + 22, name.length, true);
      return { b, o };
    };
    const local = head(0x04034b50, [], 0);
    parts.push(new Uint8Array(local.b.buffer), name, data);
    const c = head(0x02014b50, [20], 14);
    c.b.setUint32(c.b.byteLength - 4, at, true);
    list.push(new Uint8Array(c.b.buffer), name);
    at += local.b.byteLength + name.length + data.length;
  }
  const size = list.reduce((n, x) => n + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true), end.setUint16(10, files.length, true), end.setUint32(12, size, true), end.setUint32(16, at, true);
  const all = [...parts, ...list, new Uint8Array(end.buffer)], out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const x of all) out.set(x, o), (o += x.length);
  return out;
}
