/** Server-side randomness. Shuffles, room codes and tokens all use the OS CSPRNG. */
import { randomBytes, randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type Rng } from '@sequence/shared';

const SPAN = 2 ** 47;
export const secureRng: Rng = () => randomInt(0, SPAN) / SPAN;

export function roomCode(): string {
  let s = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) s += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
  return s;
}

/** Secret session token (kept in the player's browser). */
export const newToken = (): string => randomBytes(32).toString('base64url');
/** Public player id (shown to other players). */
export const newPlayerId = (): string => randomBytes(9).toString('base64url');
