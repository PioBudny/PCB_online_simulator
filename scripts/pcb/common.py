# Turns a board dump (Allegro text dump of the Pico, or the Eagle JSON of the Nano) into one common JSON in the
# part's own units (pitches, x along the pin rows, y down, first pin of the bottom row at 0,0).
import json, math, sys
kind, src, out = sys.argv[1], sys.argv[2], sys.argv[3]
P = 2.54
res = {'outline': None, 'pour': [], 'tracks': [], 'vias': [], 'pads': [], 'holes': [], 'silk': [], 'texts': [], 'parts': [], 'shapes': []}
def rnd(v): return round(v, 3)
if kind == 'pico':
    U = 10000.0
    X1, Y1 = 1.61, 49.63  # pin 1 (GP0) hole, mm
    T = lambda x, y: (rnd((Y1 - y / U) / P), rnd(-(x / U - X1) / P))
    lines = [l.split(' ') for l in open(src).read().split('\n') if l]
    shapes = {}
    for p in lines:
        if p[0] in ('H', 'K') and len(p) > 4 and (p[1], p[2]) == ('6', '0'):
            pts = [T(*map(float, v.split(','))) for v in p[4:]]
            shapes.setdefault(p[3], []).append(pts)
        if p[0] == 'H' and (p[1], p[2]) == ('9', '247') and len(p) > 4:
            res['shapes'].append([T(*map(float, v.split(','))) for v in p[4:]])
    res['pour'] = [{'rings': r, 'other': 0} for r in shapes.values()]
    for p in lines:
        if p[0] == 'S' and p[1] == '5' and (p[2], p[3]) == ('6', '0'):
            a, b = T(float(p[4]), float(p[5])), T(float(p[6]), float(p[7]))
            res['tracks'].append([*a, *b, rnd(float(p[8]) / U / P), 0])
        if p[0] == 'A' and p[1] == '5' and (p[2], p[3]) == ('6', '0'):
            sx, sy, ex, ey, cx, cy, r = map(float, p[4:11]); w = float(p[11]); cw = p[12] == '1'
            a0, a1 = math.atan2(sy - cy, sx - cx), math.atan2(ey - cy, ex - cx); da = a1 - a0
            if cw:
                while da >= 0: da -= 2 * math.pi
            else:
                while da <= 0: da += 2 * math.pi
            n = max(2, int(abs(da) / 0.25))
            pts = [T(cx + r * math.cos(a0 + da * i / n), cy + r * math.sin(a0 + da * i / n)) for i in range(n + 1)]
            for i in range(n): res['tracks'].append([*pts[i], *pts[i + 1], rnd(w / U / P), 0])
        if p[0] == 'S' and p[1] == '20' and (p[2], p[3]) == ('1', '241'):
            a, b = T(float(p[4]), float(p[5])), T(float(p[6]), float(p[7]))
            res['silk'].append([*a, *b, rnd(max(float(p[8]), 1500) / U / P)])
        if p[0] == 'V':
            x, y = T(float(p[1]), float(p[2])); r = (float(p[5]) - float(p[3])) / U / P / 2
            res['vias'].append([x, y, rnd(r), rnd(r * 0.5), 0])
        if p[0] == 'P' and p[2] == '0' and p[3] == '12' and p[1] != 'J0':
            x0, y0 = T(float(p[5]), float(p[6])); x1, y1 = T(float(p[7]), float(p[8]))
            res['pads'].append([rnd((x0 + x1) / 2), rnd((y0 + y1) / 2), rnd(abs(x1 - x0)), rnd(abs(y1 - y0)), 0, 0] + ([1] if p[1] == '-' else []))  # '-': mounting pads, fiducials (round)
        if p[0] == 'T' and (p[1], p[2]) == ('1', '241'):
            x, y = T(float(p[3]), float(p[4]))
            if -1 < x < 20 and -8 < y < 1: res['texts'].append([p[6], x, y, 0.3, (-int(p[5]) // 1000 - 90) % 360, 'start'])
    # Parts on top: pad extents per part.
    box = {}
    for p in lines:
        if p[0] == 'P' and p[2] == '0' and p[3] == '12' and p[1] not in ('-', 'J0'):
            x0, y0 = T(float(p[5]), float(p[6])); x1, y1 = T(float(p[7]), float(p[8]))
            b = box.setdefault(p[1], [9e9, 9e9, -9e9, -9e9])
            b[0] = min(b[0], x0, x1); b[1] = min(b[1], y0, y1); b[2] = max(b[2], x0, x1); b[3] = max(b[3], y0, y1)
    for ref, b in box.items(): res['parts'].append([ref, *[rnd(v) for v in b]])
    xs = (0, 210000); ys = (0, 510000)
    a, b = T(xs[0], ys[0]), T(xs[1], ys[1])
    res['outline'] = [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]), rnd(0.5 / P)]
else:
    d = json.load(open(src))
    j1 = [h for h in d['holes'] if h['part'] == 'J1' and h.get('signal', '').startswith('D12')][0]
    X0, YB = j1['x'], 1.27
    T = lambda x, y: (rnd((x - X0) / P), rnd(-(y - YB) / P))
    pour = d['pour'][0]; net = pour['signal']; iso = pour['isolate'] / P
    res['pour'] = [{'rings': [[T(*v) for v in pour['pts']]], 'other': 0}]
    res['iso'] = rnd(iso)
    for s in d['copper']:
        a, b = T(s[0], s[1]), T(s[2], s[3])
        res['tracks'].append([*a, *b, rnd(s[4] / P), 0 if s[6] == net else 1])
    for v in d['vias']:
        x, y = T(v[0], v[1]); dia = v[3] or max(v[2] + 0.3, v[2] * 1.6)
        res['vias'].append([x, y, rnd(dia / 2 / P), rnd(v[2] / 2 / P), 0 if v[4] == net else 1])
    for part in d['parts']:
        if part['bottom']: continue
        for q in part['pads']:
            x, y = T(q['x'], q['y'])
            res['pads'].append([x, y, rnd(q['w'] / P), rnd(q['h'] / P), -q['rot'] % 360, 0 if q['signal'] == net else 1] + ([1] if part['package'].startswith(('FD', 'TP')) else []))  # fiducials, test points (round)
        if part['pads']:
            xs = []; ys = []
            for q in part['pads']:
                x, y = T(q['x'], q['y']); r = math.radians(q['rot']); w, h = q['w'] / P / 2, q['h'] / P / 2
                ex, ey = abs(w * math.cos(r)) + abs(h * math.sin(r)), abs(w * math.sin(r)) + abs(h * math.cos(r))
                xs += [x - ex, x + ex]; ys += [y - ey, y + ey]
            res['parts'].append([part['name'], rnd(min(xs)), rnd(min(ys)), rnd(max(xs)), rnd(max(ys)), part['package'], part['rot']])
        for s in part['place']:
            if s[0] == 'c': continue
            if not part['bottom']:
                a, b = T(s[0], s[1]), T(s[2], s[3]); res['silk'].append([*a, *b, rnd(max(s[4], 0.15) / P)])
    for h in d['holes']:
        x, y = T(h['x'], h['y'])
        res['holes'].append([x, y, rnd((h['d'] or h['drill'] * 1.8) / 2 / P), rnd(h['drill'] / 2 / P), 0 if h.get('signal') == net else 1, h['part']])
    for s in d['silk']:
        a, b = T(s[0], s[1]), T(s[2], s[3]); res['silk'].append([*a, *b, rnd(s[4] / P)])
    for t in d['texts']:
        x, y = T(t['x'], t['y']); rot = float(t['rot'].strip('MRS') or 0)
        res['texts'].append([t['s'], x, y, rnd(t['size'] / P), -rot % 360, {'center': 'middle', 'bottom-center': 'middle'}.get(t['align'], 'start')])
    xs = [v for s in d['outline'] for v in (s[0], s[2])]; ys = [v for s in d['outline'] for v in (s[1], s[3])]
    a, b = T(min(xs), min(ys)), T(max(xs), max(ys))
    res['outline'] = [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]), 0.05]
json.dump(res, open(out, 'w'))
print({k: (len(v) if isinstance(v, list) else v) for k, v in res.items()})
