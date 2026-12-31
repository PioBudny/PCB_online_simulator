// Names of parts and pins as they are shown: in the language of the interface. An imported part keeps the names its
// file gives it.
import { tr } from '../i18n';
import type { PartDef } from './types';

export const nameOf = (def: Pick<PartDef, 'name' | 'imported'>) => (def.imported ? def.name : tr(def.name));
/** The name, or what the pin does (`key`). */
export const pinText = (def: Pick<PartDef, 'imported'>, text = '') => (def.imported ? text : tr(text));
