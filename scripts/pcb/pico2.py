# The Raspberry Pi Pico 2's top side from Raspberry Pi's 3D model (MIT licence): `python3 pico2.py rpi_pico2.step
# > ../../src/lib/parts/pcb-pico2.ts` (needs `pip install "cadquery-ocp<7.9"`). The model has the solder pads, holes,
# silkscreen and parts, each as solids, but no tracks under the solder mask.
# Out: part units (2.54 mm pitches, x along the pin rows, y down, first pin of the bottom row at 0, 0).
import json, sys
from OCP.Bnd import Bnd_Box
from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepTools import BRepTools, BRepTools_WireExplorer
from OCP.GCPnts import GCPnts_QuasiUniformDeflection
from OCP.GeomAbs import GeomAbs_Line, GeomAbs_Plane
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED, TopAbs_WIRE
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool

P = 2.54
TOP = 0.96  # the solder mask's surface, mm
T = lambda x, y: (round((24.13 - y) / P, 3), round((-x - 8.89) / P, 3))

def name(label):
    a = TDataStd_Name()
    return a.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), a) else ''

def simplify(pts, eps):
    """Drops points of a closed ring that lie within `eps` of the line through their neighbours (Douglas-Peucker)."""
    def dp(p):
        if len(p) < 3: return p
        (ax, ay), (bx, by) = p[0], p[-1]
        n = ((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5
        d = [abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / n if n else ((x - ax) ** 2 + (y - ay) ** 2) ** 0.5 for x, y in p]
        i = max(range(len(p)), key=d.__getitem__)
        return dp(p[:i + 1])[:-1] + dp(p[i:]) if d[i] > eps else [p[0], p[-1]]
    h = len(pts) // 2
    return dp(pts[:h + 1])[:-1] + dp(pts[h:] + pts[:1])[:-1]

def faces(shape, z0):
    """Flat faces that look up at a height above z0 (mm): each a list of rings."""
    out = []
    e = TopExp_Explorer(shape, TopAbs_FACE)
    while e.More():
        f = TopoDS.Face_s(e.Current()); e.Next()
        a = BRepAdaptor_Surface(f)
        if a.GetType() != GeomAbs_Plane: continue
        pl = a.Plane()
        if abs(pl.Axis().Direction().Z()) < 0.999 or pl.Location().Z() < z0: continue
        rings = []
        w = TopExp_Explorer(f, TopAbs_WIRE)
        while w.More():
            pts = []
            ex = BRepTools_WireExplorer(TopoDS.Wire_s(w.Current()), f); w.Next()
            while ex.More():
                ed = ex.Current(); ex.Next()
                c = BRepAdaptor_Curve(ed)
                if c.GetType() == GeomAbs_Line: us = [c.FirstParameter(), c.LastParameter()]
                else:
                    d = GCPnts_QuasiUniformDeflection(c, 0.01)
                    us = [d.Parameter(i) for i in range(1, d.NbPoints() + 1)]
                p = [T(c.Value(u).X(), c.Value(u).Y()) for u in us]
                if ed.Orientation() == TopAbs_REVERSED: p.reverse()
                pts += p[:-1]
            if len(pts) > 2: rings.append(simplify(pts, 0.004))
        out.append(rings)
    return out

doc = TDocStd_Document(TCollection_ExtendedString('pico2'))
reader = STEPCAFControl_Reader()
reader.SetNameMode(True)
reader.ReadFile(sys.argv[1])
reader.Transfer(doc)
st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
roots = TDF_LabelSequence()
st.GetFreeShapes(roots)
kids = TDF_LabelSequence()
st.GetComponents_s(roots.Value(1), kids)
gold, holes, silk, parts = [], [], [], []
for i in range(1, kids.Length() + 1):
    ref = TDF_Label()
    st.GetReferredShape_s(kids.Value(i), ref)
    shape = st.GetShape_s(ref).Moved(st.GetLocation_s(kids.Value(i)))
    n = name(ref)
    if n == 'rpi_pico2_pad': gold = faces(shape, 0.94)
    elif n == 'rpi_pico2_silkscreen': silk = faces(shape, 0.9)
    elif n == 'rpi_pico2_PCB': holes = faces(shape, 0.9)[0]
    elif n == 'rpi_pico2_soldermask': bare = faces(shape, 0.9)[0]
    else:
        box = Bnd_Box()
        BRepBndLib.AddOptimal_s(shape, box, False, False)
        x0, y0, z0, x1, y1, z1 = box.Get()
        a, b = T(x1, y1), T(x0, y0)
        kind = {'generic_capc': 'C', 'generic_resc': 'R'}.get(n[:12], '')
        # Turned parts (45°): their box is the turned one's; `turn` marks them.
        side = lambda v: min(abs(v - s) for s in (0.3, 0.5, 0.6, 1.0, 1.25, 2.0))
        turn = 1 if kind and side(x1 - x0) > 0.02 else 0
        parts.append([f'{kind}{len(parts) + 1}' if kind else n, *a, *b, round((z1 - TOP) / P, 3), turn])
size = lambda r: max(max(p[k] for p in r) - min(p[k] for p in r) for k in (0, 1))
edge = max(holes, key=size)
parts.sort(key=lambda p: p[0])
# Each pad is in the model more than once.
box = lambda r: [f(p[k] for p in r) for f in (min, max) for k in (0, 1)]
inside = lambda a, b: a[0] > b[0] - 0.01 and a[1] > b[1] - 0.01 and a[2] < b[2] + 0.01 and a[3] < b[3] + 0.01
gold.sort(key=lambda g: -size(g[0]))
gold = [g for i, g in enumerate(gold) if not any(inside(box(g[0]), box(h[0])) for h in gold[:i])]
js = lambda v: json.dumps(v, separators=(',', ':'))
print("""// The Raspberry Pi Pico 2's top side, generated by scripts/pcb/pico2.py from Raspberry Pi's 3D model of the board
// (RP-009061, "Pico 2 - 3D STEP", Copyright (c) 2025 Raspberry Pi Ltd, MIT licence): solder pads, holes, silkscreen
// and the place, size and height of each part. Do not edit by hand.
import type { Pcb } from './pcb';
""")
xs, ys = [p[0] for p in edge], [p[1] for p in edge]
print('export const PICO2_PCB: Pcb = {')
print(f'  outline: {js([min(xs), min(ys), max(xs), max(ys), 0.197])},')
print('  pour: [], tracks: [], vias: [], pads: [], holes: [], silk: [], texts: [],')
print(f'  edge: {js(edge)},')
print(f'  bare: {js([r for r in bare if size(r) < 3])},')
print(f'  gold: {js(gold)},')
print(f'  drills: {js([r for r in holes if r is not edge and size(r) > 0.15])},')
print(f'  print: {js(silk)},')
print(f'  parts: {js(parts)},')
print('};')
