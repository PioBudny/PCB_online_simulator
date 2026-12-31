# Reads an Eagle 7 board (XML) and writes the top side as JSON: outline, copper, vias, pads, silkscreen, parts.
import xml.etree.ElementTree as ET, json, math, sys
src, out = sys.argv[1], sys.argv[2]
r = ET.parse(src).getroot()
L = {l.get('number'): l.get('name') for l in r.iter('layer')}
b = r.find('.//board')
libs = {}
for lib in b.find('libraries'):
    for p in lib.iter('package'):
        libs[(lib.get('name'), p.get('name'))] = p
f = lambda e, k, d=0.0: float(e.get(k, d))
def rot(s):
    s = s or 'R0'
    m = 'M' in s
    a = float(s.replace('M', '').replace('S', '').replace('R', '') or 0)
    return m, a
def tf(x, y, ex, ey, m, a):
    if m: x = -x
    c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
    return ex + x * c - y * s, ey + x * s + y * c
sig = {}
for sg in b.find('signals'):
    for c in sg.iter('contactref'): sig[(c.get('element'), c.get('pad'))] = sg.get('name')
res = {'pour': []}
res.update({'outline': [], 'copper': [], 'vias': [], 'pads': [], 'holes': [], 'silk': [], 'texts': [], 'parts': []})
r3 = lambda v: round(v, 3)
for w in b.find('plain').iter('wire'):
    seg = [r3(f(w, 'x1')), r3(f(w, 'y1')), r3(f(w, 'x2')), r3(f(w, 'y2')), r3(f(w, 'width')), r3(f(w, 'curve'))]
    if L[w.get('layer')] == 'Dimension': res['outline'].append(seg)
    elif L[w.get('layer')] == 'tPlace': res['silk'].append(seg)
for t in b.find('plain').iter('text'):
    if L[t.get('layer')] in ('tPlace', 'Top'):
        res['texts'].append({'s': t.text, 'x': r3(f(t, 'x')), 'y': r3(f(t, 'y')), 'size': r3(f(t, 'size')), 'rot': t.get('rot', 'R0'), 'align': t.get('align', 'bottom-left')})
for s in b.find('signals'):
    for w in s.iter('wire'):
        if L[w.get('layer')] == 'Top':
            res['copper'].append([r3(f(w, 'x1')), r3(f(w, 'y1')), r3(f(w, 'x2')), r3(f(w, 'y2')), r3(f(w, 'width')), r3(f(w, 'curve')), s.get('name')])
    for v in s.iter('via'):
        res['vias'].append([r3(f(v, 'x')), r3(f(v, 'y')), r3(f(v, 'drill')), r3(f(v, 'diameter', 0)), s.get('name')])
    for pg in s.iter('polygon'):
        if L[pg.get('layer')] == 'Top':
            res['pour'].append({'signal': s.get('name'), 'isolate': f(pg, 'isolate'), 'pts': [[r3(f(v, 'x')), r3(f(v, 'y'))] for v in pg.iter('vertex')]})
for e in b.iter('element'):
    p = libs[(e.get('library'), e.get('package'))]
    m, a = rot(e.get('rot'))
    ex, ey = f(e, 'x'), f(e, 'y')
    part = {'name': e.get('name'), 'package': e.get('package'), 'value': e.get('value'), 'x': r3(ex), 'y': r3(ey), 'rot': a, 'bottom': m, 'pads': [], 'docu': [], 'place': []}
    for sm in p.iter('smd'):
        x, y = tf(f(sm, 'x'), f(sm, 'y'), ex, ey, m, a)
        _, pr = rot(sm.get('rot'))
        part['pads'].append({'x': r3(x), 'y': r3(y), 'w': r3(f(sm, 'dx')), 'h': r3(f(sm, 'dy')), 'rot': (pr + a) % 360, 'name': sm.get('name'), 'signal': sig.get((e.get('name'), sm.get('name')))})
    for pd in p.iter('pad'):
        x, y = tf(f(pd, 'x'), f(pd, 'y'), ex, ey, m, a)
        res['holes'].append({'x': r3(x), 'y': r3(y), 'drill': r3(f(pd, 'drill')), 'd': r3(f(pd, 'diameter', 0)), 'shape': pd.get('shape', 'round'), 'part': e.get('name'), 'name': pd.get('name'), 'signal': sig.get((e.get('name'), pd.get('name')))})
    for h in p.iter('hole'):
        x, y = tf(f(h, 'x'), f(h, 'y'), ex, ey, m, a)
        res['holes'].append({'x': r3(x), 'y': r3(y), 'drill': r3(f(h, 'drill')), 'd': 0, 'shape': 'hole', 'part': e.get('name')})
    for w in p.iter('wire'):
        ln = L[w.get('layer')]
        x1, y1 = tf(f(w, 'x1'), f(w, 'y1'), ex, ey, m, a)
        x2, y2 = tf(f(w, 'x2'), f(w, 'y2'), ex, ey, m, a)
        seg = [r3(x1), r3(y1), r3(x2), r3(y2), r3(f(w, 'width')), r3(f(w, 'curve') * (-1 if m else 1))]
        if ln in ('tDocu', 'bDocu'): part['docu'].append(seg)
        if ln in ('tPlace', 'bPlace'): part['place'].append(seg)
    for c in p.iter('circle'):
        if L[c.get('layer')] in ('tPlace', 'bPlace'):
            x, y = tf(f(c, 'x'), f(c, 'y'), ex, ey, m, a)
            part['place'].append(['c', r3(x), r3(y), r3(f(c, 'radius')), r3(f(c, 'width'))])
    for rc in p.iter('rectangle'):
        if L[rc.get('layer')] in ('tDocu', 'tPlace', 'bDocu', 'bPlace'):
            pts = [tf(f(rc, 'x1'), f(rc, 'y1'), ex, ey, m, a), tf(f(rc, 'x2'), f(rc, 'y2'), ex, ey, m, a)]
            part['docu'].append(['r', r3(pts[0][0]), r3(pts[0][1]), r3(pts[1][0]), r3(pts[1][1])])
    res['parts'].append(part)
json.dump(res, open(out, 'w'))
print({k: len(v) for k, v in res.items()})
