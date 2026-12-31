// The language of the interface. The English text is the key: tr('Undo') or tr`Opened ${name}` gives the text from
// lang/<language>.ts (with {0}, {1}… where the values go), or the English one where there is no such text. The texts
// of a language are loaded when it is first chosen.
// Tables with texts (part names, settings, examples) stay in English; they are translated where they are shown.
// A word with two meanings gets a note after a bar, which is never shown: tr('Light|theme').
import { SvelteMap } from 'svelte/reactivity';

export type Lang = 'en' | 'pl' | 'de' | 'fr' | 'es' | 'it';
export const LANGS: [Lang, string][] = [['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano'], ['pl', 'Polski']];

type Texts = { texts: Record<string, string>; patterns: [string, string][] };
const LOAD: Record<Exclude<Lang, 'en'>, () => Promise<Texts>> = {
  pl: () => import('./lang/pl'),
  de: () => import('./lang/de'),
  fr: () => import('./lang/fr'),
  es: () => import('./lang/es'),
  it: () => import('./lang/it'),
};
/** The loaded languages: English text → text, undefined where there is none. */
const loaded = new Map<Lang, (key: string) => string | undefined>([['en', () => undefined]]);

// A map instead of $state: the end-to-end tests load this file without the Svelte compiler.
const state = new SvelteMap<'lang', Lang>([['lang', 'en']]);
export const lang = () => state.get('lang')!;

let wanted: Lang = 'en';
/** Switches the language, once its texts are loaded. When they cannot be (no internet), the language stays as it was. */
export async function setLang(l: Lang): Promise<void> {
  wanted = l;
  if (!loaded.has(l)) {
    try {
      loaded.set(l, translator(await LOAD[l as Exclude<Lang, 'en'>]()));
    } catch (e) {
      return console.warn(`The language ${l} could not be loaded.`, e);
    }
    // Another one was chosen meanwhile.
    if (wanted !== l) return;
  }
  state.set('lang', l);
}

/** The language of the visitor's browser (the first of theirs that is here), until they choose one in Options. */
export function browserLang(): Lang {
  const theirs = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  return theirs.map((t) => t.slice(0, 2).toLowerCase()).find((t): t is Lang => LANGS.some(([l]) => l === t)) ?? 'en';
}

function translator({ texts, patterns }: Texts): (key: string) => string | undefined {
  // Texts put together elsewhere ("pin 3: OUT (output)") are matched against the patterns, their pieces translated too.
  const compiled = patterns.map(([en, out]) => [new RegExp(`^${en.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d+\}/g, '([^]+?)')}$`), en.match(/\{\d+\}/g) ?? [], out] as const);
  const known = new Map<string, string | undefined>();
  return function find(key) {
    if (Object.hasOwn(texts, key)) return texts[key];
    if (known.has(key)) return known.get(key);
    let found: string | undefined;
    for (const [re, slots, out] of compiled) {
      const m = re.exec(key);
      if (!m) continue;
      found = slots.reduce((s, slot, k) => s.replaceAll(slot, () => find(m[k + 1]) ?? m[k + 1]), out);
      break;
    }
    if (known.size > 2000) known.clear();
    known.set(key, found);
    return found;
  };
}

/** The text in the chosen language. Reading it in a template or `$derived` updates it when the language changes. */
export function tr(text: string | TemplateStringsArray, ...values: unknown[]): string {
  const key = typeof text === 'string' ? text : text.reduce((all, s, k) => `${all}{${k - 1}}${s}`);
  const out = loaded.get(lang())!(key) ?? key.replace(/\|[a-z ]+$/, '');
  return values.length ? out.replace(/\{(\d+)\}/g, (_, k) => String(values[+k])) : out;
}
