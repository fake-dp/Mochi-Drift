import type { CharacterId } from '../data/characters';
import type { ItemId } from '../data/items';
import type { ItemWorldEvent } from '../sim/ItemWorld';

/**
 * 네트워크 메시지 정의 — 클라이언트·서버가 같은 타입을 쓴다 (기획서 §10.3).
 * 상태 동기화는 Colyseus 스키마(RaceState), 이벤트는 아래 메시지.
 */
export const ROOM_NAME = 'race';
export const MAX_PLAYERS = 8;
export const ROOM_CODE_LENGTH = 4;
/** 클라이언트 상태 전송 주기 (Hz) */
export const CLIENT_SEND_RATE = 20;
/** 레이스 첫 완주 후 나머지를 기다리는 최대 시간 (초) */
export const FINISH_GRACE_SEC = 45;
/** 카운트다운 시작까지 서버가 주는 준비 시간 (ms) */
export const COUNTDOWN_LEAD_MS = 1500;

export type RoomPhase = 'lobby' | 'countdown' | 'racing' | 'finished';
export type RaceRules = 'items' | 'speed';

export interface JoinOptions {
  name: string;
  characterId: CharacterId;
  /** 카트 스킨 */
  skinId?: string;
  /** 빠른 매칭으로 들어온 방인지 (비공개 방 코드 방과 구분) */
  quick?: boolean;
  /** 방 코드로 입장 */
  code?: string;
}

/** 클라이언트 → 서버: 자기 카트 상태 (20Hz) */
export interface KartNetState {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  slip: number;
  drifting: boolean;
  driftLevel: number;
  boosting: boolean;
  /** 리스폰 등 순간이동 (속도 검사 제외) */
  teleport?: boolean;
}

export interface BotNetState extends KartNetState {
  id: string;
}

/** 클라이언트 → 서버 메시지 */
export interface ClientMessages {
  state: KartNetState;
  bots: BotNetState[];
  use: Record<string, never>;
  /** 방장이 조종하는 봇의 아이템 사용 */
  botUse: { id: string };
  ready: { ready: boolean };
  config: { trackId?: string; rules?: RaceRules; laps?: number };
  fillBots: Record<string, never>;
  clearBots: Record<string, never>;
  start: Record<string, never>;
  next: Record<string, never>;
}

/** 서버 → 클라이언트 이벤트 */
export type ServerEvent =
  | { t: 'item'; ev: ItemWorldEvent }
  | { t: 'lap'; id: string; lap: number; lapTime: number }
  | { t: 'finish'; id: string; rank: number; time: number }
  | { t: 'raceEnd'; standings: Array<{ id: string; rank: number; time: number | null }> }
  | { t: 'error'; message: string };

export interface ServerMessages {
  ev: ServerEvent;
}

/** 플레이어 슬롯 직렬화 */
export function slotsToString(slots: ReadonlyArray<ItemId | null>): string {
  return slots.map((s) => s ?? '').join(',');
}

export function slotsFromString(s: string): Array<ItemId | null> {
  if (!s) return [null, null];
  return s.split(',').map((v) => (v ? (v as ItemId) : null));
}

/** 방 코드: 혼동되는 글자(0/O, 1/I) 제외 */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeRoomCode(rand: () => number = Math.random, length = ROOM_CODE_LENGTH): string {
  let s = '';
  for (let i = 0; i < length; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}

export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1').slice(0, ROOM_CODE_LENGTH);
}
