// The parts of clipper-lib used here (the package has no types of its own).
declare module 'clipper-lib' {
  type IntPoint = { X: number; Y: number };
  type Path = IntPoint[];
  type Paths = Path[];
  type ExPolygon = { outer: Path; holes: Paths };
  class PolyTree {}
  class Clipper {
    AddPaths(paths: Paths, type: number, closed: boolean): boolean;
    AddPath(path: Path, type: number, closed: boolean): boolean;
    Execute(op: number, out: Paths | PolyTree, subject: number, clip: number): boolean;
    static CleanPolygons(p: Paths, distance: number): Paths;
  }
  class ClipperOffset {
    constructor(miterLimit?: number, arcTolerance?: number);
    AddPaths(paths: Paths, join: number, end: number): void;
    Execute(out: Paths, delta: number): void;
  }
  const PolyType: { ptSubject: number; ptClip: number };
  const ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number };
  const PolyFillType: { pftEvenOdd: number; pftNonZero: number };
  const JoinType: { jtMiter: number; jtRound: number; jtSquare: number };
  const EndType: { etClosedPolygon: number };
  const JS: { PolyTreeToExPolygons(t: PolyTree): ExPolygon[] };
  const lib: { PolyTree: typeof PolyTree; Clipper: typeof Clipper; ClipperOffset: typeof ClipperOffset; PolyType: typeof PolyType; ClipType: typeof ClipType; PolyFillType: typeof PolyFillType; JoinType: typeof JoinType; EndType: typeof EndType; JS: typeof JS };
  export default lib;
}
