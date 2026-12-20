/** Validation for every payload a client can send. Anything that doesn't match is rejected. */
import { z } from 'zod';
import { CHAT_MAX, PLAYER_COUNTS, REACTIONS, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, ROOM_NAME_MAX, isValidConfig } from '@sequence/shared';

const int = z.number().int();
const name = z.string().max(64);

export const settingsSchema = z
  .object({
    name: z.string().max(ROOM_NAME_MAX * 2),
    count: int.refine((n) => (PLAYER_COUNTS as readonly number[]).includes(n)),
    teams: int.min(2).max(12),
    isPublic: z.boolean(),
    turnTimer: z.boolean(),
    botLevel: z.literal([0, 1, 2]),
  })
  .strict()
  .refine((s) => isValidConfig(s.count, s.teams), { message: 'invalid player/team count' });

export const codeSchema = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .refine((s) => s.length === ROOM_CODE_LENGTH && [...s].every((c) => ROOM_CODE_ALPHABET.includes(c)));

export const createSchema = z.object({ name, settings: settingsSchema }).strict();
export const joinSchema = z.object({ code: codeSchema, name, spectator: z.boolean().optional() }).strict();
export const seatSchema = z.object({ seat: int.min(0).max(11) }).strict();
export const botSchema = z.object({ seat: int.min(0).max(11), on: z.boolean() }).strict();
export const moveSchema = z.object({ playerId: z.string().max(32), seat: int.min(0).max(11) }).strict();
export const kickSchema = z.object({ playerId: z.string().max(32) }).strict();
export const playSchema = z.object({ handIndex: int.min(0).max(11), cell: int.min(0).max(99) }).strict();
export const swapSchema = z.object({ handIndex: int.min(0).max(11) }).strict();
// Allows some slack over CHAT_MAX for characters that clean up to fewer; the room trims to CHAT_MAX.
export const chatSchema = z.object({ text: z.string().min(1).max(CHAT_MAX * 2) }).strict();
export const reactSchema = z.object({ emoji: z.literal(REACTIONS) }).strict();
export const muteSchema = z.object({ playerId: z.string().max(32), on: z.boolean() }).strict();
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
