import { Room, type Client } from '@colyseus/core';
import { Schema, MapSchema, type } from '@colyseus/schema';
import { SERVER_TICK_RATE } from '@shared/config/network';

/** 플레이어 한 명의 네트워크 상태 (M6에서 확장) */
export class PlayerState extends Schema {
  @type('string') name = '';
  @type('string') characterId = 'kong';
  @type('number') x = 0;
  @type('number') y = 0;
  @type('number') z = 0;
  @type('number') heading = 0;
}

export class RaceState extends Schema {
  @type('string') trackId = 'practice';
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
}

/**
 * 레이스 방 뼈대. M0에서는 입장/퇴장만 처리한다.
 * 랩·순위·아이템 판정은 M6에서 서버 권한으로 구현한다.
 */
export class RaceRoom extends Room<{ state: RaceState }> {
  override maxClients = 8;

  override onCreate(): void {
    this.setState(new RaceState());
    this.setSimulationInterval(() => this.tick(), 1000 / SERVER_TICK_RATE);
  }

  override onJoin(client: Client, options?: { name?: string; characterId?: string }): void {
    const player = new PlayerState();
    player.name = options?.name ?? `player-${client.sessionId.slice(0, 4)}`;
    player.characterId = options?.characterId ?? 'kong';
    this.state.players.set(client.sessionId, player);
  }

  override onLeave(client: Client): void {
    this.state.players.delete(client.sessionId);
  }

  private tick(): void {
    // M6: 위치 검증, 랩/순위 판정
  }
}
