// Pseudorandom values for the inputs of the test designs (cases.ts), the same for every simulator.
export function stimulus(ins: { name: string; w: number }[], clocks: number): bigint[][] {
  let s = 0x1234567;
  const next = () => ((s ^= s << 13), (s ^= s >>> 17), (s ^= s << 5), s >>> 0);
  return Array.from({ length: clocks }, (_, k) => ins.map(({ name, w }) => {
    if (name === 'rst') return k < 2 ? 1n : 0n;
    if (name === 'rst_n') return k < 2 ? 0n : 1n;
    let v = 0n;
    for (let n = 0; n < w; n += 32) v = (v << 32n) | BigInt(next());
    // (Now and then the ends of the range, where mistakes hide.)
    const kind = next() % 8;
    if (w > 1 && kind === 0) return 0n;
    if (w > 1 && kind === 1) return (1n << BigInt(w)) - 1n;
    return BigInt.asUintN(w, v >> 3n);
  }));
}
