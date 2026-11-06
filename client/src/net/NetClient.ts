import { Client, type Room } from '@colyseus/sdk';
import type { CharacterId } from '@shared/data/characters';
import type { ItemId } from '@shared/data/items';
import { ROOM_NAME, makeRoomCode, normalizeRoomCode, slotsFromString, type ClientMessages, type RaceRules, type RoomPhase, type ServerEvent } from '@shared/net/messages';

/** 서버 스키마를 읽기 전용으로 보는 타입 (클라이언트는 스키마 클래스를 import 하지 않는다) */
export interface NetPlayer {
  id: string;
  name: string;
  characterId: CharacterId;
  skinId: string;
  isBot: boolean;
  ownerId: string;
  connected: boolean;
  ready: boolean;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  slip: number;
  drifting: boolean;
  driftLevel: number;
  boosting: boolean;
  crying: boolean;
  stunned: boolean;
  shielded: boolean;
  blanketed: boolean;
  hugged: boolean;
  napping: boolean;
  friend: boolean;
  floating: boolean;
  sticky: boolean;
  wet: boolean;
  magnet: boolean;
  lap: number;
  cpPassed: number;
  rank: number;
  finished: boolean;
  finishTime: number;
  slots: string;
  roulette: number;
}

export interface NetRoomState {
  phase: RoomPhase;
  code: string;
  hostId: string;
  trackId: string;
  rules: RaceRules;
  laps: number;
  countdownAt: number;
  serverTime: number;
  players: { get(id: string): NetPlayer | undefined; forEach(cb: (p: NetPlayer, id: string) => void): void; size: number };
  standings: ArrayLike<string> & Iterable<string>;
}

/** 서버 주소: `?server=` 쿼리 > 빌드 환경변수 VITE_SERVER_URL (Vercel 등 정적 배포) > 같은 호스트의 2567 포트 */
export function defaultServerUrl(): string {
  const q = new URLSearchParams(location.search).get('server');
  if (q) return q;
  const env = (import.meta as unknown as { env?: { VITE_SERVER_URL?: string } }).env?.VITE_SERVER_URL;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.hostname || 'localhost'}:2567`;
}

export interface NetSession {
  room: Room<NetRoomState>;
  sessionId: string;
}

/**
 * Colyseus 클라이언트 래퍼: 방 만들기 / 코드 입장 / 빠른 매칭, 메시지 전송, 이벤트 구독.
 */
export class NetClient {
  readonly client: Client;
  session: NetSession | null = null;
  private readonly eventHandlers = new Set<(ev: ServerEvent) => void>();
  private readonly leaveHandlers = new Set<(code: number) => void>();

  constructor(readonly url: string = defaultServerUrl()) {
    this.client = new Client(url);
  }

  get room(): Room<NetRoomState> | null {
    return this.session?.room ?? null;
  }

  get state(): NetRoomState | null {
    return (this.room?.state as NetRoomState | undefined) ?? null;
  }

  get sessionId(): string {
    return this.session?.sessionId ?? '';
  }

  get isHost(): boolean {
    return this.state?.hostId === this.sessionId;
  }

  skinId = 'classic';

  async createRoom(name: string, characterId: CharacterId): Promise<string> {
    const code = makeRoomCode();
    const room = await this.client.create<NetRoomState>(ROOM_NAME, { name, characterId, code, skinId: this.skinId });
    this.attach(room);
    return code;
  }

  async joinByCode(code: string, name: string, characterId: CharacterId): Promise<void> {
    const normalized = normalizeRoomCode(code);
    if (normalized.length < 4) throw new Error('방 코드는 4글자예요');
    const room = await this.client.join<NetRoomState>(ROOM_NAME, { name, characterId, code: normalized, skinId: this.skinId });
    this.attach(room);
  }

  async quickMatch(name: string, characterId: CharacterId): Promise<void> {
    const room = await this.client.joinOrCreate<NetRoomState>(ROOM_NAME, { name, characterId, quick: true, skinId: this.skinId });
    this.attach(room);
  }

  private attach(room: Room<NetRoomState>): void {
    this.session = { room, sessionId: room.sessionId };
    room.onMessage<ServerEvent>('ev', (ev) => {
      for (const h of this.eventHandlers) h(ev);
    });
    room.onLeave((code) => {
      this.session = null;
      for (const h of this.leaveHandlers) h(code);
    });
    room.onError((code, message) => {
      console.warn('[net] room error', code, message);
    });
  }

  onEvent(handler: (ev: ServerEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  onLeave(handler: (code: number) => void): () => void {
    this.leaveHandlers.add(handler);
    return () => this.leaveHandlers.delete(handler);
  }

  send<K extends keyof ClientMessages>(type: K, payload: ClientMessages[K]): void {
    this.room?.send(type, payload);
  }

  /** 스키마 상태가 한 번이라도 도착할 때까지 기다린다 */
  async waitForState(): Promise<NetRoomState> {
    const room = this.room;
    if (!room) throw new Error('방에 들어가 있지 않음');
    if (room.state && (room.state as NetRoomState).players) return room.state as NetRoomState;
    await new Promise<void>((resolve) => room.onStateChange.once(() => resolve()));
    return room.state as NetRoomState;
  }

  async leave(): Promise<void> {
    const room = this.room;
    this.session = null;
    if (room) {
      try {
        await room.leave(true);
      } catch {
        /* 이미 끊김 */
      }
    }
  }

  /** 플레이어 목록 배열 (순서: 입장 순) */
  players(): NetPlayer[] {
    const out: NetPlayer[] = [];
    this.state?.players.forEach((p) => out.push(p));
    return out;
  }

  me(): NetPlayer | undefined {
    return this.state?.players.get(this.sessionId);
  }

  mySlots(): { slots: Array<ItemId | null>; roulette: number } {
    const me = this.me();
    return { slots: slotsFromString(me?.slots ?? ''), roulette: me?.roulette ?? 0 };
  }
}
