import { STR, type Strings } from '@sequence/shared';
import { prefs } from './store.js';

/** Current-language string, falling back to English. */
export const t = <K extends keyof Strings>(k: K): Strings[K] => (STR[prefs.lang]?.[k] ?? STR.en[k]) as Strings[K];
