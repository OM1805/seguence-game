/**
 * Room chat and emoji reactions on the client. One shared state, shown in every
 * mounted chat box (waiting room, game side panel, phone drawer). Message text is
 * plain and always escaped here before it is shown.
 */
import { CHAT_MAX, REACTIONS, type ChatMessage, type ReactionEvent, type RoomInfo } from '@sequence/shared';
import { $, esc } from './dom.js';
import { t } from './i18n.js';
import { request } from './net.js';
import { TEAMHEX } from './session.js';
import { sfx } from './sound.js';
import { prefs } from './store.js';
import { toast } from './view.js';

const st = {
  msgs: [] as ChatMessage[],
  me: '',
  host: false,
  muted: [] as string[],
  draft: '',
  unread: 0,
};

const errText = (code: string): string => t('err')[code] ?? t('err').generic;

/** Chat boxes on screen right now. */
const visibleBoxes = () =>
  [...document.querySelectorAll<HTMLElement>('.chatbox')].filter((b) => {
    const drawer = b.closest('.drawer');
    return !b.hidden && b.offsetParent !== null && (!drawer || drawer.classList.contains('open'));
  });

export function chatReset(): void {
  st.msgs = [];
  st.unread = 0;
  st.draft = '';
  renderAll();
}

export function chatRoom(r: RoomInfo): void {
  const changed = st.host !== r.you.isHost || st.muted.join() !== r.muted.join();
  st.me = r.you.playerId;
  st.host = r.you.isHost;
  st.muted = r.muted;
  if (changed) renderAll();
}

export function chatHistory(h: ChatMessage[]): void {
  st.msgs = h.slice();
  renderAll();
}

export function chatAdd(m: ChatMessage): void {
  st.msgs.push(m);
  if (st.msgs.length > 100) st.msgs.shift();
  if (m.playerId !== st.me) {
    sfx('msg');
    if (!visibleBoxes().length) st.unread++;
  }
  renderAll();
}

/** Clears the unread count once a chat box is open. */
export function chatSeen(): void {
  st.unread = 0;
  renderBadge();
}

function msgHTML(m: ChatMessage): string {
  const col = m.team === null ? 'var(--muted)' : TEAMHEX[m.team];
  const muted = st.muted.includes(m.playerId);
  const muteBtn =
    st.host && m.playerId !== st.me
      ? `<button class="cmute" data-mute="${esc(m.playerId)}" data-on="${muted ? 0 : 1}">${muted ? t('unmute') : t('mute')}</button>`
      : '';
  return `<div class="cm"><b style="color:${col}">${esc(m.name)}</b>${muted ? ` <span class="note">(${t('mutedTag')})</span>` : ''} <span>${esc(m.text)}</span>${muteBtn}</div>`;
}

const listHTML = () => (st.msgs.length ? st.msgs.map(msgHTML).join('') : `<p class="note">${t('noChat')}</p>`);
export const reactsHTML = (): string =>
  REACTIONS.map((e) => `<button class="rx" data-react="${e}" aria-label="${t('reactions')} ${e}">${e}</button>`).join('');

/** Fills a chat box (once); later changes only redraw its message list. */
export function mountChat(el: HTMLElement): void {
  el.hidden = false;
  el.innerHTML = `<div class="pan chatpan"><h3>${t('chat')}</h3>
    <div class="chatlist" aria-live="polite" aria-label="${t('chat')}"></div>
    <div class="reacts" role="group" aria-label="${t('reactions')}">${reactsHTML()}</div>
    <form class="chatform"><input class="inp" id="${el.id}-in" maxlength="${CHAT_MAX}" autocomplete="off" placeholder="${esc(t('chatPh'))}" aria-label="${esc(t('chatPh'))}">
    <button class="btn" type="submit">${t('send')}</button></form>
    <p class="note">${t('chatRule')}</p></div>`;
  el.querySelector<HTMLInputElement>('.chatform input')!.value = st.draft;
  el.dataset.lang = prefs.lang;
  renderList(el);
}

export function unmountChat(el: HTMLElement): void {
  el.hidden = true;
  el.innerHTML = '';
}

function renderList(box: HTMLElement): void {
  const list = box.querySelector<HTMLElement>('.chatlist');
  if (!list) return;
  const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
  list.innerHTML = listHTML();
  if (atEnd) list.scrollTop = list.scrollHeight;
}

function renderBadge(): void {
  const b = document.getElementById('chatBadge');
  if (!b) return;
  b.hidden = st.unread === 0;
  b.textContent = st.unread > 9 ? '9+' : String(st.unread);
  $('chatBtn').setAttribute('aria-label', st.unread ? `${t('chat')}: ${t('newMsgs')(st.unread)}` : t('chat'));
}

function renderAll(): void {
  document.querySelectorAll<HTMLElement>('.chatbox:not([hidden])').forEach((box) => {
    if (box.dataset.lang !== prefs.lang) mountChat(box);
    else renderList(box);
  });
  if (visibleBoxes().length) st.unread = 0;
  renderBadge();
}

export async function sendReaction(emoji: string): Promise<void> {
  sfx('tap');
  const r = await request('chat:react', { emoji: emoji as (typeof REACTIONS)[number] });
  if (!r.ok) toast(errText(r.error));
}

/** One listener for every chat box. */
export function initChat(): void {
  document.addEventListener('submit', (e) => {
    const f = e.target as HTMLElement;
    if (!f.classList.contains('chatform')) return;
    e.preventDefault();
    const inp = f.querySelector('input')!, text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    st.draft = '';
    document.querySelectorAll<HTMLInputElement>('.chatform input').forEach((x) => (x.value = ''));
    void request('chat:send', { text }).then((r) => {
      if (!r.ok) {
        toast(errText(r.error));
        if (!st.draft) {
          st.draft = text;
          document.querySelectorAll<HTMLInputElement>('.chatform input').forEach((x) => (x.value = text));
        }
      }
    });
  });
  document.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.closest('.chatform')) st.draft = el.value;
  });
  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.react && b.closest('.reacts, .reactbar')) {
      void sendReaction(b.dataset.react);
      if (b.closest('.reactbar')) $('reactBar').hidden = true;
    } else if (b.dataset.mute) {
      void request('host:mute', { playerId: b.dataset.mute, on: b.dataset.on === '1' }).then((r) => !r.ok && toast(errText(r.error)));
    }
  });
}

/** Shows a reaction as a bubble rising from the sender's seat (or the top bar when it isn't on screen). */
export function showReaction(r: ReactionEvent): void {
  const anchors = [...document.querySelectorAll<HTMLElement>(`[data-pid="${CSS.escape(r.playerId)}"], [data-seat-anchor="${r.seat ?? -1}"]`)].filter(
    (el) => el.offsetParent !== null,
  );
  const a = (anchors[0] ?? $('turnPill')).getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'rbubble';
  el.innerHTML = `<span class="re">${esc(r.emoji)}</span><span class="rn">${esc(r.name)}</span>`;
  el.style.left = Math.min(innerWidth - 90, Math.max(8, a.left + 12)) + 'px';
  el.style.top = Math.max(8, a.top - 8) + 'px';
  document.body.appendChild(el);
  if (r.playerId !== st.me) sfx('pop');
  setTimeout(() => el.remove(), prefs.motion ? 2200 : 2000);
}
