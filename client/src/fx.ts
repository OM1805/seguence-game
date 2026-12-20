/** Motion: card flight, banners, particles and fireworks. All of it is skipped when animations are off. */
import { CardArt } from './cardart.js';
import { $ } from './dom.js';
import { prefs } from './store.js';

export function flyCard(card: string, from: DOMRect | null, toEl: Element | undefined): Promise<void> {
  if (!prefs.motion || !from || !toEl) return Promise.resolve();
  const to = toEl.getBoundingClientRect(), el = document.createElement('div');
  el.className = 'fly';
  el.innerHTML = CardArt.svg(card, 'hand');
  const w = Math.max(44, from.width || 60), h = w * 1.42;
  Object.assign(el.style, { left: '0px', top: '0px', width: w + 'px', height: h + 'px' });
  document.body.appendChild(el);
  const sx = from.left + (from.width || w) / 2 - w / 2, sy = from.top + (from.height || h) / 2 - h / 2;
  const tx = to.left + to.width / 2 - w / 2, ty = to.top + to.height / 2 - h / 2, s = to.width / w;
  const mx = (sx + tx) / 2, my = Math.min(sy, ty) - 60;
  const anim = el.animate(
    [
      { transform: `translate(${sx}px,${sy}px) rotate(-8deg) scale(1)` },
      { transform: `translate(${mx}px,${my}px) rotate(180deg) scale(.9)`, offset: 0.55 },
      { transform: `translate(${tx}px,${ty}px) rotate(360deg) scale(${s})`, opacity: 0.2 },
    ],
    { duration: 520, easing: 'cubic-bezier(.3,.7,.3,1)' },
  );
  return anim.finished.then(() => el.remove(), () => el.remove());
}

/** A face-down card flying from the draw pile. */
export function flyBack(from: DOMRect | null, to: { left: number; top: number; width: number; height: number } | null): Promise<void> {
  if (!prefs.motion || !from || !to) return Promise.resolve();
  const el = document.createElement('div'), w = Math.max(40, from.width), h = w * 1.42;
  el.className = 'fly back';
  el.innerHTML = CardArt.back();
  Object.assign(el.style, { left: '0px', top: '0px', width: w + 'px', height: h + 'px' });
  document.body.appendChild(el);
  const sx = from.left + from.width / 2 - w / 2, sy = from.top + from.height / 2 - h / 2;
  const tx = to.left + to.width / 2 - w / 2, ty = to.top + to.height / 2 - h / 2;
  const anim = el.animate(
    [{ transform: `translate(${sx}px,${sy}px) rotate(0deg)` }, { transform: `translate(${tx}px,${ty}px) rotate(-12deg) scale(.9)`, opacity: 0.3 }],
    { duration: 380, easing: 'cubic-bezier(.3,.7,.3,1)' },
  );
  return anim.finished.then(() => el.remove(), () => el.remove());
}

let banTimer: ReturnType<typeof setTimeout> | undefined;
export function banner(text: string, small = false): void {
  const b = $('banner');
  b.textContent = text;
  b.className = 'banner' + (small ? ' small' : '');
  void b.offsetWidth;
  if (prefs.motion) b.classList.add('go');
  else {
    b.style.opacity = '1';
    clearTimeout(banTimer);
    banTimer = setTimeout(() => (b.style.opacity = '0'), 1100);
  }
}

interface Particle { x: number; y: number; vx: number; vy: number; l: number; m: number; c: string; g: number; s: number }
let parts: Particle[] = [], fxOn = false, fwUntil = 0, fwColor = '#ffd36b';
let fx: HTMLCanvasElement, ctx: CanvasRenderingContext2D;

function sizeFx(): void {
  fx.width = innerWidth * devicePixelRatio;
  fx.height = innerHeight * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}

export function initFx(): void {
  fx = $<HTMLCanvasElement>('fx');
  ctx = fx.getContext('2d')!;
  sizeFx();
  addEventListener('resize', sizeFx);
}

export function burst(x: number, y: number, n: number, cols: string[], spd = 4, life = 60, grav = 0.06): void {
  if (!prefs.motion) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = spd * (0.4 + Math.random());
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: life * (0.6 + Math.random() * 0.6), m: life, c: cols[i % cols.length], g: grav, s: 1.5 + Math.random() * 2 });
  }
  if (!fxOn) {
    fxOn = true;
    requestAnimationFrame(tick);
  }
}

function tick(): void {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (performance.now() < fwUntil && Math.random() < 0.08)
    burst(innerWidth * (0.15 + Math.random() * 0.7), innerHeight * (0.12 + Math.random() * 0.35), 46, ['#ffd36b', '#ff8a1f', '#fff3c4', fwColor], 4.5, 80, 0.05);
  ctx.globalCompositeOperation = 'lighter';
  parts = parts.filter((p) => {
    p.vx *= 0.985;
    p.vy = p.vy * 0.985 + p.g;
    p.x += p.vx;
    p.y += p.vy;
    p.l--;
    const a = Math.max(0, p.l / p.m);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.c;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.s * (0.5 + a), 0, 7);
    ctx.fill();
    return p.l > 0;
  });
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (parts.length || performance.now() < fwUntil) requestAnimationFrame(tick);
  else {
    fxOn = false;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
  }
}

/** Fireworks for a few seconds in the winner's colour. */
export function fireworks(color: string, ms = 3600): void {
  if (!prefs.motion) return;
  fwColor = color;
  fwUntil = performance.now() + ms;
  burst(innerWidth / 2, innerHeight * 0.35, 80, ['#ffd36b', '#ff8a1f', '#fff3c4', color], 6, 90, 0.05);
}

export function stopFireworks(): void {
  fwUntil = 0;
}

export function sparkleCells(cells: number[]): void {
  cells.forEach((c, k) =>
    setTimeout(() => {
      const el = $('board').children[c];
      const r = el?.getBoundingClientRect();
      if (!r) return;
      burst(r.left + r.width / 2, r.top + r.height / 2, 22, ['#ffd36b', '#fff3c4', '#ff8a1f'], 3.2, 45, 0.04);
    }, k * 90),
  );
}
