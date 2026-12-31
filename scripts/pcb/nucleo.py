"""NUCLEO-G0B1RE (MB1360) from ST's user manual UM2324: "Figure 3. Top layout" (page 12) is a vector drawing of the
board's top (outline, slots, pads, silkscreen). Reads that page as SVG (`pdftocairo -svg -f 12 -l 12 um2324.pdf
um2324-12.svg`), prints src/lib/parts/pcb-nucleo.ts. Units: 2.54 mm pitches from 0.71 mm right of the board's
bottom left corner, y down (the board is at y < 0). Needs shapely. Usage: python3 nucleo.py um2324-12.svg > ../../src/lib/parts/pcb-nucleo.ts"""
import re, sys, json
from shapely import make_valid
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

svg = open(sys.argv[1]).read()
svg = svg[svg.rindex('</defs>'):]
paths = []
for m in re.finditer(r'<path([^>]*)/>', svg):
    a = dict(re.findall(r'([\w-]+)="([^"]*)"', m[1]))
    t = [float(v) for v in re.findall(r'-?[\d.]+', a.get('transform', 'matrix(1,0,0,1,0,0)'))]
    toks = re.findall(r'[A-Za-z]|-?[\d.]+(?:e-?\d+)?', a['d'])
    subs, i, cmd = [], 0, ''
    at = lambda x, y: (t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5])
    while i < len(toks):
        if toks[i].isalpha():
            cmd = toks[i]
            i += 1
        if cmd == 'Z':
            subs[-1].append(subs[-1][0])
            continue
        n = {'M': 2, 'L': 2, 'C': 6}[cmd]
        p = [float(v) for v in toks[i:i + n]]
        i += n
        q = [at(p[k], p[k + 1]) for k in range(0, n, 2)]
        if cmd == 'M':
            subs.append([q[0]])
            cmd = 'L'
        elif cmd == 'L':
            subs[-1].append(q[0])
        else:  # a curve: 6 straight steps
            p0 = subs[-1][-1]
            for k in range(1, 7):
                u = k / 6
                subs[-1].append(tuple((1 - u) ** 3 * p0[d] + 3 * (1 - u) ** 2 * u * q[0][d] + 3 * (1 - u) * u * u * q[1][d] + u ** 3 * q[2][d] for d in (0, 1)))
    fill, w = a['fill'] != 'none', float(a.get('stroke-width', 0))
    ink = (a['fill'] if fill else a['stroke']).split('(')[1].split('%')[0].split('.')[0]
    for s in subs:
        xs, ys = [p[0] for p in s], [p[1] for p in s]
        if len(s) > 1 and 200 < min(xs) and max(xs) < 452 and 103.5 < min(ys) and max(ys) < 399:
            paths.append((fill, w, ink, s))

# Scale and origin from the outline (70.00 × 82.50 mm).
edge = [s for f, w, ink, s in paths if ink == '35' and not f and max(p[1] for p in s) > 114]
X0, X1 = min(p[0] for s in edge for p in s), max(p[0] for s in edge for p in s)
Y0, Y1 = min(p[1] for s in edge for p in s), max(p[1] for s in edge for p in s)
K = (70 / 2.54) / (X1 - X0)
assert abs((Y1 - Y0) * K - 82.5 / 2.54) < 0.05, (Y1 - Y0) * K
r = lambda v: round(v, 3)
# Moved so that the headers' pins have whole coordinates (the first column of CN7 at x = 1, its last row at y = -2).
DX, DY = 3.25 / 2.54 - 1, 2 - 5.04 / 2.54
to = lambda p: ((p[0] - X0) * K - DX, (p[1] - Y1) * K - DY)
d = lambda pts, close=False: 'M' + 'L'.join(f'{r(x):g} {r(y):g}' for x, y in pts) + ('Z' if close else '')

silk, hatch, pads, holes, marks = {}, [], [], [], []
for fill, w, ink, s in paths:
    p = [to(q) for q in s]
    xs, ys = [q[0] for q in p], [q[1] for q in p]
    size = (max(xs) - min(xs), max(ys) - min(ys))
    if ink == '35':
        continue
    if fill:
        poly = make_valid(Polygon(p))
        if ink == '11':
            pads.append(poly)  # surface-mount pad
        elif abs(size[0] - size[1]) < 0.02 and size[0] > 0.6:
            holes.append((min(xs) + size[0] / 2, min(ys) + size[1] / 2, size[0] / 2, 1))  # pin 1: square
        else:
            hatch.append(poly)
    elif w > 5 and len(p) == 2:
        holes.append((p[0][0], p[0][1], w * K / 2, 0))
    elif w > 1.6 or ink == '11':
        (pads if w > 3 else marks).append(LineString(p).buffer(w * K / 2, 4))
    elif w < 0.1:
        hatch.append(LineString(p).buffer(w * K / 2 * 1.3, 1))  # filled logos are drawn as fine hatching
    elif w == 0.272:
        marks.append(LineString(p))  # capacitor marks under the parts
    else:
        silk.setdefault(w, []).append(p)

def polys(g):
    g = unary_union(g).buffer(0.004).buffer(-0.004).simplify(0.006)
    out = ''
    for q in getattr(g, 'geoms', [g]):
        if q.area > 1e-4:
            out += d(list(q.exterior.coords)[:-1], True) + ''.join(d(list(h.coords)[:-1], True) for h in q.interiors if Polygon(h).area > 1e-4)
    return out

# Neighbouring strokes joined into polylines, by width.
def join(lines):
    out = []
    for p in lines:
        if out and abs(out[-1][-1][0] - p[0][0]) + abs(out[-1][-1][1] - p[0][1]) < 0.004:
            out[-1] += p[1:]
        else:
            out.append(list(p))
    return ''.join(d(p) for p in out)

contour = [[to(q) for q in s] for s in edge]
data = {
    'edge': join(contour),
    'pads': polys(pads),
    'holes': [[r(v) for v in h] for h in sorted(set(tuple(r(v) for v in h) for h in holes), key=lambda h: (h[0], h[1]))],
    'silk': [[r(w * K), join(v)] for w, v in sorted(silk.items())],
    'fill': polys(hatch),
}
if len(sys.argv) > 2:  # where the pads are, for placing the parts by hand
    json.dump([[r(v) for v in g.bounds] for g in pads], open(sys.argv[2], 'w'))
print('// NUCLEO-G0B1RE (MB1360 rev C), top side: pads, silkscreen and outline from the vector drawing in ST\'s user manual')
print('// UM2324 (Figure 3). Generated by scripts/pcb/nucleo.py; units: pitches from (nearly) the bottom left corner, y down.')
print("export const NUCLEO_PCB: { edge: string; pads: string; holes: number[][]; silk: [number, string][]; fill: string } = " + json.dumps(data, separators=(',', ':')) + ';')
