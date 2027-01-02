// Windows that pop up (part windows, Program, FPGA, pinout, dialogs): dragged by their title, they stick to the screen
// edges and to each other, the ones with a name join into one window with tabs when dropped on a title, and a button with
// `data-min` puts them away as small bars in the bottom right corner of the work area (`.stage`). Their edges resize them.

export type WindowOptions = {
  /** Names a window that may be joined with others; a window made again under the same name keeps its tab. */
  key?: string;
  /** Where it opens (the mouse that opened it); without it, where its style puts it. */
  at?: { x: number; y: number };
  /** It was joined with another window or minimized: it should stay open from now on. */
  onjoin?: () => void;
  /** Docked to a side of the board: for now not a window at all. */
  docked?: boolean;
};

type Win = { el: HTMLElement; opts: WindowOptions };
type Group = { keys: string[]; active: string };

/** The open windows that have a name, the last one on top. */
const wins = new Map<string, Win>();
let groups: Group[] = [];
/** Names of the minimized windows, the first one minimized first. */
const minimized = new Set<string>();
let dock: HTMLElement | undefined;

/** How much bigger than usual the interface is (see `html` in app.css): for what is sized in px. */
export const uiScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;

/** How near an edge pulls a window to it, px. */
const SNAP = 10;

const groupOf = (key?: string) => groups.find((g) => key !== undefined && g.keys.includes(key));
const clamp = (v: number, max: number) => Math.max(0, Math.min(v, max));

function place(el: HTMLElement, x: number, y: number) {
  Object.assign(el.style, { left: `${clamp(x, innerWidth - el.offsetWidth - 4)}px`, top: `${clamp(y, innerHeight - el.offsetHeight - 4)}px`, right: 'auto', bottom: 'auto', margin: '0' });
}

/** The windows that move with this one: its tabs, or itself. */
function together(win: Win): HTMLElement[] {
  const g = groupOf(win.opts.key);
  return g ? g.keys.flatMap((k) => wins.get(k)?.el ?? []) : [win.el];
}

/** Puts a window (and its tabs) on top of the others. */
export function raise(key: string) {
  const win = wins.get(key);
  if (!win) return;
  const g = groupOf(key);
  if (g) g.active = key;
  for (const k of g?.keys ?? [key]) minimized.delete(k);
  wins.delete(key);
  wins.set(key, win);
  refresh();
}

/** A window's name in its bar or tab: its title, without an id that only repeats it ("Raspberry Pi Pico pico"). */
function titleOf(key: string) {
  const text = wins.get(key)?.el.querySelector('header h2')?.textContent?.trim().replace(/\s+/g, ' ') ?? key;
  return text.replace(/ ([^\s\d]+)$/, (end, id: string) => (text.slice(0, -end.length).toLowerCase().includes(id.toLowerCase()) ? '' : end));
}

/** A window (with its tabs) becomes a bar in the dock; `raise` brings it back where it was. */
function minimize(win: Win) {
  const key = win.opts.key!;
  // Stays open while it is away (a click elsewhere closes a part window that is not pinned).
  win.opts.onjoin?.();
  for (const k of groupOf(key)?.keys ?? [key]) minimized.add(k);
  refresh();
}

/** One bar for every minimized window or group of tabs, side by side, so that they never cover each other. */
function bars() {
  const shown = new Map<string, string>();
  for (const key of minimized) {
    const g = groupOf(key);
    const top = g?.active ?? key;
    if (wins.has(top)) shown.set(top, titleOf(top) + (g ? ` +${g.keys.length - 1}` : ''));
  }
  if (!shown.size) return void dock?.remove();
  if (!dock) {
    dock = document.createElement('div');
    dock.className = 'win-dock';
  }
  if (!dock.isConnected) (document.querySelector('.stage') ?? document.body).append(dock);
  const now = JSON.stringify([...shown]);
  if (dock.dataset.now === now) return;
  dock.dataset.now = now;
  dock.replaceChildren(...[...shown].map(([key, name]) => {
    const b = document.createElement('button');
    b.textContent = b.title = name;
    b.onclick = () => raise(key);
    return b;
  }));
}

/** Stacking order, minimized windows, hidden tabs and the tab strips. */
function refresh() {
  [...wins.values()].forEach((w, i) => (w.el.style.zIndex = String(Math.max(14, 19 - (wins.size - 1 - i)))));
  for (const [key, { el }] of wins) {
    const g = groupOf(key);
    el.style.visibility = g && g.active !== key ? 'hidden' : '';
    el.style.display = minimized.has(key) ? 'none' : '';
    let strip = el.querySelector<HTMLElement>(':scope > .win-tabs');
    if (!g) {
      strip?.remove();
      continue;
    }
    if (!strip) {
      strip = document.createElement('div');
      strip.className = 'win-tabs';
      strip.setAttribute('role', 'tablist');
      el.prepend(strip);
    }
    const names = g.keys.map(titleOf);
    const now = JSON.stringify([g.keys, g.active === key, names]);
    if (strip.dataset.now === now) continue;
    strip.dataset.now = now;
    strip.replaceChildren(...g.keys.map((k, i) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(k === key));
      b.dataset.tab = k;
      b.textContent = b.title = names[i];
      b.onclick = () => raise(k);
      return b;
    }));
  }
  bars();
}

/** Takes a window out of its tabs; a group of one is no group. */
function leave(key: string) {
  const g = groupOf(key);
  if (!g) return;
  g.keys = g.keys.filter((k) => k !== key);
  if (g.active === key) g.active = g.keys[g.keys.length - 1];
  groups = groups.filter((o) => o.keys.length > 1);
}

/** The window whose title (or tabs) is under the mouse, to join with. */
function under(win: Win, x: number, y: number): Win | undefined {
  if (win.opts.key === undefined) return;
  const own = together(win);
  return [...wins.values()].reverse().find((w) => !own.includes(w.el) && w.el.style.visibility !== 'hidden' && w.el.style.display !== 'none'
    && [...w.el.querySelectorAll(':scope > header, :scope > .win-tabs')].some((h) => {
      const r = h.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }));
}

/** Puts a window that has just opened next to another one, or joins it with that as a tab. */
export function beside(key: string, other: string, tab: boolean) {
  const [win, onto] = [wins.get(key), wins.get(other)];
  if (!win || !onto) return;
  if (tab) return join(win, onto);
  const r = onto.el.getBoundingClientRect();
  const w = win.el.offsetWidth;
  const x = r.left >= w ? r.left - w : r.right + w <= innerWidth ? r.right : undefined;
  if (x === undefined) place(win.el, r.left - 32, r.top - 32);
  else place(win.el, x, r.top);
}

function join(win: Win, onto: Win) {
  const [a, b] = [win.opts.key!, onto.opts.key!];
  const moved = groupOf(a)?.keys ?? [a];
  const target = groupOf(b) ?? { keys: [b], active: b };
  groups = groups.filter((g) => g !== target && !g.keys.includes(a));
  groups.push({ keys: [...target.keys, ...moved], active: a });
  const at = onto.el.getBoundingClientRect();
  const joined = together(win);
  for (const el of joined) place(el, at.left, at.top);
  raise(a);
  for (const w of [win, onto]) w.opts.onjoin?.();
}

/** Moves (x, y) so that the window's sides meet the screen's or another window's, when they are close. */
function snap(el: HTMLElement, x: number, y: number, own: HTMLElement[]) {
  const [w, h] = [el.offsetWidth, el.offsetHeight];
  const others = [...wins.values()].filter((o) => !own.includes(o.el) && o.el.style.visibility !== 'hidden' && o.el.style.display !== 'none').map((o) => o.el.getBoundingClientRect());
  const near = (v: number, to: number[]) => to.find((t) => Math.abs(t - v) <= SNAP) ?? v;
  const beside = others.filter((r) => y < r.bottom + SNAP && y + h > r.top - SNAP);
  const above = others.filter((r) => x < r.right + SNAP && x + w > r.left - SNAP);
  return {
    x: near(x, [0, innerWidth - w - 4, ...beside.flatMap((r) => [r.right, r.left - w]), ...above.flatMap((r) => [r.left, r.right - w])]),
    y: near(y, [0, innerHeight - h - 4, ...above.flatMap((r) => [r.bottom, r.top - h]), ...beside.flatMap((r) => [r.top, r.bottom - h])]),
  };
}

/** How near its edge (inside) the mouse resizes a window, px. */
const GRIP = 6;

/** The edges under the mouse, as a compass point: '', 'n', 'se'… */
function edgeAt(el: HTMLElement, e: PointerEvent) {
  if (e.pointerType === 'touch') return ''; // a finger there scrolls
  const r = el.getBoundingClientRect();
  const [x, y] = [e.clientX - r.left, e.clientY - r.top];
  if (x < 0 || y < 0 || x > r.width || y > r.height) return '';
  return (y < GRIP ? 'n' : y > r.height - GRIP ? 's' : '') + (x < GRIP ? 'w' : x > r.width - GRIP ? 'e' : '');
}

/** Drags the edges `edge` of a window (its tabs take the same size) until the button is let go. */
function resize(win: Win, edge: string, e: PointerEvent) {
  const r = win.el.getBoundingClientRect();
  const move = (m: PointerEvent) => {
    const [dx, dy] = [m.clientX - e.clientX, m.clientY - e.clientY];
    let { left, top, right, bottom } = r;
    if (edge.includes('w')) left = clamp(left + dx, right - 220);
    if (edge.includes('e')) right = Math.max(left + 220, Math.min(right + dx, innerWidth));
    if (edge.includes('n')) top = clamp(top + dy, bottom - 140);
    if (edge.includes('s')) bottom = Math.max(top + 140, Math.min(bottom + dy, innerHeight));
    for (const el of together(win)) Object.assign(el.style, { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto', margin: '0', boxSizing: 'border-box', width: `${right - left}px`, height: `${bottom - top}px`, maxWidth: 'none', maxHeight: 'none', overflow: getComputedStyle(el).overflowY === 'visible' ? 'auto' : '' });
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
  return up;
}

/** The action of a window: `use:floating={{ key, at }}`. Its `header` is the handle. */
export function floating(el: HTMLElement, opts: WindowOptions = {}) {
  let live = opts.docked ? undefined : float(el, opts);
  /** Where it was as a window, and its size. */
  let was = '';
  return {
    update(next: WindowOptions = {}) {
      if (!next.docked) return live ? live.update(next) : (el.setAttribute('style', was), void (live = float(el, next)));
      if (!live) return;
      live.destroy();
      live = undefined;
      // What being a window put on it: its place and size, its tabs.
      el.classList.remove('floating');
      was = el.getAttribute('style') ?? '';
      el.removeAttribute('style');
      el.querySelector(':scope > .win-tabs')?.remove();
    },
    destroy: () => live?.destroy(),
  };
}

function float(el: HTMLElement, opts: WindowOptions) {
  const win: Win = { el, opts };
  const key = opts.key;
  el.classList.add('floating');
  if (opts.at) {
    place(el, opts.at.x + 8, opts.at.y + 8);
    // Not exactly on top of a window that is open there already.
    const others = [...wins.values()].filter((w) => w.el !== el && w.opts.key !== key && !w.el.hidden).map((w) => w.el.getBoundingClientRect()), hit = () => { const r = el.getBoundingClientRect(); return others.some((o) => o.width && Math.abs(o.left - r.left) < 20 && Math.abs(o.top - r.top) < 20); };
    for (let k = 0; k < 8 && hit(); k++) { const r = el.getBoundingClientRect(); place(el, r.left + 28, r.top + 28); }
  }
  if (key !== undefined) {
    wins.set(key, win);
    // Made again under the same name (a part window that was just pinned): the tabs' place holds.
    const mate = groupOf(key)?.keys.map((k) => wins.get(k)).find((w) => w && w !== win);
    if (mate) {
      const r = mate.el.getBoundingClientRect();
      place(el, r.left, r.top);
    }
    refresh();
  }

  let stop: (() => void) | undefined;
  function down(e: PointerEvent) {
    const target = e.target as Element;
    const tab = target.closest<HTMLElement>('[data-tab]')?.dataset.tab;
    if (key !== undefined && !tab) raise(key);
    if (e.button !== 0) return;
    const edge = edgeAt(el, e);
    if (edge) return e.preventDefault(), void (stop = resize(win, edge, e));
    if (!tab && (!target.closest('header, .win-tabs') || target.closest('button, select, input, textarea, a, label'))) return;
    // No text selection while dragging.
    e.preventDefault();
    let held = tab ? wins.get(tab)! : win;
    const r = el.getBoundingClientRect();
    const grab = { x: e.clientX - r.left, y: e.clientY - r.top };
    const from = { x: e.clientX, y: e.clientY };
    let moved = false;
    let over: Win | undefined;
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 4) return;
      // A tab pulled away leaves the others.
      if (!moved && tab) (leave(tab), raise(tab));
      moved = true;
      const own = together(held);
      const at = snap(held.el, m.clientX - grab.x, m.clientY - grab.y, own);
      for (const o of own) place(o, at.x, at.y);
      over?.el.classList.remove('join');
      over = under(held, m.clientX, m.clientY);
      over?.el.classList.add('join');
    };
    const up = (u: PointerEvent) => {
      stop?.();
      if (!moved) return void (tab && raise(tab));
      const onto = u.type === 'pointerup' ? under(held, u.clientX, u.clientY) : undefined;
      if (onto) join(held, onto);
    };
    stop = () => {
      over?.el.classList.remove('join');
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      stop = undefined;
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }
  el.addEventListener('pointerdown', down);
  const hover = (e: PointerEvent) => {
    const edge = edgeAt(el, e);
    el.style.cursor = edge && `${edge}-resize`;
  };
  el.addEventListener('pointermove', hover);
  const click = (e: MouseEvent) => key !== undefined && (e.target as Element).closest('[data-min]') && minimize(win);
  el.addEventListener('click', click);

  // A window that grows (the blocks editor) or a smaller screen: kept on it.
  const keep = () => {
    if (el.style.left && el.offsetWidth) place(el, parseFloat(el.style.left), parseFloat(el.style.top));
    if (key !== undefined) refresh();
  };
  const sizes = new ResizeObserver(keep);
  sizes.observe(el);
  addEventListener('resize', keep);

  return {
    update(next: WindowOptions = {}) {
      const at = win.opts.at;
      win.opts = next;
      if (next.at && (next.at.x !== at?.x || next.at.y !== at?.y)) place(el, next.at.x + 8, next.at.y + 8);
    },
    destroy() {
      stop?.();
      sizes.disconnect();
      removeEventListener('resize', keep);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', hover);
      el.removeEventListener('click', click);
      if (key === undefined || wins.get(key) !== win) return;
      wins.delete(key);
      // Not at once: the same window may be made again (pinning).
      queueMicrotask(() => (wins.has(key) || (minimized.delete(key), leave(key)), refresh()));
    },
  };
}
