/** The opening animation: plays once per page load, any tap or key skips it. */
import { CardArt } from './cardart.js';
import { $ } from './dom.js';
import { t } from './i18n.js';
import { prefs } from './store.js';

const LENGTH_MS = 2300;

export function runSplash(): void {
  const el = $('splash');
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!prefs.motion || reduced) return el.remove();
  $('spCoin').innerHTML = CardArt.coin(prefs.coin);
  $('spSkip').textContent = t('skip');
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    removeEventListener('keydown', end);
    el.classList.add('out');
    setTimeout(() => el.remove(), 480);
  };
  el.addEventListener('click', end);
  addEventListener('keydown', end);
  setTimeout(end, LENGTH_MS);
}
