import { describe, expect, it, beforeEach } from 'vitest';
import { BACKDROPS, backdrop } from './backdrops';
import { DEFAULTS, loadSettings } from './settings';

describe('backgrounds', () => {
  it('have unique ids and a look for both themes', () => {
    expect(new Set(BACKDROPS.map((b) => b.id)).size).toBe(BACKDROPS.length);
    for (const b of BACKDROPS) {
      for (const pair of [b.stage, b.sky, b.desk]) expect(pair).toHaveLength(2);
      expect(b.tile).toBeGreaterThan(0);
    }
  });
  it('an unknown id falls back to the plain one', () => {
    expect(backdrop('nope').id).toBe('plain');
    expect(backdrop('wood').id).toBe('wood');
  });
});

describe('background setting', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    globalThis.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as Storage;
  });
  it('is plain by default and survives a reload', () => {
    expect(loadSettings().backdrop).toBe(DEFAULTS.backdrop);
    store.set('breadboard-settings', JSON.stringify({ backdrop: 'workshop' }));
    expect(loadSettings().backdrop).toBe('workshop');
  });
  it('an unknown saved background (removed in a newer version) gives the default', () => {
    store.set('breadboard-settings', JSON.stringify({ backdrop: 'moon' }));
    expect(loadSettings().backdrop).toBe('plain');
  });
});
