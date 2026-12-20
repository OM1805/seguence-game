import { describe, expect, it } from 'vitest';
import { STR } from '../src/index.js';

describe('i18n', () => {
  for (const lang of ['hi', 'gu'] as const)
    it(`${lang} has every English key with the same shape`, () => {
      const en = STR.en as Record<string, unknown>, other = STR[lang] as Record<string, unknown>;
      expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) {
        expect(typeof other[k], k).toBe(typeof en[k]);
        if (Array.isArray(en[k])) expect((other[k] as unknown[]).length, k).toBe((en[k] as unknown[]).length);
        if (k === 'lg') expect(Object.keys(other[k] as object).sort()).toEqual(Object.keys(en[k] as object).sort());
      }
    });
});
