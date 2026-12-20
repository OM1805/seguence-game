/** Single-device setup screen: player count, teams, seats, language and computer level. */
import { HAND_SIZE, PLAYER_COUNTS, teamOptions } from '@sequence/shared';
import { $, esc } from './dom.js';
import { t } from './i18n.js';
import { IC } from './icons.js';
import { LocalGame, type LocalSetup } from './local.js';
import { TEAMHEX } from './session.js';
import { sfx } from './sound.js';
import { store } from './store.js';
import { applyStatic, closeAll, nav, openSettings, setController, showScreen } from './view.js';

const freshPlayers = () => Array.from({ length: 12 }, (_, i) => ({ name: '', cpu: i !== 0 }));
const setup: LocalSetup = Object.assign({ count: 2, teams: 2, players: freshPlayers() }, store.get<Partial<LocalSetup>>('setup', {}));
if (!Array.isArray(setup.players) || setup.players.length !== 12) setup.players = freshPlayers();
if (!(PLAYER_COUNTS as readonly number[]).includes(setup.count)) setup.count = 2;

function fixTeams(): void {
  const o = teamOptions(setup.count);
  if (!o.includes(setup.teams)) setup.teams = o[0];
}

function defaultName(i: number): string {
  const p = setup.players[i];
  return i === 0 && !p.cpu ? t('you') : `${p.cpu ? t('computer') : t('player')} ${i + 1}`;
}

export function showLobby(): void {
  setController(null);
  LocalGame.clearSave();
  closeAll();
  showScreen('lobby');
  renderLobby();
}

/** Starts a quick 2-player game against the computer without changing the saved setup. */
export function quickPlay(): void {
  LocalGame.create([t('you'), `${t('computer')} 2`], [false, true], 2).start();
}

export function newGame(): void {
  fixTeams();
  store.set('setup', setup);
  const n = setup.count, ps = setup.players.slice(0, n);
  const names = ps.map((p, i) => p.name.trim().slice(0, 16) || defaultName(i));
  LocalGame.create(names, ps.map((p) => p.cpu), setup.teams).start();
}

/** Redraws the setup screen when it is showing (after a language change). */
export function refreshLobby(): void {
  if ($('lobby').classList.contains('on')) renderLobby();
}

function renderLobby(): void {
  fixTeams();
  applyStatic();
  const n = setup.count, T = setup.teams;
  $('counts').innerHTML = PLAYER_COUNTS.map((c) => `<button aria-pressed="${c === n}" data-c="${c}" aria-label="${c} ${t('players')}">${c}</button>`).join('');
  $('teamWrap').style.display = n > 3 ? '' : 'none';
  $('teamSeg').innerHTML = teamOptions(n).map((o) => `<button aria-pressed="${o === T}" data-tm="${o}">${t('teamsOf')(o, n / o)}</button>`).join('');
  $('lobInfo').textContent = `${t('cardsEach')(HAND_SIZE[n])} · ${t('needTxt')(T === 2 ? 2 : 1)}`;
  $('tblCount').textContent = String(n);
  $('tblSub').textContent = n > 3 ? t('teamsOf')(T, n / T) : t('players');
  const tbl = $('table');
  tbl.querySelectorAll('.seat').forEach((s) => s.remove());
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2, x = 50 + 42 * Math.cos(a), y = 50 + 42 * Math.sin(a), p = setup.players[i];
    const b = document.createElement('button');
    b.className = 'seat';
    b.style.left = x + '%';
    b.style.top = y + '%';
    b.style.background = TEAMHEX[i % T];
    b.innerHTML = `${i + 1}<span class="who">${p.cpu ? IC.cpu : IC.person}</span>`;
    b.setAttribute('aria-label', `${i + 1}: ${p.cpu ? t('computer') : t('person')}`);
    b.addEventListener('click', () => {
      p.cpu = !p.cpu;
      sfx('tap');
      renderLobby();
    });
    tbl.appendChild(b);
  }
  $('seatRows').innerHTML =
    (n > 3 ? `<p class="note" style="margin:0 0 4px">${t('seatsNote')}</p>` : '') +
    setup.players
      .slice(0, n)
      .map((p, i) => `
    <div class="srow"><span class="num">${i + 1}</span><span class="dot" style="background:${TEAMHEX[i % T]}"></span>
    <input data-nm="${i}" value="${esc(p.name)}" placeholder="${esc(defaultName(i))}" maxlength="16" aria-label="${t('seats')} ${i + 1}">
    <button class="toggle ${p.cpu ? 'cpu' : ''}" data-tg="${i}">${p.cpu ? IC.cpu + t('computer') : IC.person + t('person')}</button></div>`)
      .join('');
}

export function initLobby(): void {
  $('lobby').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.c) { setup.count = +d.c; fixTeams(); }
    else if (d.tm) setup.teams = +d.tm;
    else if (d.tg) { const p = setup.players[+d.tg]; p.cpu = !p.cpu; }
    else return;
    sfx('tap');
    renderLobby();
  });
  $('lobby').addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.nm !== undefined) setup.players[+el.dataset.nm].name = el.value;
  });
  $('startBtn').addEventListener('click', () => {
    sfx('card');
    newGame();
  });
  $('lobRules').addEventListener('click', () => nav.rules());
  $('lobTutorial').addEventListener('click', () => {
    sfx('tap');
    nav.tutorial();
  });
  $('lobSettings').innerHTML = IC.gear;
  $('lobSettings').addEventListener('click', () => {
    sfx('tap');
    openSettings();
  });
  $('lobBack').addEventListener('click', () => {
    sfx('tap');
    nav.home();
  });
}
