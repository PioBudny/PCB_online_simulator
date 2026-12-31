# Writes a board's common JSON (common.py) as a TypeScript module for src/lib/parts/: python3 emit.py <json> <name> <header>.
import json, sys
src, name, header = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(src))
def num(v): return ('%.3f' % v).rstrip('0').rstrip('.').replace('-0.', '-.') if isinstance(v, float) else str(v)
def val(v):
    if isinstance(v, list): return '[' + ','.join(val(x) for x in v) + ']'
    if isinstance(v, str): return json.dumps(v)
    return num(v).replace('-.', '-0.') if num(v).startswith('-.') else num(v)
out = ['// ' + l for l in header.split('\n')]
out.append("import type { Pcb } from './pcb';")
out.append('')
out.append(f'export const {name}: Pcb = {{')
out.append(f"  outline: {val(d['outline'])},")
if 'iso' in d: out.append(f"  iso: {val(d['iso'])},")
# Pours drawn larger than the board (Eagle cuts them at its edge) are cut to the outline.
x0, y0, x1, y1 = d['outline'][:4]
cut = lambda ring: [[min(max(x, x0), x1), min(max(y, y0), y1)] for x, y in ring]
out.append('  pour: [' + ','.join(val([cut(r) for r in p['rings']]) for p in d['pour']) + '],')
for k in ('tracks', 'vias', 'pads', 'holes', 'silk', 'texts', 'parts'):
    rows = [r[:5] if k == 'holes' else r for r in d[k]]
    out.append(f'  {k}: [')
    line = '   '
    for r in rows:
        s = ' ' + val(r) + ','
        if len(line) + len(s) > 118: out.append(line); line = '   '
        line += s
    if line.strip(): out.append(line)
    out.append('  ],')
out.append('};')
print('\n'.join(out))
