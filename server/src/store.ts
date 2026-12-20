/**
 * Where rooms live. In memory for v1; the interface keeps a later Redis-backed
 * store a drop-in change.
 */
import type { Room } from './room.js';

export interface RoomStore {
  get(code: string): Room | undefined;
  has(code: string): boolean;
  set(room: Room): void;
  delete(code: string): void;
  all(): Iterable<Room>;
  size(): number;
}

export class MemoryRoomStore implements RoomStore {
  private rooms = new Map<string, Room>();
  get(code: string) { return this.rooms.get(code); }
  has(code: string) { return this.rooms.has(code); }
  set(room: Room) { this.rooms.set(room.code, room); }
  delete(code: string) { this.rooms.delete(code); }
  all() { return this.rooms.values(); }
  size() { return this.rooms.size; }
}
