/** Nickname and room-name checks. Text is stored plain and escaped by clients when shown. */
import { NAME_MAX, NAME_MIN } from '@sequence/shared';

// A short starter list; extend as needed. Matched on letters only, so "b.a.d" still matches "bad".
const BLOCKED = ['fuck', 'shit', 'bitch', 'cunt', 'nigger', 'faggot', 'whore', 'slut', 'rape', 'nazi', 'chutiya', 'madarchod', 'bhenchod', 'behenchod', 'gandu', 'randi'];

/** Collapses whitespace, removes control and zero-width characters, trims. */
export function cleanText(s: string): string {
  return s.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
}

export function isProfane(s: string): boolean {
  const letters = s.toLowerCase().replace(/[^\p{L}]/gu, '');
  return BLOCKED.some((w) => letters.includes(w));
}

/** Hides blocked words in chat: any word containing one becomes asterisks. */
export function censor(s: string): string {
  return s.replace(/\S+/g, (w) => (isProfane(w) ? '*'.repeat(Math.min(8, [...w].length)) : w));
}

/** Returns the cleaned nickname, or null if it isn't allowed. */
export function checkName(raw: string): string | null {
  const name = cleanText(raw);
  const len = [...name].length;
  if (len < NAME_MIN || len > NAME_MAX || isProfane(name)) return null;
  return name;
}
