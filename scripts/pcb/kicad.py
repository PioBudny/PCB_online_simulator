# Reads the top copper of a KiCad board: tracks, vias and filled areas, in part units (pitches, x along the pin rows,
# y down, the first pin of the bottom row at 0, 0), and writes it as TypeScript.
#   python3 kicad.py <board.kicad_pcb> <x of pin 1> <y of pin 1> <turn: 0, 90, 180 or 270> <NAME> "<header comment>" x0,y0,x1,y1
# With `?` for x: lists the through-hole pads (to find pin 1). The optional box is the outline of the board
# drawn: copper outside it is left out. Needs shapely.
import json, math, re, sys
from shapely.geometry import Point, Polygon, box
P = 2.54

def parse(s):
    stack, cur = [], []
    for q, a, b in re.findall(r'"((?:[^"\\]|\\.)*)"|([()])|([^\s()"]+)', s):
        if a == '(': stack.append(cur); cur = []
        elif a == ')': done, cur = cur, stack.pop(); cur.append(done)
        else: cur.append(b or q)
    return cur[0]
def kids(n, *tags): return [k for k in n if isinstance(k, list) and k and k[0] in tags]
def one(n, tag, d=None): return next(iter(kids(n, tag)), d)
def nums(n): return [float(v) for v in n[1:3]]

pcb = parse(open(sys.argv[1], encoding='utf8').read())
def pads():
    for f in kids(pcb, 'footprint', 'module'):
        fx, fy, *t = map(float, one(f, 'at')[1:4]); a = math.radians(t[0] if t else 0)
        for p in kids(f, 'pad'):
            x, y = nums(one(p, 'at'))
            yield f[1], p[1], p[2], fx + x * math.cos(a) + y * math.sin(a), fy - x * math.sin(a) + y * math.cos(a), (one(p, 'net', ['', '', '']) + ['', ''])[2]
if sys.argv[2] == '?':
    for p in pads():
        if p[2] == 'thru_hole': print(*p[:2], round(p[3], 3), round(p[4], 3), p[5])
    sys.exit()

X, Y, turn = float(sys.argv[2]), float(sys.argv[3]), math.radians(float(sys.argv[4]))
C, S = round(math.cos(turn)), round(math.sin(turn))
r3 = lambda v: round(v, 3) + 0
T = lambda x, y: [r3(((x - X) * C - (y - Y) * S) / P), r3(((x - X) * S + (y - Y) * C) / P)]
keep = box(*map(float, sys.argv[7].split(','))) if len(sys.argv) > 7 else None
outside = lambda x, y: keep and not keep.contains(Point(x, y))

tracks, vias, pour = [], [], []
for s in kids(pcb, 'segment'):
    if one(s, 'layer')[1] != 'F.Cu': continue
    a, b = T(*nums(one(s, 'start'))), T(*nums(one(s, 'end')))
    if not (outside(*a) or outside(*b)): tracks.append([*a, *b, r3(float(one(s, 'width')[1]) / P)])
for v in kids(pcb, 'via'):
    at = T(*nums(one(v, 'at')))
    if not outside(*at): vias.append([*at, r3(float(one(v, 'size')[1]) / 2 / P), r3(float((one(v, 'drill') or [0, .3])[1]) / 2 / P)])
for z in kids(pcb, 'zone'):
    own = one(z, 'layer', ['', ''])[1]
    for f in kids(z, 'filled_polygon'):
        if one(f, 'layer', ['', own])[1] != 'F.Cu': continue
        shape = Polygon([T(*nums(p)) for p in kids(one(f, 'pts'), 'xy')]).buffer(0)
        # KiCad 4 draws a filled area with an outline as wide as the zone's least thickness.
        if pcb[1][0] == 'version' and int(pcb[1][1]) < 20200000: shape = shape.buffer(float(one(z, 'min_thickness')[1]) / 2 / P)
        if keep: shape = shape.intersection(keep.buffer(-.08))
        shape = shape.simplify(.004)
        for g in getattr(shape, 'geoms', [shape]):
            if g.area < .004: continue
            pour.append([[[r3(x), r3(y)] for x, y in ring.coords[:-1]] for ring in [g.exterior, *g.interiors] if Polygon(ring).area > .002])
row = lambda k, v: f'  {k}: ' + json.dumps(v, separators=(',', ':')) + ',\n'
print(''.join(f'// {l}\n' for l in sys.argv[6].split('\n')) + "import type { Pcb } from './pcb';\n\n" +
      f"export const {sys.argv[5]}: Pick<Pcb, 'pour' | 'tracks' | 'vias'> = {{\n" + row('pour', pour) + row('tracks', tracks) + row('vias', vias) + '};')
