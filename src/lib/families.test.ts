// Families of chips: one generic entry in the components panel, every chip and model of the kind in its Model list.
import { describe, expect, it } from 'vitest';
import { PART, PARTS } from './parts';
import { FAMILIES, choicesFor, familyOf, panelName } from './parts/families';

describe('families', () => {
  it('every type of a family is a known part, in one family only, and the panel shows the family once', () => {
    const all = FAMILIES.flatMap((f) => f.types);
    for (const t of all) expect(PART[t], t).toBeTruthy();
    expect(new Set(all).size).toBe(all.length);
    const shown = PARTS.map(panelName).filter(Boolean);
    expect(shown).toContain('NAND gate');
    expect(shown).not.toContain('CD4011 quad NAND gate');
    expect(panelName(PART.cd4011)).toBeNull();
    expect(familyOf('cd4011')?.name).toBe('NAND gate');
  });
  it('the Model list of a family has the models of all its chips: single and dual op-amps, 78xx and LM317', () => {
    const op = choicesFor('opamp', (t) => PART[t]).map((c) => c.name);
    expect(op).toEqual(expect.arrayContaining(['Generic', 'TL071', 'LM358', 'TL072', 'NE5532']));
    const reg = choicesFor('l7805', (t) => PART[t]);
    expect(reg.map((c) => c.name)).toEqual(expect.arrayContaining(['L7805', 'L7812', 'LM317']));
    expect(choicesFor('74hc00', (t) => PART[t])).toEqual(expect.arrayContaining([
      { type: '74hc00', model: '74HC00', name: '74HC00', group: PART['74hc00'].name },
      { type: '74hc00', model: '74LS00', name: '74LS00', group: PART['74hc00'].name },
      { type: 'cd4011', model: 'CD4011', name: 'CD4011', group: PART.cd4011.name },
    ]));
  });
  it('a 78xx regulator gives the voltage of its model', () => {
    for (const [model, v] of [['L7805', 5], ['L7812', 12]] as const) {
      expect(PART.l7805.sim({ model })[0].params.vout).toBe(v);
      expect(PART.l7805.label({ model })).toBe(model);
    }
  });
});
