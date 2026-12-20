import { prefs } from './store.js';

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

/** Escapes text for safe use inside HTML. Use for every name, chat line or other user text. */
export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** Waits for an animation step; nearly instant when animations are off. */
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, prefs.motion ? ms : Math.min(ms, 60)));
