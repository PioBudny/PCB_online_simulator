// Backgrounds of the breadboard views (Options → Appearance): what the board lies on in 2D and 3D.

export type BackdropId = 'plain' | 'esd' | 'wood' | 'workshop' | 'paper';

/** The desk's pattern in 3D (see paintDesk). */
export type DeskPattern = 'none' | 'esd' | 'wood' | 'mat' | 'paper';

export type Backdrop = {
  id: BackdropId;
  label: string;
  /** 2D: CSS background of the stage behind the board, light and dark theme. */
  stage: [light: string, dark: string];
  /** 3D: color of the space round the desk, light and dark theme. */
  sky: [light: string, dark: string];
  /** 3D: desk color (a texture is multiplied by it), light and dark theme. */
  desk: [light: string, dark: string];
  pattern: DeskPattern;
  /** 3D: millimetres covered by one repeat of the pattern. */
  tile: number;
};

/** Lines every `px` pixels (a squared grid), in CSS. */
const grid = (color: string, px: number) =>
  `linear-gradient(${color} 1px, transparent 1px) 0 0 / ${px}px ${px}px, linear-gradient(90deg, ${color} 1px, transparent 1px) 0 0 / ${px}px ${px}px`;

export const BACKDROPS: Backdrop[] = [
  {
    id: 'plain',
    label: 'Plain',
    stage: ['var(--stage)', 'var(--stage)'],
    sky: ['#e9e7e3', '#16181c'],
    desk: ['#8f9ca3', '#30363d'],
    pattern: 'none',
    tile: 100,
  },
  {
    id: 'esd',
    label: 'Blue ESD mat',
    stage: [
      `radial-gradient(#ffffff40 1.2px, transparent 1.6px) 0 0 / 24px 24px, #5f86a8`,
      `radial-gradient(#ffffff26 1.2px, transparent 1.6px) 0 0 / 24px 24px, #22323f`,
    ],
    sky: ['#dfe4e8', '#121518'],
    desk: ['#ffffff', '#6d7378'],
    pattern: 'esd',
    tile: 40,
  },
  {
    id: 'wood',
    label: 'Wooden desk',
    stage: [
      `repeating-linear-gradient(91deg, #0000 0 18px, #6b3f1a14 18px 21px, #0000 21px 47px, #6b3f1a1f 47px 49px), linear-gradient(#c8955f, #b98450)`,
      `repeating-linear-gradient(91deg, #0000 0 18px, #0000002e 18px 21px, #0000 21px 47px, #00000038 47px 49px), linear-gradient(#4a3322, #3e2a1b)`,
    ],
    sky: ['#ece4d8', '#17130f'],
    desk: ['#ffffff', '#5b5550'],
    pattern: 'wood',
    tile: 300,
  },
  {
    id: 'workshop',
    label: 'Workshop (cutting mat)',
    stage: [
      `${grid('#ffffff2e', 40)}, ${grid('#ffffff14', 8)}, #2f6b4f`,
      `${grid('#ffffff1f', 40)}, ${grid('#ffffff0d', 8)}, #183528`,
    ],
    sky: ['#c9ccc8', '#101312'],
    desk: ['#ffffff', '#5e6461'],
    pattern: 'mat',
    tile: 50,
  },
  {
    id: 'paper',
    label: 'Graph paper',
    stage: [
      `${grid('#4a7fc240', 40)}, ${grid('#4a7fc21c', 8)}, #fbfcf7`,
      `${grid('#6fa0e033', 40)}, ${grid('#6fa0e014', 8)}, #1d2126`,
    ],
    sky: ['#e3e6ea', '#131518'],
    desk: ['#ffffff', '#4c5057'],
    pattern: 'paper',
    tile: 50,
  },
];

export const backdrop = (id: string): Backdrop => BACKDROPS.find((b) => b.id === id) ?? BACKDROPS[0];

/** Draws one repeat of a desk pattern on a square canvas (the 3D desk's texture). */
export function paintDesk(g: CanvasRenderingContext2D, pattern: DeskPattern, size: number) {
  const line = (x0: number, y0: number, x1: number, y1: number) => (g.beginPath(), g.moveTo(x0, y0), g.lineTo(x1, y1), g.stroke());
  const lines = (n: number, color: string, width: number) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    for (let k = 0; k < n; k++) {
      const p = (k * size) / n + width / 2;
      line(p, 0, p, size), line(0, p, size, p);
    }
  };
  switch (pattern) {
    case 'none':
      g.fillStyle = '#fff';
      g.fillRect(0, 0, size, size);
      break;
    case 'esd': {
      // Static-dissipative mat: blue with a fine grid of conductive dots.
      g.fillStyle = '#5f86a8';
      g.fillRect(0, 0, size, size);
      g.fillStyle = '#ffffff38';
      const n = 8;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) g.beginPath(), g.arc(((i + 0.5) * size) / n, ((j + 0.5) * size) / n, size / 110, 0, 2 * Math.PI), g.fill();
      break;
    }
    case 'wood': {
      // Planks along x: grain lines that wander a little, a darker gap between planks.
      g.fillStyle = '#c48f58';
      g.fillRect(0, 0, size, size);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let k = 0; k < 90; k++) {
        const y = rnd() * size;
        const a = 2 + rnd() * 6;
        g.strokeStyle = rnd() < 0.5 ? '#7a4a2226' : '#e8b98014';
        g.lineWidth = 1 + rnd() * 3;
        g.beginPath();
        for (let x = 0; x <= size; x += size / 32) g.lineTo(x, y + a * Math.sin((x / size) * 2 * Math.PI * 2 + k));
        g.stroke();
      }
      g.strokeStyle = '#4a2c1488';
      g.lineWidth = 3;
      for (const y of [0, size / 3, (2 * size) / 3]) line(0, y + 1.5, size, y + 1.5);
      break;
    }
    case 'mat':
      // Self-healing cutting mat: green, a line every 5 mm and a stronger one every 10 mm (tile = 50 mm).
      g.fillStyle = '#2f6b4f';
      g.fillRect(0, 0, size, size);
      lines(10, '#ffffff22', 1.5);
      lines(5, '#ffffff4d', 2.5);
      break;
    case 'paper':
      g.fillStyle = '#fbfcf7';
      g.fillRect(0, 0, size, size);
      lines(10, '#4a7fc230', 1.5);
      lines(5, '#4a7fc270', 2.5);
      break;
  }
}
