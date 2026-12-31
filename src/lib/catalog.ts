// The components search: a part is found by its name, by words of its kind (in Polish and in the language of the
// interface) and by the part numbers of its models ("1N4148" → Diode › 1N4148). Each hit is a part type with the parameters to give it.
import { PARTS, VARIANTS } from './parts';
import type { Params, PartDef } from './parts/types';
import { FIDELITY } from './parts/models';
import { nameOf } from './parts/names';
import { tr } from './i18n';

export type Hit = {
  type: string;
  /** Parameters of the new part (its model). */
  params: Params;
  /** "Diode › 1N4148", or the part's name. */
  title: string;
  /** A few words about it. */
  about: string;
  def: PartDef;
};

/** Lower case without diacritics, so "dioda" finds "Dioda" and "zrodlo" finds "źródło". */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/’/g, "'");
/** Part numbers compare without spaces and dashes: "bc 547", "BC-547" and "bc547" are the same. */
const squash = (s: string) => fold(s).replace(/[\s-]+/g, '');

/** Words of the panel's groups, in Polish, so "półprzewodnik" lists the semiconductors. */
const GROUP_WORDS: Record<string, string[]> = {
  Sources: ['źródło', 'zasilanie', 'bateria', 'power'],
  Instruments: ['przyrząd', 'pomiar', 'miernik'],
  'Basic parts': ['pasywne', 'podstawowe', 'passive'],
  Semiconductors: ['półprzewodnik', 'semiconductor'],
  'Integrated circuits': ['układ scalony', 'scalak', 'IC', 'chip'],
  Digital: ['cyfrowy', 'logika', 'bramka', 'logic', 'gate'],
  Outputs: ['wyjście', 'output'],
  Tools: ['narzędzie'],
  Imported: ['zaimportowane', 'import'],
};

/** Polish (and other) words of parts that do not list their own. */
const WORDS: Record<string, string[]> = {
  battery: ['bateria', '9V'], cells: ['bateria', 'koszyk', 'ogniwo', 'AA', '18650'], psu: ['zasilacz', 'laboratoryjny'],
  generator: ['generator', 'funkcyjny', 'sygnał'], multimeter: ['multimetr', 'miernik', 'woltomierz', 'amperomierz'], scope: ['oscyloskop'],
  resistor: ['rezystor', 'opornik'], capacitor: ['kondensator', 'ceramiczny'], electrolytic: ['kondensator', 'elektrolityczny'],
  potentiometer: ['potencjometr', 'pokrętło'], ldr: ['fotorezystor', 'światło'], thermistor: ['termistor', 'temperatura'],
  led: ['dioda LED', 'dioda świecąca', 'światło'], rgbled: ['dioda LED', 'RGB', 'kolorowa'], seg7: ['wyświetlacz', 'siedmiosegmentowy'],
  button: ['przycisk', 'mikrostyk'], button2: ['przycisk'], switch: ['przełącznik', 'suwakowy'], reed: ['kontaktron', 'magnes'],
  dipswitch: ['przełącznik DIP'], relay: ['przekaźnik'], buzzer: ['brzęczyk', 'buzzer', 'dźwięk'], motor: ['silnik'],
  zener: ['dioda Zenera', 'stabilizacja'], ne555: ['timer', '555', 'generator'], lm311: ['komparator'],
  l7805: ['stabilizator', 'regulator napięcia', '5V'], clock: ['zegar', 'prostokąt'], logicprobe: ['sonda logiczna'],
  probe: ['sonda', 'pomiar napięcia'], label: ['etykieta', 'napis'],
};

const MCU = ['Mikrocontroller', 'microcontrôleur', 'microcontrolador', 'microcontrollore'];
/** Other names people use for a part than the one the interface gives it (lang/*.ts), in German, French, Spanish and Italian. */
const OTHER_NAMES: Record<string, string[]> = {
  battery: ['Blockbatterie', 'batterie', 'batería'], cells: ['batterie', 'batería', 'Akku'], psu: ['Netzteil', 'fuente', 'alimentation', 'alimentatore'],
  resistor: ['resistor', 'resistencia', 'résistance', 'resistenza'], electrolytic: ['Elko', 'condensateur chimique', 'capacitor electrolítico'], capacitor: ['Kerko', 'capacitor'],
  potentiometer: ['Poti', 'trimmer', 'Drehregler'], ldr: ['LDR', 'photorésistor', 'Lichtsensor', 'fotocélula'], thermistor: ['NTC', 'CTN', 'Temperatursensor'],
  led: ['Leuchtdiode', 'diode électroluminescente', 'DEL', 'diodo emisor de luz'], seg7: ['Siebensegment', 'afficheur', 'display', 'visualizador'],
  button: ['Drucktaster', 'Schalter', 'interrupteur', 'botón'], button2: ['Drucktaster', 'botón'], switch: ['Umschalter', 'commutateur', 'conmutador', 'interruttore'],
  reed: ['Reedkontakt', 'relais reed'], dipswitch: ['commutateur DIP', 'interruttore DIP'], buzzer: ['Piezo', 'ronfleur', 'buzzer'], motor: ['Elektromotor', 'moteur CC', 'motor CC'],
  zener: ['Zenerdiode'], opamp: ['OPV', 'amplificateur opérationnel', 'AOP'], lm358: ['OPV', 'amplificateur opérationnel', 'AOP'],
  l7805: ['Festspannungsregler', 'stabilizzatore'], lm317: ['stabilizzatore'], clock: ['Taktgeber'],
  nano: MCU, pico: MCU, pico2: MCU, nucleo: MCU,
  tinyfpga: ['logique programmable', 'lógica programable', 'logica programmabile', 'programmierbare Logik'],
};

/** Every part the search can find, with the model hits after their part. */
type Entry = Hit & { keys: string[]; numbers: string[]; name?: string };
function entries(): Entry[] {
  const out: Entry[] = [];
  for (const def of [...PARTS, ...VARIANTS]) {
    const keys = [def.name, ...(def.words ?? []), ...(WORDS[def.type] ?? []), ...(OTHER_NAMES[def.type] ?? []), def.group, tr(def.group), ...(GROUP_WORDS[def.group] ?? [])];
    const real = def.models?.filter((m) => m.id !== 'generic') ?? [];
    // A kind on the panel is a hit of its own (with its default model); a variant type only through its models.
    if (PARTS.includes(def)) out.push({ type: def.type, params: {}, title: nameOf(def), about: def.imported ? tr('imported part') : real.length ? `${real.map((m) => m.name).join(', ')}…` : '', def, keys, numbers: [] });
    for (const m of def.models ?? [])
      out.push({
        type: def.type, params: { model: m.id }, def,
        title: m.id === 'generic' ? `${nameOf(def)} › ${tr('Generic')}` : `${nameOf(def)} › ${m.name}`,
        about: `${tr(m.about)} · ${tr(FIDELITY[m.fidelity].label)}`,
        keys: m.id === 'generic' ? [...keys, 'generic', tr('Generic'), 'ogólny', 'idealny'] : keys,
        numbers: m.id === 'generic' ? [] : [m.name, ...(m.aka ?? [])],
        name: m.id === 'generic' ? '' : m.name,
      });
  }
  return out;
}

/** Hits for what was typed, best first: part numbers that start with it, then names and words that contain it. */
export function search(query: string, limit = 30): Hit[] {
  const q = fold(query.trim());
  if (!q) return [];
  const qs = squash(query);
  const words = q.split(/\s+/);
  const scored: [number, number, Hit][] = [];
  entries().forEach((e, k) => {
    let score = 0;
    const nums = e.numbers.map(squash);
    if (e.name && squash(e.name) === qs) score = 100;
    else if (nums.some((n) => n === qs)) score = 90;
    else if (nums.some((n) => n.startsWith(qs))) score = 80;
    else if (qs.length >= 3 && nums.some((n) => n.includes(qs))) score = 60;
    else {
      const text = fold(e.keys.join(' ') + ' ' + e.title);
      if (words.every((w) => text.includes(w))) score = e.keys.some((k) => fold(k) === q) ? 55 : fold(e.title).startsWith(q) || fold(e.def.name).startsWith(q) ? 50 : 30;
      // A word of the kind lists its part first, its models after it.
      if (score && e.numbers.length) score -= 5;
      // The kind itself, named in full, comes before models that only contain the word (LED before OLED modules).
      else if (score === 55) score = 85;
    }
    if (score) scored.push([score, k, { type: e.type, params: e.params, title: e.title, about: e.about, def: e.def }]);
  });
  return scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, limit).map(([, , h]) => h);
}
