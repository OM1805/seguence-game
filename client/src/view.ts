/**
 * The game screen: board, fanned hand, players/scores/log panels, sequence
 * lines, menus and sheets. Renders from the current Controller's state.
 */
import { LAYOUT, canPass, isDead, isOneEyed, isRed, isTwoEyed, targets, type Card, type PublicState } from '@sequence/shared';
import { CardArt } from './cardart.js';
import { $, esc } from './dom.js';
import { t } from './i18n.js';
import { IC } from './icons.js';
import { TEAMHEX, logText, teamName, teamed, type Controller } from './session.js';
import { sfx } from './sound.js';
import { BOARDS, COIN_STYLES, prefs, resetScores, savePrefs, scores } from './store.js';

export const ui = {
  sel: null as number | null,
  hover: null as number | null,
  /** Index of a just-drawn card to animate in, or -1. */
  newCard: -1,
  leaveArm: false,
  drawer: false,
};

let ctl: Controller | null = null;
export const current = (): Controller | null => ctl;
export function setController(c: Controller | null): void {
  ctl?.dispose();
  ctl = c;
  ui.sel = ui.hover = null;
  ui.newCard = -1;
  handKey = '';
}

/** Navigation provided by main.ts. */
export const nav = {
  lobby: (): void => {},
  again: (): void => {},
  rules: (): void => openRules(),
  tutorial: (): void => {},
  quickPlay: (): void => {},
  home: (): void => {},
  /** A setting changed: screens outside the game redraw their text. */
  prefsChanged: (): void => {},
  /** The players/chat drawer opened. */
  drawerOpened: (): void => {},
};

/* ---------------- static text ---------------- */

export function applyStatic(): void {
  document.documentElement.lang = prefs.lang;
  document.body.classList.toggle('nomotion', !prefs.motion);
  document.documentElement.dataset.board = BOARDS.includes(prefs.board) ? prefs.board : 'wood';
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((el) => {
    const v = t(el.dataset.t as Parameters<typeof t>[0]);
    if (typeof v === 'string') el.textContent = v;
  });
  for (const id of ['soundBtn']) {
    const b = $(id);
    b.innerHTML = prefs.sound ? IC.soundOn : IC.soundOff;
    b.setAttribute('aria-label', prefs.sound ? t('soundOn') : t('soundOff'));
  }
  $('menuBtn').innerHTML = IC.menu;
  $('menuBtn').setAttribute('aria-label', t('menu'));
  $('infoBtn').innerHTML = IC.info;
  $('chatBtn').insertAdjacentHTML('afterbegin', $('chatBtn').querySelector('svg') ? '' : IC.chat);
  $('reactBtn').innerHTML = IC.smile;
  $('reactBtn').setAttribute('aria-label', t('reactions'));
  $('infoBtn').setAttribute('aria-label', t('info'));
  $('lockIc').innerHTML = IC.lock;
  $('lobSettings').setAttribute('aria-label', t('settings'));
}

export function toggleSound(): void {
  prefs.sound = !prefs.sound;
  savePrefs();
  applyStatic();
  sfx('tap');
}

/* ---------------- board ---------------- */

let drawnLines = new Set<string>();

export type Screen = 'home' | 'lobby' | 'online' | 'game';
/** Shows one full-page screen and hides the others. */
export function showScreen(s: Screen): void {
  for (const id of ['home', 'lobby', 'online', 'game'] as const) $(id).classList.toggle('on', id === s);
  if (s !== 'game') $('curtain').hidden = true;
  applyStatic();
}

export function showGame(): void {
  showScreen('game');
  layout();
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** A short message at the top of the screen, read out by screen readers. */
export function toast(msg: string): void {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
}

export function buildBoard(): void {
  let h = '';
  for (let i = 0; i < 100; i++) {
    const c = LAYOUT[i];
    h += c === 'FREE'
      ? `<button class="cell corner" data-cell="${i}" tabindex="-1" aria-label="Free corner">${CardArt.coin(prefs.coin)}</button>`
      : `<button class="cell${isRed(c) ? ' r' : ''}" data-cell="${i}" tabindex="-1" aria-label="${c}">${CardArt.svg(c, 'cell')}<span class="cross">${IC.cross}</span></button>`;
  }
  $('board').innerHTML = h;
  $('lines').innerHTML = '';
  drawnLines = new Set();
  update();
}

/** Width of the hand area and the window height, measured on resize (reading them forces a full layout). */
let fanW = 0, viewH = 0;

export function layout(): void {
  if (!$('game').classList.contains('on')) return;
  const st = $('stage'), w = st.clientWidth - 16, h = st.clientHeight - 16;
  const bs = Math.max(240, Math.floor(Math.min(w, h)));
  setRootVar('--bs', bs + 'px');
  fanW = $('fan').clientWidth;
  viewH = innerHeight;
  if (ctl) {
    positionFan();
    redrawLines(false);
  }
}

/** A board space element. */
export const boardCell = (i: number): Element | undefined => $('board').children[i];

/* ---------------- full update ---------------- */

export function update(): void {
  if (!ctl) return;
  const v = ctl.view, p = v.players[v.turn], mine = ctl.canAct(), hand = ctl.visibleHand();
  const fIdx = mine && !v.mustDraw ? (ui.sel ?? ui.hover) : null;
  const fCard = fIdx !== null ? hand[fIdx] : null;
  const hint = ctl.hint?.() ?? null;
  const allowed = (cells: number[]) => (hint?.cells ? cells.filter((c) => hint.cells!.includes(c)) : cells);
  const tgt = fCard ? new Set(allowed(targets(v, fCard, p.team))) : new Set<number>();
  const rm = !!fCard && isOneEyed(fCard);

  const board = $('board');
  board.classList.toggle('sel', !!fCard && tgt.size > 0);
  board.querySelectorAll<HTMLElement>('.cell').forEach((el) => {
    const i = +el.dataset.cell!, o = v.owner[i], isT = tgt.has(i);
    el.classList.toggle('tg', isT);
    el.classList.toggle('rm', isT && rm);
    if (el.tabIndex !== (isT ? 0 : -1)) el.tabIndex = isT ? 0 : -1;
    el.classList.toggle('lk', v.locked[i]);
    el.classList.toggle('hint', !fCard && !!hint?.cells?.includes(i));
    el.classList.toggle('last', !!(v.lastMove && v.lastMove.cell === i && !v.lastMove.removed));
    const chip = el.querySelector<HTMLElement>('.chip:not(.pop)');
    const have = chip ? +chip.dataset.o! : null;
    if (o !== have) {
      if (chip) {
        chip.classList.add('pop');
        chip.addEventListener('animationend', () => chip.remove(), { once: true });
        if (!prefs.motion) chip.remove();
      }
      if (o !== null) {
        const c = document.createElement('span');
        c.className = 'chip' + (el.dataset.fresh ? ' drop' : '');
        c.dataset.o = String(o);
        c.style.setProperty('--c', TEAMHEX[o]);
        el.appendChild(c);
      }
    }
    delete el.dataset.fresh;
    const label = (LAYOUT[i] === 'FREE' ? 'Free corner' : LAYOUT[i]) + (o !== null ? ', ' + t('color')[o] : '');
    if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
  });

  const result = v.over ? (v.winner === null ? t('drawn') : t('wins')(teamName(v, v.winner))) : '';
  $('turnDot').style.background = v.over && v.winner === null ? 'var(--gold)' : TEAMHEX[v.over ? v.winner! : p.team];
  $('turnName').textContent = v.over ? result : p.name + (teamed(v) ? ` · ${t('color')[p.team]}` : '');
  $('scorePills').innerHTML = v.teams
    .map((tm, i) => `<span class="spill" title="${esc(teamName(v, i))}"><span class="dot" style="background:${TEAMHEX[i]}"></span><span class="stars">${'★'.repeat(tm.seqs.length)}${'☆'.repeat(Math.max(0, v.need - tm.seqs.length))}</span></span>`)
    .join('');
  renderStrip(v);

  let st: string, acts = '';
  if (v.over) st = result;
  else if (ctl.cpu[v.turn]) st = t('thinking')(p.name);
  else if (ctl.visibleSeat() !== v.turn) st = t('waiting')(p.name);
  else if (v.mustDraw) st = t('drawTxt');
  else if (!mine && ctl.hint) st = '';
  else if (ui.sel === null) st = t('pick')(p.name);
  else if (rm) st = t('removeTxt');
  else if (tgt.size === 0) st = t('deadTxt');
  else st = t('place');
  if (mine && ui.sel !== null && isDead(v, hand[ui.sel], p.team) && !v.deadUsed) acts += `<button class="btn warn" id="deadBtn">${t('swap')}</button>`;
  if (mine && canPass(v, hand, p.team)) acts += `<button class="btn" id="passBtn">${t('passBtn')}</button>`;
  $('status').innerHTML = `<span>${esc(st)}</span>${acts ? `<span class="acts">${acts}</span>` : ''}`;
  document.getElementById('deadBtn')?.addEventListener('click', onDead);
  document.getElementById('passBtn')?.addEventListener('click', () => {
    sfx('tap');
    ctl?.pass();
  });
  renderHand();
  renderSides();
  renderPiles();
  if (ui.drawer) $('drawerBody').innerHTML = sidesHTML(v);
}

function onDead(): void {
  if (!ctl || ui.sel === null || ctl.view.deadUsed || ctl.view.mustDraw) return;
  const hi = ui.sel;
  ui.sel = null;
  ctl.swapDead(hi);
}

/* ---------------- hand ---------------- */

function handCard(v: PublicState, c: Card, i: number, s: { sel: boolean; dead: boolean; disabled: boolean; hint?: boolean; deal?: boolean }): string {
  let tag = '';
  if (isTwoEyed(c)) tag = `<span class="tag w">${t('wild')}</span>`;
  if (isOneEyed(c)) tag = `<span class="tag x">${t('remove')}</span>`;
  if (s.dead) tag = `<span class="tag d">${t('dead')}</span>`;
  return `<button class="hc${isRed(c) ? ' r' : ''}${s.sel ? ' on' : ''}${s.dead ? ' dead' : ''}${s.hint ? ' hint' : ''}${s.deal ? ' deal' : ''}" data-h="${i}" ${s.disabled ? 'disabled' : ''}
    aria-pressed="${s.sel}" aria-label="${c}${s.dead ? ' (' + t('dead') + ')' : ''}">${CardArt.svg(c, 'hand')}${tag}</button>`;
}

let handKey = '';
function renderHand(): void {
  if (!ctl) return;
  const v = ctl.view, fan = $('fan'), o = ctl.visibleSeat(), mine = ctl.canAct(), hand = ctl.visibleHand();
  if (o < 0) {
    handKey = '';
    const p = v.players[v.turn];
    fan.innerHTML = v.over ? '' : `<div class="hidehand note">${ctl.cpu[v.turn] ? esc(t('thinking')(p.name)) : ''}</div>`;
    return;
  }
  const team = v.players[o].team;
  const hint = ctl.hint?.() ?? null;
  const usable = (i: number) => mine && !v.mustDraw && (hint?.card == null || hint.card === i);
  const state = (c: Card, i: number) => ({
    sel: mine && ui.sel === i,
    dead: o === v.turn && !v.over && isDead(v, c, team),
    disabled: !usable(i),
    hint: usable(i) && hint?.card === i && ui.sel !== i,
  });
  const key = o + '|' + hand.join(',') + '|' + prefs.lang;
  if (key !== handKey || ui.newCard >= 0) {
    handKey = key;
    fan.innerHTML = hand.map((c, i) => handCard(v, c, i, { ...state(c, i), deal: i === ui.newCard })).join('');
    ui.newCard = -1;
    positionFan();
    return;
  }
  // Same cards: update state in place so hover and animations stay stable.
  fan.querySelectorAll<HTMLButtonElement>('.hc').forEach((el, i) => {
    const c = hand[i], s = state(c, i);
    el.classList.toggle('on', s.sel);
    el.classList.toggle('hint', !!s.hint);
    el.setAttribute('aria-pressed', String(s.sel));
    el.disabled = s.disabled;
    if (el.classList.contains('dead') !== s.dead) el.outerHTML = handCard(v, c, i, s);
  });
  positionFan();
}

/** Sets a page-wide size only when it changes: every change restyles the whole page, which is slow on phones. */
const rootVars = new Map<string, string>();
function setRootVar(name: string, value: string): void {
  if (rootVars.get(name) === value) return;
  rootVars.set(name, value);
  document.documentElement.style.setProperty(name, value);
}

function positionFan(): void {
  const cards = [...$('fan').querySelectorAll<HTMLElement>('.hc')], n = cards.length;
  if (!n) return;
  // The width is measured on resize (layout()); reading it here would force a slow full-page layout on every move.
  if (!fanW) {
    fanW = $('fan').clientWidth;
    viewH = innerHeight;
  }
  const fw = fanW || Math.min(innerWidth - 20, 720);
  const cw = Math.round(Math.max(50, Math.min(viewH < 700 ? 64 : 84, fw / (Math.max(n, 5) * 0.62 + 0.6))));
  setRootVar('--cw', cw + 'px');
  const spread = Math.min(22, n * 3.2);
  const step = n > 1 ? Math.min(cw * 0.8, (fw - cw * 1.9) / (n - 1)) : 0;
  cards.forEach((el, i) => {
    const k = n === 1 ? 0 : i / (n - 1) - 0.5;
    el.style.setProperty('--x', ((i - (n - 1) / 2) * step).toFixed(1) + 'px');
    el.style.setProperty('--r', (k * spread).toFixed(1) + 'deg');
    el.style.setProperty('--y', (k * k * 4 * cw * 0.12).toFixed(1) + 'px');
    // The selected or hinted card sits on top so all of it can be seen and tapped.
    el.style.zIndex = String(el.classList.contains('on') || el.classList.contains('hint') ? 30 : i + 1);
  });
}

export function dealIn(): void {
  if (!prefs.motion) return;
  $('fan').querySelectorAll<HTMLElement>('.hc').forEach((el, i) => {
    el.style.animationDelay = i * 45 + 'ms';
    el.classList.add('deal');
  });
}

/* ---------------- draw and discard piles ---------------- */

/** Stable pseudo-random jitter so the face-up pile looks messy but doesn't jump between renders. */
const messy = (i: number) => {
  const r = Math.sin(i * 12.9898) * 43758.5453;
  return r - Math.floor(r);
};

/** Marks the next discard render to animate its top card landing. */
export const landDiscard = (): void => void ($('discPile').dataset.land = '1');

function renderPiles(): void {
  if (!ctl) return;
  const v = ctl.view, dp = $<HTMLButtonElement>('drawPile'), dc = $('discPile'), n = v.deckCount, m = v.discardCount;
  const ready = !!v.mustDraw && ctl.canAct();
  const key = n + '|' + (ready ? 1 : 0) + '|' + prefs.lang;
  if (dp.dataset.k !== key) {
    dp.dataset.k = key;
    const layers = Math.min(4, Math.ceil(n / 12));
    dp.innerHTML =
      (n
        ? Array.from({ length: layers }, (_, i) => `<span class="pc${i === layers - 1 ? ' top' : ''}" style="transform:translate(${-i * 1.5}px,${-i * 1.5}px)">${CardArt.back()}</span>`).join('')
        : '<span class="pc empty"></span>') + `<span class="cnt">${esc(t('deckLeft')(n))}</span>`;
    dp.setAttribute('aria-label', t('drawAria')(n));
  }
  dp.classList.toggle('ready', ready);
  dp.disabled = !ready;
  const top = v.discardTop, dkey = m + '|' + top[top.length - 1] + '|' + prefs.lang;
  if (dc.dataset.k !== dkey) {
    dc.dataset.k = dkey;
    const base = m - top.length;
    dc.innerHTML =
      (top.length
        ? top
            .map((c, i) => {
              const k = base + i;
              return `<span class="pc${i === top.length - 1 && dc.dataset.land ? ' land' : ''}" style="transform:translate(${((messy(k) - 0.5) * 10).toFixed(1)}px,${((messy(k + 7) - 0.5) * 8).toFixed(1)}px) rotate(${((messy(k + 3) - 0.5) * 34).toFixed(1)}deg)">${CardArt.svg(c, 'hand')}</span>`;
            })
            .join('')
        : '<span class="pc empty"></span>') + `<span class="cnt">${esc(t('played')(m))}</span>`;
    dc.setAttribute('aria-label', t('discAria')(m) + (m ? ': ' + top[top.length - 1] : ''));
    delete dc.dataset.land;
  }
}

/* ---------------- phone players strip ---------------- */

let stripTurn = -1;

/** Every player at a glance on phones and tablets (wide screens have the side panel instead). */
function renderStrip(v: PublicState): void {
  const cpu = ctl?.cpu ?? [], me = ctl?.visibleSeat();
  const el = $('pStrip');
  el.innerHTML = v.players
    .map((pl, i) => {
      const cls = 'pchip' + (i === v.turn && !v.over ? ' cur' : '') + (i === me ? ' me' : '') + (ctl?.offline?.[i] ? ' off' : '');
      const tag = i === me ? (pl.name.toLowerCase() === t('youTag').toLowerCase() ? '' : t('youTag')) : cpu[i] ? t('cpuTag') : ctl?.offline?.[i] ? t('offline') : '';
      return `<span class="${cls}"><span class="dot" style="background:${TEAMHEX[pl.team]}"></span><span class="pn">${esc(pl.name)}</span>${tag ? `<span class="ptag">${esc(tag)}</span>` : ''}<span class="pc">${pl.handCount}</span></span>`;
    })
    .join('');
  el.setAttribute('aria-label', `${teamed(v) ? t('teamsH') : t('players')}: ${v.players.map((pl) => pl.name).join(', ')}`);
  // Keep whoever's turn it is in view when the row is wider than the screen (only when the turn changes).
  if (stripTurn !== v.turn && el.scrollWidth > el.clientWidth) el.querySelector('.cur')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  stripTurn = v.turn;
}

/* ---------------- side panels ---------------- */

const mini = (c: Card | null) => (c ? `<span class="mc${isRed(c) ? ' r' : ''}">${c}</span>` : '—');
const stars = (have: number, need: number) =>
  `<span class="stars">${'★'.repeat(have)}<span style="opacity:.35">${'★'.repeat(Math.max(0, need - have))}</span></span>`;

function playersHTML(v: PublicState): string {
  const cpu = ctl?.cpu ?? [];
  return v.teams
    .map((tm, ti) => {
      const rows = v.players
        .map((pl, i) => ({ pl, i }))
        .filter((x) => x.pl.team === ti)
        .map(({ pl, i }) => `
      <div class="pl${i === v.turn && !v.over ? ' cur' : ''}" data-seat-anchor="${i}">${teamed(v) ? '' : `<span class="dot" style="background:${TEAMHEX[ti]}"></span>`}
      <div><div class="nm">${esc(pl.name)}${cpu[i] ? ` <span class="note">(${t('cpuTag')})</span>` : ''}${ctl?.offline?.[i] ? ` <span class="note off">(${t('offline')})</span>` : ''}</div>
      <div class="meta">${pl.handCount} 🂠 · ${mini(pl.last)}</div></div>
      ${teamed(v) ? '' : stars(tm.seqs.length, v.need)}</div>`)
        .join('');
      return teamed(v)
        ? `<div class="team"><div class="thead"><span class="dot" style="background:${TEAMHEX[ti]}"></span>${esc(teamName(v, ti))}${stars(tm.seqs.length, v.need)}</div>${rows}</div>`
        : rows;
    })
    .join('');
}

export function scoresHTML(): string {
  const rows = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  return rows.length
    ? `<div class="sb">${rows.map(([n, w]) => `<div class="r"><span>${esc(n)}</span><b>${w} ${w === 1 && prefs.lang === 'en' ? 'win' : t('winsW')}</b></div>`).join('')}</div>`
    : `<p class="note" style="margin:0">${t('noScores')}</p>`;
}

const logHTML = (v: PublicState) => `<div class="log">${v.log.map((e) => `<div>${esc(logText(v, e))}</div>`).join('')}</div>`;
const playersPanel = (v: PublicState) =>
  `<div class="pan"><h3><span>${teamed(v) ? t('teamsH') : t('players')}</span><span>${t('deck')} ${v.deckCount}</span></h3>${playersHTML(v)}</div>`;

function sidesHTML(v: PublicState): string {
  return `${playersPanel(v)}<div class="pan"><h3>${t('scores')}</h3>${scoresHTML()}</div><div class="pan"><h3>${t('log')}</h3>${logHTML(v)}</div>`;
}

function renderSides(): void {
  if (!ctl) return;
  const v = ctl.view;
  $('leftSide').innerHTML = `${playersPanel(v)}<div class="pan"><h3>${t('scores')}</h3>${scoresHTML()}</div>`;
  $('rightLog').innerHTML = `<div class="pan"><h3>${t('log')}</h3>${logHTML(v)}</div>`;
}

/* ---------------- sequence lines ---------------- */

function cellCenter(i: number): [number, number] {
  const fr = $('frame').getBoundingClientRect(), r = boardCell(i)!.getBoundingClientRect();
  return [r.left - fr.left + r.width / 2, r.top - fr.top + r.height / 2];
}

export function redrawLines(animateNew: boolean): void {
  if (!ctl || $('board').children.length < 100) return;
  const svg = $('lines'), fr = $('frame');
  svg.setAttribute('viewBox', `0 0 ${fr.clientWidth} ${fr.clientHeight}`);
  const bs = fr.clientWidth;
  let h = '';
  ctl.view.teams.forEach((tm, ti) =>
    tm.seqs.forEach((w) => {
      const key = w.join('-'), [x1, y1] = cellCenter(w[0]), [x2, y2] = cellCenter(w[4]), len = Math.hypot(x2 - x1, y2 - y1) + 10;
      const anim = animateNew && !drawnLines.has(key) && prefs.motion;
      drawnLines.add(key);
      const style = anim ? `style="stroke-dasharray:${len};stroke-dashoffset:${len};--len:${len}"` : '';
      const pos = `x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`;
      h += `<line ${pos} stroke-width="${bs * 0.03}" class="glow ${anim ? 'draw' : ''}" ${style}/>`;
      h += `<line ${pos} stroke="${TEAMHEX[ti]}" stroke-width="${bs * 0.012}" ${anim ? 'class="draw"' : ''} ${style}/>`;
      h += `<line ${pos} stroke="#fff3c4" stroke-width="${bs * 0.004}" ${anim ? 'class="draw"' : ''} ${style}/>`;
    }),
  );
  svg.innerHTML = h;
}

/* ---------------- sheets: menu, rules, win, drawer ---------------- */

let lastFocus: Element | null = null;
export function openSheet(html: string, label: string): void {
  lastFocus = document.activeElement;
  const ov = $('ov'), sh = $('sheet');
  sh.innerHTML = html;
  sh.setAttribute('aria-label', label);
  ov.hidden = false;
  sh.querySelector<HTMLElement>('button')?.focus();
}

export function closeAll(): void {
  $('ov').hidden = true;
  ui.drawer = false;
  $('drawer').classList.remove('open');
  $('scrim').classList.remove('on');
  ui.leaveArm = false;
  $('reactBar').hidden = true;
  if (lastFocus instanceof HTMLElement) lastFocus.focus();
}

const closeBtn = () => `<button class="icon" data-act="close" aria-label="${t('close')}">${IC.close}</button>`;

/** Small pictures shown beside some rules, keyed by their position in rulesList. */
function rulePics(): Record<number, string> {
  const card = (c: string, cls = '') => `<span class="rp-card${cls}">${CardArt.svg(c, 'hand')}</span>`;
  const cell = (c: string, chip?: number) =>
    `<span class="rp-cell">${c === 'FREE' ? CardArt.coin() : CardArt.svg(c, 'cell')}${chip === undefined ? '' : `<span class="chip" style="--c:${TEAMHEX[chip]}"></span>`}</span>`;
  return {
    0: `<span class="rp-row">${['A♠', '7♥', '9♦', 'A♥', '4♥'].map((c) => cell(c, 0)).join('')}</span>`,
    4: `<span class="rp-row">${cell('FREE')}</span>`,
    5: `<span class="rp-row">${card('7♥')}<span class="rp-arrow" aria-hidden="true">→</span>${cell('7♥')}${cell('7♥')}</span>`,
    6: `<span class="rp-row">${card('J♦')}${card('J♣')}</span>`,
    7: `<span class="rp-row">${card('J♥')}${card('J♠')}</span>`,
    8: `<span class="rp-row">${card('2♣', ' dead')}</span>`,
  };
}

export function openRules(): void {
  const pics = rulePics();
  openSheet(
    `<h2>${t('rules')}${closeBtn()}</h2>
    <button class="btn gold rp-tut" data-act="tutorial">${t('tutorial')}</button>
    <ul class="rules">${t('rulesList').map((x, i) => `<li>${pics[i] ?? ''}<span>${x}</span></li>`).join('')}</ul>
    <p class="note">104 cards (2 packs), no Jokers.</p><button class="btn gold" data-act="close">${t('gotIt')}</button>`,
    t('rules'),
  );
}

/** Every preference, shared by the Settings screen and the in-game menu. */
function settingsHTML(): string {
  const onOff = (key: string, on: boolean) =>
    `<div class="seg"><button aria-pressed="${on}" data-${key}="1">${t('on')}</button><button aria-pressed="${!on}" data-${key}="0">${t('off')}</button></div>`;
  return `<div class="lbl">${t('language')}</div><div class="seg">${[['en', 'English'], ['hi', 'हिंदी'], ['gu', 'ગુજરાતી']].map(([k, l]) => `<button aria-pressed="${prefs.lang === k}" data-lang="${k}">${l}</button>`).join('')}</div>
    <div class="lbl">${t('sound')}</div>${onOff('snd', prefs.sound)}
    <div class="lbl">${t('motion')}</div>${onOff('mo', prefs.motion)}
    <div class="lbl">${t('timer')}</div>${onOff('tmr', prefs.timer)}
    <div class="lbl">${t('level')}</div><div class="seg">${t('lv').map((l, i) => `<button aria-pressed="${prefs.level === i}" data-lv="${i}">${l}</button>`).join('')}</div>
    <div class="lbl">${t('boardStyle')}</div><div class="seg seg-wrap">${BOARDS.map((k, i) => `<button aria-pressed="${prefs.board === k}" data-board="${k}"><span class="sw sw-${k}"></span>${t('boardNames')[i]}</button>`).join('')}</div>
    <div class="lbl">${t('coinStyle')}</div><div class="seg seg-wrap">${COIN_STYLES.map((k, i) => `<button aria-pressed="${prefs.coin === k}" data-coin="${k}"><span class="swc">${CardArt.coin(k)}</span>${t('coinNames')[i]}</button>`).join('')}</div>`;
}

let sheetMode: 'menu' | 'settings' = 'menu';
/** Redraws the open menu or settings sheet after a change, keeping scroll and focus. */
function reopen(): void {
  const sh = $('sheet'), top = sh.scrollTop, a = document.activeElement as HTMLElement | null;
  const key = a && sh.contains(a) ? Object.entries(a.dataset).map(([k, v]) => `[data-${k}="${v}"]`).join('') : '';
  if (sheetMode === 'settings') openSettings();
  else openMenu();
  sh.scrollTop = top;
  if (key) sh.querySelector<HTMLElement>(key)?.focus();
  nav.prefsChanged();
}

export function openSettings(): void {
  sheetMode = 'settings';
  openSheet(`<h2>${t('settings')}${closeBtn()}</h2>${settingsHTML()}<button class="btn gold wide" data-act="close">${t('done')}</button>`, t('settings'));
}

function openMenu(): void {
  sheetMode = 'menu';
  openSheet(
    `<h2>${t('menu')}${closeBtn()}</h2>
    ${settingsHTML()}
    <div class="lbl"></div><div class="menu">
      <button class="btn" data-act="rules">${t('rules')}</button>
      <button class="btn" data-act="tutorial">${t('tutorial')}</button>
      <button class="btn" data-act="reset">${t('reset')}</button>
      <button class="btn warn" data-act="leave">${ctl?.online ? t('leaveRoom') : t('newGame')}</button><span class="confirm" id="confirmTxt"></span></div>`,
    t('menu'),
  );
}

export function openWin(): void {
  if (!ctl) return;
  const v = ctl.view, w = v.winner, on = ctl.online;
  const title = w === null ? t('drawn') : t('wins')(teamName(v, w));
  const members = w !== null && teamed(v) ? v.players.filter((p) => p.team === w).map((p) => esc(p.name)).join(', ') : '';
  openSheet(
    `<div class="win">${w === null ? '' : `<div class="trophy">${IC.trophy}</div>`}
    <div class="big">${w === null ? '' : `<span class="dot" style="background:${TEAMHEX[w]};width:28px;height:28px;vertical-align:middle;margin-right:10px"></span>`}${esc(title)}</div>
    ${members ? `<p>${members}</p>` : ''}<p class="note">${w === null ? t('drawNote') : t('seqOf')(v.need)}</p>
    <div class="pan" style="text-align:left;margin-top:10px"><h3>${t('scores')}</h3>${scoresHTML()}</div>
    <div class="acts">${on ? (on.again ? `<button class="btn gold" data-act="again">${t('rematch')}</button>` : `<p class="note">${t('waitHost')}</p>`) : `<button class="btn gold" data-act="again">${t('again')}</button>`}<button class="btn" data-act="view">${t('view')}</button><button class="btn" data-act="change">${on ? t('backToRoom') : t('change')}</button></div></div>`,
    title,
  );
}

/** True while the win sheet is open and must not be dismissed by a stray tap. */
let winOpen = false;
export const setWinOpen = (b: boolean): void => void (winOpen = b);

/** Opens the bottom drawer (players, scores, log, and chat in online games). */
function openDrawer(toChat: boolean): void {
  if (!ctl) return;
  sfx('tap');
  lastFocus = document.activeElement;
  ui.drawer = true;
  $('drawerBody').innerHTML = sidesHTML(ctl.view);
  $('drawer').classList.add('open');
  $('scrim').classList.add('on');
  nav.drawerOpened();
  const chat = $('drawerChat');
  if (toChat && !chat.hidden) {
    chat.scrollIntoView({ block: 'end' });
    chat.querySelector<HTMLElement>('.chatform input')?.focus({ preventScroll: true });
  }
}

export function initView(): void {
  new ResizeObserver(() => layout()).observe(document.body);

  $('ov').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'ov' && !winOpen) closeAll();
  });
  $('scrim').addEventListener('click', closeAll);

  $('sheet').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    sfx('tap');
    const d = b.dataset;
    if (d.lang) {
      prefs.lang = d.lang as typeof prefs.lang;
      savePrefs();
      applyStatic();
      update();
      reopen();
      return;
    }
    if (d.lv) { prefs.level = +d.lv as typeof prefs.level; savePrefs(); reopen(); return; }
    if (d.tmr) { prefs.timer = d.tmr === '1'; savePrefs(); ctl?.timerPref?.(); reopen(); return; }
    if (d.snd) { prefs.sound = d.snd === '1'; savePrefs(); applyStatic(); reopen(); return; }
    if (d.board) { prefs.board = d.board as typeof prefs.board; savePrefs(); applyStatic(); reopen(); return; }
    if (d.coin) {
      prefs.coin = d.coin as typeof prefs.coin;
      savePrefs();
      document.querySelectorAll('.cell.corner').forEach((el) => (el.innerHTML = CardArt.coin(prefs.coin)));
      reopen();
      return;
    }
    if (d.mo) { prefs.motion = d.mo === '1'; savePrefs(); applyStatic(); reopen(); return; }
    switch (d.act) {
      case 'close': closeAll(); break;
      case 'rules': nav.rules(); break;
      case 'tutorial': closeAll(); nav.tutorial(); break;
      case 'quickplay': closeAll(); nav.quickPlay(); break;
      case 'lobby': closeAll(); nav.lobby(); break;
      case 'reset': resetScores(); update(); closeAll(); break;
      case 'leave':
        if (ui.leaveArm || !ctl || ctl.view.over) { closeAll(); if (ctl?.online) ctl.online.leave(); else nav.lobby(); }
        else { ui.leaveArm = true; $('confirmTxt').textContent = t('confirmLeave'); }
        break;
      case 'again': setWinOpen(false); closeAll(); if (ctl?.online) ctl.online.again?.(); else nav.again(); break;
      case 'view': setWinOpen(false); closeAll(); update(); break;
      case 'change': setWinOpen(false); closeAll(); if (ctl?.online) ctl.online.backToRoom(); else nav.lobby(); break;
    }
  });

  $('menuBtn').addEventListener('click', () => { sfx('tap'); openMenu(); });
  $('soundBtn').addEventListener('click', toggleSound);
  $('infoBtn').addEventListener('click', () => openDrawer(false));
  $('pStrip').addEventListener('click', () => openDrawer(false));
  $('chatBtn').addEventListener('click', () => openDrawer(true));
  $('reactBtn').addEventListener('click', () => {
    sfx('tap');
    const bar = $('reactBar');
    bar.hidden = !bar.hidden;
    if (!bar.hidden) bar.querySelector<HTMLElement>('button')?.focus();
  });

  /* ---------- input: hand, board, draw pile, keyboard ---------- */
  $('drawPile').addEventListener('click', () => {
    if (ctl?.view.mustDraw && ctl.canAct()) ctl.draw();
  });
  const fan = $('fan');
  fan.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.hc');
    // Browsers may still deliver clicks on disabled buttons to their parent, so check it here.
    if (!b || b.disabled || !ctl?.canAct() || ctl.view.mustDraw) return;
    const i = +b.dataset.h!;
    ui.sel = ui.sel === i ? null : i;
    ui.hover = null;
    sfx('tap');
    update();
    const first = $('board').querySelector<HTMLElement>('.cell.tg');
    if (first && ui.sel !== null && e.detail === 0) first.focus();
  });
  fan.addEventListener('pointerover', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.hc');
    if (!b || b.disabled || e.pointerType !== 'mouse' || !ctl?.canAct() || ctl.view.mustDraw || ui.sel !== null) return;
    const i = +b.dataset.h!;
    if (ui.hover !== i) { ui.hover = i; update(); }
  });
  fan.addEventListener('pointerleave', () => {
    if (ui.hover !== null) { ui.hover = null; update(); }
  });
  /** Plays the selected card on a space that the update marked as a target. */
  const playAt = (i: number) => {
    if (!ctl?.canAct() || ui.sel === null || ctl.view.mustDraw) return;
    if (!boardCell(i)?.classList.contains('tg')) return;
    const src = fan.querySelector(`.hc[data-h="${ui.sel}"]`);
    const hi = ui.sel;
    ui.sel = null;
    ctl.play(hi, i, src ? src.getBoundingClientRect() : null);
  };
  $('board').addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.cell');
    if (el) playAt(+el.dataset.cell!);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('ov').hidden && !winOpen) closeAll();
      else if (ui.drawer) closeAll();
      else if (ctl && ui.sel !== null) { ui.sel = null; update(); }
    }
    if (ctl?.canAct() && !ctl.view.mustDraw && /^[1-9]$/.test(e.key) && $('ov').hidden) {
      const i = +e.key - 1;
      const h = ctl.hint?.();
      if (i < ctl.visibleHand().length && (h?.card == null || h.card === i)) { ui.sel = ui.sel === i ? null : i; sfx('tap'); update(); }
    }
  });
}
