/**
 * Online screens: the hub (nickname, create, join by code, open rooms), the
 * create-room form and the waiting room. Holds the current room and hands the
 * game to OnlineGame once it starts.
 */
import {
  NAME_MAX,
  NAME_MIN,
  PLAYER_COUNTS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_NAME_MAX,
  HAND_SIZE,
  teamOptions,
  type AckResult,
  type BotLevel,
  type ErrorCode,
  type GameUpdate,
  type OpenRoom,
  type RoomInfo,
  type RoomSettings,
  type SeatInfo,
} from '@sequence/shared';
import { $, esc } from './dom.js';
import { t } from './i18n.js';
import { IC } from './icons.js';
import { chatAdd, chatHistory, chatReset, chatRoom, initChat, mountChat, showReaction } from './chat.js';
import { connect, disconnect, hasConnected, lastRoom, rememberRoom, request, setHandlers } from './net.js';
import { OnlineGame } from './online-game.js';
import { TEAMHEX } from './session.js';
import { sfx } from './sound.js';
import { store } from './store.js';
import { closeAll, current, nav, openSheet, setController, setWinOpen, showScreen, toast } from './view.js';

type View = 'hub' | 'create' | 'room' | 'resume';

const st = {
  view: 'hub' as View,
  room: null as RoomInfo | null,
  game: null as OnlineGame | null,
  rooms: [] as OpenRoom[],
  /** Code typed in the join box (or taken from a /r/CODE link). */
  code: '',
  /** Host is moving this player: empty seats show "Move here". */
  moving: null as string | null,
  /** Host tapped "Remove" once on this player; a second tap confirms. */
  kickArm: null as string | null,
  /** Room the person may watch because it was full. */
  offerWatch: null as string | null,
  busy: false,
  error: '',
  settings: Object.assign(
    { count: 2, teams: 2, isPublic: false, turnTimer: true, botLevel: 1 as BotLevel, name: '' },
    store.get<Partial<RoomSettings>>('roomSettings', {}),
  ) as RoomSettings,
};
let listTimer: ReturnType<typeof setInterval> | undefined;

const nick = (): string => store.get<string>('nick', '');
const errText = (code: string): string => t('err')[code] ?? t('err').generic;
const shareUrl = (code: string): string => `${location.origin}/r/${code}`;
const cleanCode = (s: string): string =>
  s.toUpperCase().split('').filter((c) => ROOM_CODE_ALPHABET.includes(c)).join('').slice(0, ROOM_CODE_LENGTH);

/* ---------------- entry points ---------------- */

export function initOnline(): void {
  initChat();
  setHandlers({
    room: onRoom,
    game: onGame,
    closed: onClosed,
    status: (online) => {
      // Only while online play is on screen: never over the home page or a game on this device.
      const bar = $('netBar');
      // Before the first connection there is nothing to reconnect to (no server here): requests explain that instead.
      bar.hidden = online || !hasConnected() || !(st.room || $('online').classList.contains('on'));
      bar.textContent = t('reconnecting');
    },
    restarting: () => toast(t('err').server_restarting),
    chat: chatAdd,
    history: chatHistory,
    reaction: showReaction,
  });
  const body = $('onlBody');
  body.addEventListener('click', (e) => void onClick(e));
  body.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    if (f.id === 'joinForm') void joinRoom(st.code);
    if (f.id === 'createForm') void createRoom();
  });
  $('sheet').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-away]');
    if (!b) return;
    const seat = +b.dataset.seat!;
    closeAll();
    void (b.dataset.away === 'cpu' ? request('host:bot', { seat, on: true }) : request('host:move', { playerId: b.dataset.pid!, seat })).then(
      (r) => !r.ok && toast(errText(r.error)),
    );
  });
  body.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === 'nick') store.set('nick', el.value);
    if (el.id === 'code') {
      const c = cleanCode(el.value);
      if (c !== el.value) el.value = c;
      st.code = c;
    }
    if (el.id === 'roomName') st.settings.name = el.value;
  });
}

/** Opens the online hub. `code` comes from a share link and is joined at once when a nickname is saved. */
export function openOnline(code?: string): void {
  connect();
  st.error = '';
  st.offerWatch = null;
  if (code) st.code = cleanCode(code);
  showScreen('online');
  if (st.room) return show('room');
  show('hub');
  if (code && checkNick()) void joinRoom(st.code);
}

/** After a reload: if this browser was in a room, reconnect and wait for the server to send it back. */
export function resumeOnline(): boolean {
  if (!lastRoom()) return false;
  connect();
  showScreen('online');
  show('resume');
  setTimeout(() => {
    if (st.view === 'resume') {
      rememberRoom(null);
      leaveOnline();
      nav.home();
    }
  }, 4000);
  return true;
}

/* ---------------- server events ---------------- */

function onRoom(r: RoomInfo): void {
  const was = st.room;
  if (was?.code === r.code) noticeDrops(was, r);
  if (was?.code !== r.code) chatReset();
  st.room = r;
  chatRoom(r);
  rememberRoom(r.code);
  st.game?.refreshHost();
  if (r.status === 'waiting') {
    if (st.game) {
      st.game.dispose();
      st.game = null;
      if (current()) setController(null);
      setWinOpen(false);
      closeAll();
    }
    if (st.view === 'resume' || st.view === 'hub' || st.view === 'create' || !$('online').classList.contains('on')) {
      showScreen('online');
    }
    show('room');
  } else if (st.view === 'room' || st.view === 'resume') {
    if (r.status === 'finished' || !was || was.status === 'playing') show('room');
  }
}

type Human = Extract<SeatInfo, { kind: 'human' }>;
const humanAt = (r: RoomInfo, i: number): Human | null => (r.seats[i]?.kind === 'human' ? (r.seats[i] as Human) : null);

/** Tells players when someone drops or comes back, and offers the host a way to fill an away seat. */
function noticeDrops(was: RoomInfo, r: RoomInfo): void {
  if (r.status !== 'playing') return;
  r.seats.forEach((_, i) => {
    const before = humanAt(was, i), now = humanAt(r, i);
    if (before && !before.away && before.playerId !== r.you.playerId && r.seats[i]?.kind === 'bot') return toast(t('leftGame')(before.name));
    if (!before || !now || before.playerId !== now.playerId || now.playerId === r.you.playerId) return;
    if (before.connected && !now.connected) toast(t('dropped')(now.name));
    if (!before.connected && now.connected) toast(t('backOnline')(now.name));
    if (r.you.isHost && !before.away && now.away && $('ov').hidden) openAwaySheet(r, now);
  });
}

function openAwaySheet(r: RoomInfo, p: Human): void {
  const watchers = r.watchers.filter((w) => w.playerId !== r.you.playerId);
  openSheet(
    `<h2>${esc(t('awayTitle')(p.name))}</h2><p>${t('awayBody')}</p>
    <div class="menu">
      <button class="btn gold" data-away="cpu" data-seat="${p.index}">${t('replaceCpu')}</button>
      ${watchers.map((w) => `<button class="btn" data-away="give" data-seat="${p.index}" data-pid="${esc(w.playerId)}">${esc(t('giveSeat')(w.name))}</button>`).join('')}
      <button class="btn" data-act="close">${t('keepWaiting')}</button>
    </div>`,
    t('awayTitle')(p.name),
  );
}

function onGame(g: GameUpdate): void {
  if (!st.room || st.room.status === 'waiting') return;
  if (!st.game) {
    st.game = new OnlineGame(g, { isHost: () => !!st.room?.you.isHost, backToRoom, leave: () => void leaveRoom() });
    st.view = 'room';
    st.game.start();
    return;
  }
  st.game.push(g);
}

function onClosed(reason: ErrorCode): void {
  chatReset();
  st.game?.dispose();
  st.game = null;
  st.room = null;
  rememberRoom(null);
  setController(null);
  setWinOpen(false);
  closeAll();
  showScreen('online');
  st.error = errText(reason);
  show('hub');
}

function backToRoom(): void {
  showScreen('online');
  show('room');
}

/* ---------------- actions ---------------- */

function checkNick(): boolean {
  const n = nick().trim();
  if (n.length < NAME_MIN || n.length > NAME_MAX) {
    st.error = t('err').name_invalid;
    show(st.view);
    $('nick')?.focus();
    return false;
  }
  return true;
}

async function run(p: Promise<AckResult>): Promise<AckResult> {
  st.busy = true;
  const r = await p;
  st.busy = false;
  if (!r.ok) {
    st.error = errText(r.error);
    if (st.view === 'room') toast(st.error);
    else show(st.view);
  }
  return r;
}

async function joinRoom(code: string, spectator = false): Promise<void> {
  if (!checkNick()) return;
  if (code.length !== ROOM_CODE_LENGTH) {
    st.error = t('err').room_not_found;
    return show(st.view);
  }
  st.error = '';
  const r = await run(request('room:join', { code, name: nick().trim(), spectator }));
  if (!r.ok && r.error === 'room_full') {
    st.offerWatch = code;
    show(st.view);
  }
  // On success the server sends room:state, which opens the waiting room.
}

async function createRoom(): Promise<void> {
  if (!checkNick()) return;
  const s = st.settings;
  s.name = (s.name.trim() || t('roomNameDef')(nick().trim())).slice(0, ROOM_NAME_MAX);
  store.set('roomSettings', { ...s, name: '' });
  st.error = '';
  await run(request('room:create', { name: nick().trim(), settings: s }));
}

async function leaveRoom(): Promise<void> {
  await request('room:leave');
  chatReset();
  st.game?.dispose();
  st.game = null;
  st.room = null;
  rememberRoom(null);
  setController(null);
  setWinOpen(false);
  closeAll();
  showScreen('online');
  show('hub');
}

async function share(): Promise<void> {
  if (!st.room) return;
  const url = shareUrl(st.room.code);
  try {
    await navigator.clipboard.writeText(url);
    toast(t('copied'));
  } catch {
    toast(url);
  }
}

async function onClick(e: Event): Promise<void> {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!b || b.disabled || st.busy) return;
  const d = b.dataset;
  if (!d.a) return;
  sfx('tap');
  const seat = d.seat !== undefined ? +d.seat : -1;
  switch (d.a) {
    case 'home': stopList(); leaveOnline(); nav.home(); break;
    case 'toCreate': if (checkNick()) { st.error = ''; show('create'); } break;
    case 'toHub': st.error = ''; show('hub'); break;
    case 'refresh': void loadRooms(); break;
    case 'joinOpen': void joinRoom(d.code!); break;
    case 'watch': void joinRoom(d.code!, true); break;
    case 'count': st.settings.count = +d.v!; fixTeams(); show('create'); break;
    case 'teams': st.settings.teams = +d.v!; show('create'); break;
    case 'pub': st.settings.isPublic = d.v === '1'; show('create'); break;
    case 'tmr': st.settings.turnTimer = d.v === '1'; show('create'); break;
    case 'lvl': st.settings.botLevel = +d.v! as BotLevel; show('create'); break;
    case 'copy': void share(); break;
    case 'sit': await run(request('seat:take', { seat })); break;
    case 'stand': await run(request('seat:leave')); break;
    case 'bot': await run(request('host:bot', { seat, on: d.on === '1' })); break;
    case 'move': st.moving = st.moving === d.pid ? null : d.pid!; show('room'); break;
    case 'moveHere':
      if (st.moving) await run(request('host:move', { playerId: st.moving, seat }));
      st.moving = null;
      show('room');
      break;
    case 'kick':
      if (st.kickArm !== d.pid) { st.kickArm = d.pid!; show('room'); break; }
      st.kickArm = null;
      await run(request('host:kick', { playerId: d.pid! }));
      break;
    case 'start': await run(request('host:start')); break;
    case 'rematch': await run(request('host:rematch')); break;
    case 'viewGame': st.game?.start(); break;
    case 'leave': void leaveRoom(); break;
  }
}

/** Leaving online play without a room: close the connection so nothing keeps retrying in the background. */
function leaveOnline(): void {
  if (st.room) return;
  st.error = '';
  disconnect();
  $('netBar').hidden = true;
}

function fixTeams(): void {
  const o = teamOptions(st.settings.count);
  if (!o.includes(st.settings.teams)) st.settings.teams = o[0];
}

async function loadRooms(): Promise<void> {
  const r = await request('rooms:list');
  if (r.ok && 'rooms' in r) st.rooms = r.rooms;
  if (st.view === 'hub') renderRooms();
}

function stopList(): void {
  clearInterval(listTimer);
  listTimer = undefined;
}

/* ---------------- rendering ---------------- */

function show(v: View): void {
  st.view = v;
  if (v === 'hub') {
    if (!listTimer) {
      void loadRooms();
      listTimer = setInterval(() => $('online').classList.contains('on') && st.view === 'hub' && void loadRooms(), 5000);
    }
  } else stopList();
  const body = $('onlBody');
  const focusId = document.activeElement?.id;
  body.innerHTML = v === 'hub' ? hubHTML() : v === 'create' ? createHTML() : v === 'room' ? roomHTML() : `<div class="card-panel"><p class="big-note">${t('reconnecting')}</p></div>`;
  if (v === 'hub') renderRooms();
  const chat = document.getElementById('roomChat');
  if (chat) mountChat(chat);
  const f = focusId ? document.getElementById(focusId) : null;
  if (f) {
    f.focus();
    if (f instanceof HTMLInputElement) f.setSelectionRange(f.value.length, f.value.length);
  }
}

const head = (title: string, back: string) =>
  `<div class="ohead"><button class="icon" data-a="${back}" aria-label="${t('back')}">${IC.back}</button><h2>${esc(title)}</h2></div>`;
const errHTML = () => (st.error ? `<p class="err" role="alert">${esc(st.error)}</p>` : '');
const seg = (a: string, items: [string | number, string, boolean][]) =>
  `<div class="seg">${items.map(([v, l, on]) => `<button type="button" data-a="${a}" data-v="${v}" aria-pressed="${on}">${esc(l)}</button>`).join('')}</div>`;

function hubHTML(): string {
  const watch = st.offerWatch
    ? `<div class="offer"><span>${t('fullWatch')}</span><button class="btn" data-a="watch" data-code="${esc(st.offerWatch)}">${t('watch')}</button></div>`
    : '';
  return `${head(t('homeOnline'), 'home')}
  <div class="ogrid">
    <div class="card-panel">
      <label class="lbl" for="nick">${t('nickname')}</label>
      <input class="inp" id="nick" maxlength="${NAME_MAX}" autocomplete="nickname" value="${esc(nick())}" placeholder="${esc(t('nickname'))}">
      <p class="note">${t('nickHint')}</p>
      ${errHTML()}${watch}
      <button class="btn gold wide" data-a="toCreate">${t('createRoom')}</button>
      <form id="joinForm" class="joinrow">
        <label class="lbl" for="code">${t('joinByCode')}</label>
        <div class="row"><input class="inp code" id="code" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="${ROOM_CODE_LENGTH}" placeholder="ABC234" value="${esc(st.code)}" aria-label="${t('roomCode')}">
        <button class="btn" type="submit">${t('join')}</button></div>
      </form>
    </div>
    <div class="card-panel">
      <div class="phead"><h3>${t('openRooms')}</h3><button class="icon" data-a="refresh" aria-label="${t('refresh')}">${IC.refresh}</button></div>
      <div id="roomList" class="olist" aria-live="polite"></div>
    </div>
  </div>`;
}

function renderRooms(): void {
  const el = document.getElementById('roomList');
  if (!el) return;
  el.innerHTML = st.rooms.length
    ? st.rooms
        .map((r) => `<div class="orow"><div><b>${esc(r.name)}</b><div class="note">${esc(t('hostBy')(r.host))} · ${t('playersXY')(r.players, r.capacity)}</div></div>
        <button class="btn" data-a="joinOpen" data-code="${esc(r.code)}">${t('join')}</button></div>`)
        .join('')
    : `<p class="note">${t('noRooms')}</p>`;
}

function createHTML(): string {
  const s = st.settings, n = s.count;
  fixTeams();
  return `${head(t('createRoom'), 'toHub')}
  <form id="createForm" class="card-panel narrow">
    <label class="lbl" for="roomName">${t('roomName')}</label>
    <input class="inp" id="roomName" maxlength="${ROOM_NAME_MAX}" value="${esc(s.name)}" placeholder="${esc(t('roomNameDef')(nick().trim()))}">
    <div class="lbl">${t('howMany')}</div>
    <div class="counts">${PLAYER_COUNTS.map((c) => `<button type="button" data-a="count" data-v="${c}" aria-pressed="${c === n}" aria-label="${c} ${t('players')}">${c}</button>`).join('')}</div>
    ${n > 3 ? `<div class="lbl">${t('teams')}</div>${seg('teams', teamOptions(n).map((o) => [o, t('teamsOf')(o, n / o), o === s.teams]))}` : ''}
    <p class="note">${t('cardsEach')(HAND_SIZE[n])} · ${t('needTxt')(s.teams === 2 ? 2 : 1)}</p>
    <div class="lbl">${t('whoJoins')}</div>${seg('pub', [[0, t('privateRoom'), !s.isPublic], [1, t('publicRoom'), s.isPublic]])}
    <div class="lbl">${t('timer')}</div>${seg('tmr', [[1, t('on'), s.turnTimer], [0, t('off'), !s.turnTimer]])}
    <div class="lbl">${t('level')}</div>${seg('lvl', t('lv').map((l, i) => [i, l, s.botLevel === i]))}
    ${errHTML()}
    <button class="btn gold wide" type="submit">${t('create')}</button>
  </form>`;
}

function seatRow(s: SeatInfo, r: RoomInfo): string {
  const me = r.you, host = me.isHost, waiting = r.status === 'waiting';
  const dot = `<span class="dot" style="background:${TEAMHEX[s.team]}"></span>`;
  let who: string, acts = '';
  if (s.kind === 'empty') {
    who = `<span class="note">${t('seatEmpty')}</span>`;
    if (waiting) {
      if (host && st.moving) acts += `<button class="btn" data-a="moveHere" data-seat="${s.index}">${t('moveHere')}</button>`;
      else {
        if (me.seat === null || me.seat !== s.index) acts += `<button class="btn" data-a="sit" data-seat="${s.index}">${t('sitHere')}</button>`;
        if (host) acts += `<button class="btn" data-a="bot" data-on="1" data-seat="${s.index}">${IC.cpu}<span>${t('addCpu')}</span></button>`;
      }
    }
  } else if (s.kind === 'bot') {
    who = `${IC.cpu}<b>${esc(s.name)}</b>`;
    if (waiting && host) acts += `<button class="btn" data-a="bot" data-on="0" data-seat="${s.index}">${t('removeCpu')}</button>`;
  } else {
    const tags = [s.playerId === r.hostId ? t('hostTag') : '', s.playerId === me.playerId ? t('youTag') : '', s.connected ? '' : s.away ? t('awayTag') : t('offline'), r.muted.includes(s.playerId) ? t('mutedTag') : ''].filter(Boolean);
    who = `${IC.person}<b>${esc(s.name)}</b>${tags.length ? ` <span class="note">(${tags.join(', ')})</span>` : ''}`;
    if (waiting && s.playerId === me.playerId) acts += `<button class="btn" data-a="stand">${t('standUp')}</button>`;
    if (waiting && host && s.playerId !== me.playerId) {
      acts += `<button class="btn" data-a="move" data-pid="${esc(s.playerId)}" aria-pressed="${st.moving === s.playerId}">${st.moving === s.playerId ? t('cancel') : t('move')}</button>`;
      acts += `<button class="btn warn" data-a="kick" data-pid="${esc(s.playerId)}">${st.kickArm === s.playerId ? t('kick') + '?' : t('kick')}</button>`;
    }
  }
  return `<div class="seatrow${s.kind === 'human' && s.playerId === me.playerId ? ' me' : ''}"${s.kind === 'human' ? ` data-pid="${esc(s.playerId)}"` : ''}><span class="num">${s.index + 1}</span>${dot}<div class="who">${who}</div><div class="sacts">${acts}</div></div>`;
}

function roomHTML(): string {
  const r = st.room;
  if (!r) return '';
  const s = r.settings, url = shareUrl(r.code), host = r.you.isHost;
  const empty = r.seats.filter((x) => x.kind === 'empty').length;
  const wa = `https://wa.me/?text=${encodeURIComponent(t('shareMsg')(r.code, url))}`;
  const watchers = r.watchers.length
    ? `<div class="lbl">${t('watchers')}</div><div class="olist">${r.watchers
        .map((w) => `<div class="seatrow"><span class="num"></span>${IC.person}<div class="who"><b>${esc(w.name)}</b>${w.playerId === r.you.playerId ? ` <span class="note">(${t('youTag')})</span>` : ''}</div>
        <div class="sacts">${host && r.status === 'waiting' && w.playerId !== r.you.playerId ? `<button class="btn" data-a="move" data-pid="${esc(w.playerId)}" aria-pressed="${st.moving === w.playerId}">${st.moving === w.playerId ? t('cancel') : t('move')}</button>` : ''}</div></div>`)
        .join('')}</div>`
    : '';
  let foot: string;
  if (r.status === 'waiting') {
    foot = host
      ? `${empty ? `<p class="note">${t('emptySeats')(empty)}</p>` : ''}<button class="btn gold wide" data-a="start" ${empty ? 'disabled' : ''}>${t('startGame')}</button>`
      : `<p class="note" aria-live="polite">${t('waitHost')}</p>`;
  } else {
    foot = `<p class="note">${r.status === 'finished' ? t('gameOverRoom') : ''}</p>
      ${st.game ? `<button class="btn${host ? '' : ' gold'}" data-a="viewGame">${t('view')}</button>` : ''}
      ${r.status === 'finished' && host ? `<button class="btn gold" data-a="rematch">${t('rematch')}</button>` : r.status === 'finished' ? `<p class="note">${t('waitHost')}</p>` : ''}`;
  }
  return `${head(s.name, 'leave')}
  <div class="ogrid">
    <div class="card-panel">
      <div class="lbl">${t('roomCode')}</div>
      <div class="bigcode" aria-label="${t('roomCode')} ${r.code.split('').join(' ')}">${r.code}</div>
      <div class="sharerow">
        <button class="btn" data-a="copy">${IC.copy}<span>${t('copyLink')}</span></button>
        <a class="btn wa" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">${IC.share}<span>${t('whatsapp')}</span></a>
      </div>
      <p class="note">${t('playersXY')(r.seats.filter((x) => x.kind !== 'empty').length, r.seats.length)} · ${s.isPublic ? t('publicRoom') : t('privateRoom')} · ${t('timer').split(' (')[0]}: ${s.turnTimer ? t('on') : t('off')} · ${t('level')}: ${t('lv')[s.botLevel]}</p>
      <button class="btn warn" data-a="leave">${t('leaveRoom')}</button>
    </div>
    <div class="card-panel">
      <div class="lbl">${t('seats')}</div>
      <div class="olist">${r.seats.map((x) => seatRow(x, r)).join('')}</div>
      ${watchers}
      <div class="ofoot">${foot}</div>
    </div>
    <div class="chatbox room-chat" id="roomChat"></div>
  </div>`;
}

/** Language changed: redraw the current online screen. */
export function refreshOnline(): void {
  if ($('online').classList.contains('on')) show(st.view);
}

