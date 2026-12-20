import { describe, expect, it } from 'vitest';
import { LAYOUT, seeded } from '@sequence/shared';
import { Room } from '../src/room.js';

describe('turn clock with a dead card', () => {
  it('pauses the play clock during the dead-card draw and resumes it with time kept', async () => {
    const room = new Room('ABCDEF', { name: 'T', count: 2, teams: 2, isPublic: false, turnTimer: true, botLevel: 1 }, { id: 'p1', name: 'Asha' }, {
      rng: seeded(7),
      botDelay: 60_000,
      playMs: 10_000,
      drawMs: 2_000,
      isConnected: () => true,
      onChange: () => {},
    });
    room.setBot('p1', 1, true);
    expect(room.start('p1')).toBeNull();
    const G = room.game!;
    // Make 5♦ dead for seat 0: both of its spaces are taken by the other team.
    LAYOUT.forEach((c, i) => c === '5♦' && (G.owner[i] = 1));
    G.players[0].hand[0] = '5♦';
    await new Promise((r) => setTimeout(r, 300));
    expect(room.act('p1', { type: 'swapDead', handIndex: 0 })).toBeNull();
    expect(room.gameFor('p1')!.clock).toMatchObject({ phase: 'draw', totalMs: 2_000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(room.act('p1', { type: 'draw' })).toBeNull();
    const clock = room.gameFor('p1')!.clock!;
    expect(clock.phase).toBe('play');
    // About 9.7 s were left when the swap paused the clock; the draw time did not count.
    expect(clock.msLeft).toBeGreaterThan(9_500);
    expect(clock.msLeft).toBeLessThanOrEqual(9_750);
    room.close();
  });
});
