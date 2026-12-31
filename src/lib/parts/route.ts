// A small autorouter: draws the tracks of a printed circuit board from its pads and what is joined to what. Used for
// boards whose makers publish no layout: small modules (when they are first drawn, see modules.ts) and the NUCLEO
// (ahead of time, scripts/pcb/nucleo-tracks.ts). Two copper sides, tracks at multiples of 45°, vias between the sides.
// Units are the part's (pitches).

/** A pad: its middle, size and net; `through`: a plated hole, reached from both sides. A pad without a net only keeps
 *  tracks away. `round`: a circle, `w` across. */
export type Pad = { x: number; y: number; w: number; h: number; net?: string; through?: boolean; round?: boolean;
  /** Under a part: not to be seen. */
  hidden?: boolean };
export type Plan = {
  /** Where tracks may go. */
  area: [x0: number, y0: number, x1: number, y1: number];
  /** On a round board: only between these radii round a point. */
  ring?: [x: number, y: number, inner: number, outer: number];
  pads: Pad[];
  /** Track width; that of the `wide` nets (supplies: narrower where they do not fit); the gap round copper. */
  width: number; wideWidth?: number; wide?: string[];
  gap: number;
  /** Grid step; via radius. */
  step: number; via: number;
  /** What a step on the back costs (a step on the front: 1): more keeps tracks on the front, where they are seen. */
  back?: number;
  /** Nets joined by a copper area instead of tracks. */
  poured?: string[];
};
export type Routed = {
  /** On the front: [x0, y0, x1, y1, width]. */
  tracks: number[][];
  vias: [x: number, y: number][];
  /** Nets that did not fit. */
  failed: string[];
};

const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const TURN = 0.35, VIA = 9, THIN = 2.5;
const MANY = -1;

/** Routes the nets, the shortest first. If some do not fit, tries again with those first, up to `tries` times. */
export function route(plan: Plan, tries = 6): Routed {
  const reach = (net: string) => {
    const p = plan.pads.filter((q) => q.net === net);
    const span = (v: number[]) => Math.max(...v) - Math.min(...v);
    return p.length < 2 ? 0 : span(p.map((q) => q.x)) + span(p.map((q) => q.y));
  };
  const nets = [...new Set(plan.pads.flatMap((p) => p.net ?? []))].filter((n) => !plan.poured?.includes(n) && reach(n) > 0);
  let order = nets.map((n) => [n, reach(n)] as const).sort((a, b) => a[1] - b[1]).map(([n]) => n);
  let best: Routed | undefined;
  for (let k = 0; k < tries; k++) {
    const r = routeAll(plan, order);
    if (!best || r.failed.length < best.failed.length) best = r;
    if (!r.failed.length) break;
    order = [...r.failed, ...order.filter((n) => !r.failed.includes(n))];
  }
  return best ?? { tracks: [], vias: [], failed: [] };
}

function routeAll(plan: Plan, order: string[]): Routed {
  const { step, gap, width, via } = plan;
  const [x0, y0, x1, y1] = plan.area;
  const W = Math.floor((x1 - x0) / step) + 1, H = Math.floor((y1 - y0) / step) + 1, N = W * H;
  const wideWidth = plan.wideWidth ?? width;
  const ids = new Map(order.map((n, k) => [n, k + 1]));
  let other = order.length + 1;
  /** Per side and grid point: the net whose copper a thin track may not come near (0: none, MANY: several). */
  const near = new Int32Array(2 * N);
  if (plan.ring) {
    const [cx, cy, inner, outer] = plan.ring;
    for (let c = 0; c < N; c++) {
      const r = Math.hypot(x0 + (c % W) * step - cx, y0 + Math.floor(c / W) * step - cy);
      if (r < inner || r > outer) near[c] = near[N + c] = MANY;
    }
  }
  const stamp = (side: number, i: number, j: number, id: number) => {
    if (i < 0 || j < 0 || i >= W || j >= H) return;
    const c = side * N + j * W + i;
    near[c] = near[c] && near[c] !== id ? MANY : id;
  };
  const around = (side: number, x: number, y: number, a: number, b: number, id: number, round = false) => {
    const m = gap + width / 2;
    for (let j = Math.ceil((y - b - m - y0) / step); j <= (y + b + m - y0) / step; j++)
      for (let i = Math.ceil((x - a - m - x0) / step); i <= (x + a + m - x0) / step; i++) {
        const [dx, dy] = [x0 + i * step - x, y0 + j * step - y];
        const d = round ? Math.hypot(dx, dy) - a : Math.hypot(Math.max(0, Math.abs(dx) - a), Math.max(0, Math.abs(dy) - b));
        if (d < m - 1e-6) stamp(side, i, j, id);
      }
  };
  for (const p of plan.pads) {
    const id = (p.net && ids.get(p.net)) || other++;
    for (const side of p.through ? [0, 1] : [0]) around(side, p.x, p.y, p.w / 2, p.h / 2, id, p.round);
  }
  /** Grid points within `r`, as offsets. */
  const disc = (r: number) => {
    const n = Math.floor(r / step + 1e-6), out: [number, number][] = [];
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if (Math.hypot(i, j) * step <= r + 1e-6) out.push([i, j]);
    return out;
  };
  const viaDisc = disc(via - width / 2), wideDisc = disc((wideWidth - width) / 2);
  const free = (side: number, i: number, j: number, id: number, over: [number, number][]) => over.every(([a, b]) => {
    if (i + a < 0 || j + b < 0 || i + a >= W || j + b >= H) return false;
    const n = near[side * N + (j + b) * W + i + a];
    return !n || n === id;
  });

  // The search: states are (side, point, direction).
  const S = 2 * N * 8;
  const cost = new Float32Array(S), from = new Int32Array(S);
  const heap: number[] = [], keys: number[] = [];
  const push = (key: number, v: number) => {
    let k = heap.length;
    while (k) {
      const up = (k - 1) >> 1;
      if (keys[up] <= key) break;
      (heap[k] = heap[up]), (keys[k] = keys[up]), (k = up);
    }
    (heap[k] = v), (keys[k] = key);
  };
  const pop = () => {
    const top = heap[0], v = heap.pop()!, key = keys.pop()!;
    const n = heap.length;
    if (n) {
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        (heap[k] = heap[c]), (keys[k] = keys[c]), (k = c);
      }
      (heap[k] = v), (keys[k] = key);
    }
    return top;
  };

  const out: Routed = { tracks: [], vias: [], failed: [] };
  const cell = (p: { x: number; y: number }) => {
    const i = Math.max(0, Math.min(W - 1, Math.round((p.x - x0) / step))), j = Math.max(0, Math.min(H - 1, Math.round((p.y - y0) / step)));
    return j * W + i;
  };
  for (const net of order) {
    const id = ids.get(net)!, wide = !!plan.wide?.includes(net) && wideWidth > width;
    const pads = plan.pads.filter((p) => p.net === net);
    /** Copper joined so far: points on each side. */
    const tree = new Set<number>();
    const join = (p: Pad) => (tree.add(cell(p)), p.through && tree.add(N + cell(p)));
    join(pads[0]);
    let left = pads.slice(1);
    while (left.length) {
      const goals = new Map<number, Pad>();
      for (const p of left) goals.set(cell(p), p), p.through && goals.set(N + cell(p), p);
      const aim = left.map((p) => [cell(p) % W, Math.floor(cell(p) / W)]);
      const guess = (i: number, j: number) => {
        let d = Infinity;
        for (const [a, b] of aim) {
          const [u, v] = [Math.abs(a - i), Math.abs(b - j)];
          d = Math.min(d, Math.max(u, v) + 0.414 * Math.min(u, v));
        }
        return d;
      };
      cost.fill(Infinity);
      heap.length = keys.length = 0;
      for (const t of tree) for (let d = 0; d < 8; d++) {
        const s = t * 8 + d;
        (cost[s] = 0), (from[s] = -1);
        push(guess((t % N) % W, Math.floor((t % N) / W)), s);
      }
      let end = -1;
      const done = new Uint8Array(S);
      while (heap.length) {
        const s = pop();
        if (done[s]) continue;
        done[s] = 1;
        const at = s >> 3, dir = s & 7, side = at >= N ? 1 : 0, c = at % N, i = c % W, j = (c - i) / W;
        if (goals.has(at)) { end = s; break; }
        const go = (t: number, price: number, a: number, b: number) => {
          const k = cost[s] + price;
          if (k < cost[t] - 1e-6) (cost[t] = k), (from[t] = s), push(k + guess(a, b), t);
        };
        for (const turn of [0, 1, -1, 2, -2]) {
          const d = (dir + turn + 8) & 7, [dx, dy] = DIRS[d];
          const [a, b] = [i + dx, j + dy];
          if (a < 0 || b < 0 || a >= W || b >= H) continue;
          const n = near[side * N + b * W + a];
          if (n && n !== id) continue;
          let price = (dx && dy ? 1.414 : 1) * (side ? plan.back ?? 1 : 1) + TURN * Math.abs(turn);
          if (wide && !free(side, a, b, id, wideDisc)) price *= THIN;
          go((side * N + b * W + a) * 8 + d, price, a, b);
        }
        if (free(0, i, j, id, viaDisc) && free(1, i, j, id, viaDisc)) for (let d = 0; d < 8; d++) go(((1 - side) * N + c) * 8 + d, VIA, i, j);
      }
      if (end < 0) { out.failed.push(net); break; }
      // Back along the way found: copper on both sides, straight pieces on the front as one track each.
      const goal = goals.get(end >> 3)!;
      const path: number[] = [];
      for (let s = end; s >= 0; s = from[s]) if ((s >> 3) !== path[path.length - 1]) path.push(s >> 3);
      const xy = (t: number) => [x0 + ((t % N) % W) * step, y0 + Math.floor((t % N) / W) * step];
      const fat = path.map((t) => wide && free(t >= N ? 1 : 0, (t % N) % W, Math.floor((t % N) / W), id, wideDisc));
      let run: number[] | undefined;
      for (let k = 0; k < path.length; k++) {
        const t = path[k], [x, y] = xy(t), side = t >= N ? 1 : 0;
        tree.add(t);
        const u = path[k + 1];
        const half = (fat[k] ? wideWidth : width) / 2;
        around(side, x, y, half, half, id, true);
        if (u === undefined) continue;
        if (t % N === u % N) {
          out.vias.push([x, y]);
          around(0, x, y, via, via, id, true), around(1, x, y, via, via, id, true);
          run = undefined;
          continue;
        }
        if (side) continue;
        const [a, b] = xy(u), w = fat[k] && fat[k + 1] ? wideWidth : width;
        if (run && run[4] === w && Math.abs((run[2] - run[0]) * (b - y) - (run[3] - run[1]) * (a - x)) < 1e-6) (run[2] = a), (run[3] = b);
        else out.tracks.push((run = [x, y, a, b, w]));
      }
      // From the last grid point to the middle of the pad.
      const tip = (p: Pad, t: number) => {
        const [x, y] = xy(t);
        if (t < N && Math.hypot(p.x - x, p.y - y) > 1e-3) out.tracks.push([x, y, p.x, p.y, width]);
      };
      tip(goal, path[0]);
      const start = pads.find((p) => cell(p) === path[path.length - 1] % N);
      if (start) tip(start, path[path.length - 1]);
      join(goal);
      left = left.filter((p) => p !== goal);
    }
  }
  const r3 = (v: number) => +v.toFixed(3);
  return { tracks: out.tracks.map((t) => t.map(r3)), vias: out.vias.map(([x, y]) => [r3(x), r3(y)]), failed: out.failed };
}
