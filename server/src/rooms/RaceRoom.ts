import { Room, type Client } from '@colyseus/core';
import { ArraySchema, MapSchema, Schema, type } from '@colyseus/schema';
import { CHARACTERS, type CharacterId } from '@shared/data/characters';
import { KART_SKINS } from '@shared/data/skins';
import { ITEM_RULES } from '@shared/data/items';
import { SERVER_TICK_RATE, RECONNECT_GRACE_SEC } from '@shared/config/network';
import { Countdown, LapTracker, computeRanking, type RankEntry } from '@shared/race';
import { ItemWorld, itemBoxPositions, type ItemActor } from '@shared/sim/ItemWorld';
import { TRACKS, TrackPath, getTrack } from '@shared/track';
import {
  COUNTDOWN_LEAD_MS,
  FINISH_GRACE_SEC,
  MAX_PLAYERS,
  makeRoomCode,
  normalizeRoomCode,
  slotsToString,
  type BotNetState,
  type ClientMessages,
  type JoinOptions,
  type KartNetState,
  type RaceRules,
  type ServerEvent,
} from '@shared/net/messages';
import { isFiniteState, isPlausibleMove, VALIDATION } from '@shared/net/validate';

/** 플레이어(또는 봇) 네트워크 상태 */
export class PlayerState extends Schema {
  @type('string') id = '';
  @type('string') name = '';
  @type('string') characterId: CharacterId = 'kong';
  @type('string') skinId = 'classic';
  @type('boolean') isBot = false;
  /** 봇을 조종하는 클라이언트 (방장) */
  @type('string') ownerId = '';
  @type('boolean') connected = true;
  @type('boolean') ready = false;
  @type('number') x = 0;
  @type('number') y = 0;
  @type('number') z = 0;
  @type('number') heading = 0;
  @type('number') speed = 0;
  @type('number') slip = 0;
  @type('boolean') drifting = false;
  @type('number') driftLevel = 0;
  @type('boolean') boosting = false;
  @type('boolean') crying = false;
  @type('boolean') stunned = false;
  @type('boolean') shielded = false;
  @type('boolean') blanketed = false;
  @type('boolean') hugged = false;
  @type('boolean') napping = false;
  @type('boolean') friend = false;
  @type('boolean') floating = false;
  @type('boolean') sticky = false;
  @type('boolean') wet = false;
  @type('boolean') magnet = false;
  @type('number') lap = 1;
  @type('number') cpPassed = 0;
  @type('number') rank = 1;
  @type('boolean') finished = false;
  @type('number') finishTime = -1;
  /** 아이템 슬롯 "a,b" */
  @type('string') slots = ',';
  @type('number') roulette = 0;
}

export class RaceState extends Schema {
  @type('string') phase = 'lobby';
  @type('string') code = '';
  @type('string') hostId = '';
  @type('string') trackId = 'practice';
  @type('string') rules: RaceRules = 'items';
  @type('number') laps = 3;
  /** 카운트다운이 시작되는 서버 시각 (ms) */
  @type('number') countdownAt = 0;
  /** 서버 시각 (ms), 틱마다 갱신 — 클라이언트 시계 보정용 */
  @type('number') serverTime = 0;
  @type({ map: PlayerState }) players = new MapSchema<PlayerState>();
  /** 순위 순서의 id */
  @type(['string']) standings = new ArraySchema<string>();
}

interface ServerKart {
  state: PlayerState;
  tracker: LapTracker;
  pathIndex: number;
  progress: number;
  /** 상태 효과 타이머 (서버 판정용) */
  cry: number;
  stun: number;
  invuln: number;
  shield: number;
  blanket: number;
  hug: number;
  nap: number;
  friend: number;
  float: number;
  sticky: number;
  wet: number;
  magnet: number;
  lastUpdate: number;
  strikes: number;
  lastValid: { x: number; z: number };
}

/**
 * 레이스 방 — 서버 권한: 랩·순위·아이템 획득/적중·결과 (기획서 §10.3).
 * 위치는 클라이언트가 보내고 속도 상한·순간이동을 검사한다. 봇은 방장 클라이언트가 조종한다.
 */
export class RaceRoom extends Room<{ state: RaceState; metadata: { code: string; quick: boolean } }> {
  override maxClients = MAX_PLAYERS;
  private path!: TrackPath;
  private items: ItemWorld | null = null;
  private karts = new Map<string, ServerKart>();
  private countdown: Countdown | null = null;
  private raceTime = 0;
  private firstFinishAt = -1;
  private halfWidth = 7;
  private botCounter = 0;

  override onCreate(options: JoinOptions & { quick?: boolean }): void {
    const quick = Boolean(options.quick);
    const code = quick ? '' : normalizeRoomCode(options.code ?? '') || makeRoomCode();
    this.setState(new RaceState());
    this.state.code = code;
    void this.setMetadata({ code, quick });
    this.loadTrack(this.state.trackId, true);

    this.onMessage<ClientMessages['state']>('state', (client, msg) => this.onKartState(client.sessionId, msg, client.sessionId));
    this.onMessage<ClientMessages['bots']>('bots', (client, msg) => {
      if (client.sessionId !== this.state.hostId || !Array.isArray(msg)) return;
      for (const b of msg) {
        const p = this.state.players.get(b.id);
        if (p && p.isBot && p.ownerId === client.sessionId) this.onKartState(b.id, b, client.sessionId);
      }
    });
    this.onMessage('use', (client) => this.onUse(client.sessionId));
    this.onMessage<ClientMessages['botUse']>('botUse', (client, msg) => {
      const p = msg && this.state.players.get(msg.id);
      if (p && p.isBot && p.ownerId === client.sessionId) this.onUse(msg.id);
    });
    this.onMessage<ClientMessages['ready']>('ready', (client, msg) => {
      const p = this.state.players.get(client.sessionId);
      if (p && this.state.phase === 'lobby') p.ready = Boolean(msg?.ready);
    });
    this.onMessage<ClientMessages['config']>('config', (client, msg) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'lobby') return;
      if (msg.trackId && TRACKS[msg.trackId]) {
        this.state.trackId = msg.trackId;
        this.loadTrack(msg.trackId, true);
      }
      if (msg.rules === 'items' || msg.rules === 'speed') this.state.rules = msg.rules;
      if (typeof msg.laps === 'number' && msg.laps >= 1 && msg.laps <= 5) this.state.laps = Math.floor(msg.laps);
    });
    this.onMessage('fillBots', (client) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'lobby') return;
      this.fillBots();
    });
    this.onMessage('clearBots', (client) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'lobby') return;
      for (const [id, p] of this.state.players) if (p.isBot) this.removePlayer(id);
    });
    this.onMessage('start', (client) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'lobby') return;
      this.startCountdown();
    });
    this.onMessage('next', (client) => {
      if (client.sessionId !== this.state.hostId || this.state.phase !== 'finished') return;
      this.backToLobby();
    });

    this.setSimulationInterval(() => this.tick(), 1000 / SERVER_TICK_RATE);
  }

  /** 트랙 경로 준비. resetLaps 가 true 면 랩 수를 트랙 기본값으로 (트랙을 바꿀 때만) */
  private loadTrack(trackId: string, resetLaps: boolean): void {
    const data = getTrack(trackId);
    this.path = TrackPath.fromData(data, 1);
    this.halfWidth = data.width / 2;
    this.roofs = (data.roofs ?? []).map((r) => [r.from * this.path.totalLength, r.to * this.path.totalLength]);
    if (resetLaps) this.state.laps = data.laps;
  }

  private roofs: Array<[number, number]> = [];

  private isUnderRoof(progress: number): boolean {
    return this.roofs.some(([a, b]) => progress >= a && progress <= b);
  }

  override onJoin(client: Client, options?: JoinOptions): void {
    const p = new PlayerState();
    p.id = client.sessionId;
    p.name = (options?.name ?? '').toString().slice(0, 12) || `친구${this.state.players.size + 1}`;
    const cid = options?.characterId;
    p.characterId = cid && CHARACTERS.some((c) => c.id === cid) ? cid : 'kong';
    p.skinId = KART_SKINS.some((sk) => sk.id === options?.skinId) ? (options?.skinId as string) : 'classic';
    this.state.players.set(client.sessionId, p);
    if (!this.state.hostId) this.state.hostId = client.sessionId;
    // 레이스 중 입장은 관전 상태로 두고 다음 판부터 (완료 처리)
    if (this.state.phase !== 'lobby') {
      p.finished = true;
      p.finishTime = -1;
    }
  }

  /** 갑작스런 끊김: 레이스 중이면 30초 재접속 허용 (기획서 §6.3) */
  override onDrop(client: Client): void {
    const p = this.state.players.get(client.sessionId);
    if (!p) return;
    if (this.state.phase === 'lobby') return; // 로비에서는 바로 나간 것으로 (onLeave)
    p.connected = false;
    this.allowReconnection(client, RECONNECT_GRACE_SEC);
  }

  override onReconnect(client: Client): void {
    const p = this.state.players.get(client.sessionId);
    if (p) p.connected = true;
  }

  /** 실제로 떠남 (자발적 퇴장 또는 재접속 시간 초과) */
  override onLeave(client: Client): void {
    const p = this.state.players.get(client.sessionId);
    if (!p) return;
    if (this.state.phase !== 'lobby' && this.state.phase !== 'finished' && !p.connected) {
      // 재접속 실패 → 봇으로 대체
      this.convertToBot(client.sessionId);
      return;
    }
    this.removePlayer(client.sessionId);
  }

  private removePlayer(id: string): void {
    this.state.players.delete(id);
    this.karts.delete(id);
    this.items?.unregister(id);
    if (this.state.hostId === id) this.pickNewHost();
  }

  private pickNewHost(): void {
    const next = Array.from(this.state.players.values()).find((p) => !p.isBot && p.connected);
    this.state.hostId = next?.id ?? '';
    // 봇 소유권 이전
    for (const p of this.state.players.values()) if (p.isBot) p.ownerId = this.state.hostId;
    if (!this.state.hostId) {
      // 사람이 없으면 봇만 남은 방 → 정리
      for (const [id, p] of this.state.players) if (p.isBot) this.removePlayer(id);
    }
  }

  private convertToBot(id: string): void {
    const p = this.state.players.get(id);
    if (!p) return;
    p.isBot = true;
    p.connected = true;
    p.name = `${p.name}(봇)`;
    if (this.state.hostId === id) this.pickNewHost();
    p.ownerId = this.state.hostId;
    if (!this.state.hostId) this.removePlayer(id);
  }

  private fillBots(): void {
    const used = new Set(Array.from(this.state.players.values()).map((p) => p.characterId));
    const pool = CHARACTERS.filter((c) => !used.has(c.id)).concat(CHARACTERS);
    let k = 0;
    while (this.state.players.size < MAX_PLAYERS) {
      const c = pool[k++ % pool.length]!;
      const p = new PlayerState();
      p.id = `bot-${++this.botCounter}`;
      p.name = c.name;
      p.characterId = c.id;
      p.isBot = true;
      p.ownerId = this.state.hostId;
      p.ready = true;
      this.state.players.set(p.id, p);
    }
  }

  // ---------------------------------------------------------------- 레이스 진행

  private startCountdown(): void {
    const data = getTrack(this.state.trackId);
    this.loadTrack(this.state.trackId, false);
    if (!this.state.laps) this.state.laps = data.laps;
    this.karts.clear();
    this.items = this.state.rules === 'items' ? new ItemWorld(this.path, this.halfWidth, itemBoxPositions(data, this.path)) : null;
    this.state.standings.clear();
    let gridIndex = 0;
    // 그리드: 봇 먼저, 사람은 뒤 (1인 모드와 같은 규칙)
    const ordered = [...Array.from(this.state.players.values()).filter((p) => p.isBot), ...Array.from(this.state.players.values()).filter((p) => !p.isBot)];
    for (const p of ordered) {
      p.ready = false;
      p.finished = false;
      p.finishTime = -1;
      p.lap = 1;
      p.cpPassed = 0;
      p.rank = ordered.length;
      p.slots = ',';
      p.roulette = 0;
      p.crying = p.stunned = p.shielded = p.blanketed = p.hugged = p.napping = p.friend = false;
      p.floating = p.sticky = p.wet = p.magnet = false;
      const pose = this.gridPose(gridIndex++, data.gridStartOffset);
      p.x = pose.x;
      p.y = pose.y;
      p.z = pose.z;
      p.heading = pose.heading;
      p.speed = 0;
      const tracker = new LapTracker(this.path, data.checkpointCount, this.state.laps);
      this.karts.set(p.id, {
        state: p,
        tracker,
        pathIndex: this.path.nearestIndex(p.x, p.z, undefined, 40, p.y),
        progress: 0,
        cry: 0,
        stun: 0,
        invuln: 0,
        shield: 0,
        blanket: 0,
        hug: 0,
        nap: 0,
        friend: 0,
        float: 0,
        sticky: 0,
        wet: 0,
        magnet: 0,
        lastUpdate: this.clock.currentTime,
        strikes: 0,
        lastValid: { x: p.x, z: p.z },
      });
      this.items?.register(p.id);
    }
    this.countdown = new Countdown();
    this.raceTime = 0;
    this.firstFinishAt = -1;
    this.state.countdownAt = this.clock.currentTime + COUNTDOWN_LEAD_MS;
    this.state.phase = 'countdown';
  }

  private gridPose(gridIndex: number, gridStartOffset: number): { x: number; y: number; z: number; heading: number } {
    const row = Math.floor(gridIndex / 2);
    const col = gridIndex % 2;
    const p = { x: 0, y: 0, z: 0, heading: 0 };
    this.path.poseAt(-gridStartOffset - row * 4.5, p);
    const nx = Math.cos(p.heading);
    const nz = -Math.sin(p.heading);
    const off = col === 0 ? 2.4 : -2.4;
    p.x += nx * off;
    p.z += nz * off;
    return p;
  }

  private backToLobby(): void {
    this.state.phase = 'lobby';
    this.state.standings.clear();
    this.karts.clear();
    this.items = null;
    for (const p of this.state.players.values()) {
      p.finished = false;
      p.finishTime = -1;
      p.lap = 1;
      p.cpPassed = 0;
      p.ready = p.isBot;
      p.slots = ',';
    }
  }

  private onKartState(id: string, msg: KartNetState | BotNetState, senderId: string): void {
    const p = this.state.players.get(id);
    if (!p || !msg || !isFiniteState(msg)) return;
    if (!p.isBot && id !== senderId) return;
    const now = this.clock.currentTime;
    const kart = this.karts.get(id);
    if (kart && this.state.phase !== 'lobby') {
      const elapsed = (now - kart.lastUpdate) / 1000;
      if (!isPlausibleMove(kart.lastValid, msg, elapsed)) {
        kart.strikes += 1;
        if (kart.strikes >= VALIDATION.maxStrikes) {
          // 되돌리기: 마지막 유효 위치 유지
          kart.strikes = 0;
        }
        return;
      }
      kart.strikes = 0;
      kart.lastValid.x = msg.x;
      kart.lastValid.z = msg.z;
      kart.lastUpdate = now;
      if (msg.teleport) kart.tracker.resetProgress();
    }
    p.x = msg.x;
    p.y = msg.y;
    p.z = msg.z;
    p.heading = msg.heading;
    p.speed = msg.speed;
    p.slip = msg.slip;
    p.drifting = Boolean(msg.drifting);
    p.driftLevel = Number(msg.driftLevel) || 0;
    p.boosting = Boolean(msg.boosting);
  }

  private actorOf(k: ServerKart): ItemActor {
    const p = k.state;
    return {
      id: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
      heading: p.heading,
      speed: p.speed,
      shielded: k.shield > 0,
      invulnerable: k.invuln > 0,
      inactive: !p.connected,
      luck: CHARACTERS.find((c) => c.id === p.characterId)?.stats.luck ?? 3,
      pathIndex: k.pathIndex,
      progress: k.progress,
      rank: p.rank,
      underRoof: this.isUnderRoof(k.progress),
    };
  }

  private onUse(id: string): void {
    if (this.state.phase !== 'racing' || !this.items) return;
    const kart = this.karts.get(id);
    if (!kart) return;
    this.items.use(this.actorOf(kart), kart.state.rank, this.karts.size);
  }

  private emit(ev: ServerEvent): void {
    this.broadcast('ev', ev);
  }

  private tick(): void {
    const now = this.clock.currentTime;
    this.state.serverTime = now;
    const dt = 1 / SERVER_TICK_RATE;

    if (this.state.phase === 'countdown' && this.countdown) {
      if (now >= this.state.countdownAt) {
        const go = this.countdown.update(dt, false);
        if (go) {
          this.state.phase = 'racing';
          this.raceTime = 0;
          for (const k of this.karts.values()) k.tracker.start(0);
        }
      }
      return;
    }
    if (this.state.phase !== 'racing') return;
    this.raceTime += dt;

    // 랩·체크포인트
    for (const k of this.karts.values()) {
      const p = k.state;
      k.pathIndex = this.path.nearestIndex(p.x, p.z, k.pathIndex, 40, p.y);
      k.progress = this.path.progressAt(p.x, p.z, k.pathIndex);
      if (k.tracker.finished) continue;
      const lateral = this.path.lateralOffset(p.x, p.z, k.pathIndex);
      const ev = k.tracker.update(k.progress, lateral, this.halfWidth, this.raceTime, dt);
      p.lap = k.tracker.lap;
      p.cpPassed = k.tracker.checkpointsPassed;
      if (!ev) continue;
      if (ev.type === 'lap') this.emit({ t: 'lap', id: p.id, lap: k.tracker.lap, lapTime: ev.lapTime ?? 0 });
      if (ev.type === 'finish') {
        p.finished = true;
        p.finishTime = k.tracker.finishTime;
        if (this.firstFinishAt < 0) this.firstFinishAt = this.raceTime;
      }
    }

    // 순위
    const entries: RankEntry[] = [];
    for (const k of this.karts.values()) {
      entries.push({
        id: k.state.id,
        finished: k.tracker.finished,
        finishTime: k.tracker.finishTime,
        lap: k.tracker.lap,
        checkpointsPassed: k.tracker.checkpointsPassed,
        distToNext: k.tracker.distToNext(k.progress),
      });
    }
    const ranking = computeRanking(entries);
    ranking.forEach((id, i) => {
      const k = this.karts.get(id);
      if (!k) return;
      if (k.state.rank !== i + 1) k.state.rank = i + 1;
      if (k.state.finished && k.state.finishTime >= 0 && !this.state.standings.includes(id)) {
        this.state.standings.push(id);
        this.emit({ t: 'finish', id, rank: i + 1, time: k.state.finishTime });
      }
    });

    // 상태 효과 타이머
    for (const k of this.karts.values()) {
      k.cry = Math.max(0, k.cry - dt);
      k.stun = Math.max(0, k.stun - dt);
      k.invuln = Math.max(0, k.invuln - dt);
      k.shield = Math.max(0, k.shield - dt);
      k.blanket = Math.max(0, k.blanket - dt);
      k.hug = Math.max(0, k.hug - dt);
      k.nap = Math.max(0, k.nap - dt);
      k.friend = Math.max(0, k.friend - dt);
      k.float = Math.max(0, k.float - dt);
      k.sticky = Math.max(0, k.sticky - dt);
      k.wet = Math.max(0, k.wet - dt);
      k.magnet = Math.max(0, k.magnet - dt);
      const p = k.state;
      const flags: Array<['crying' | 'stunned' | 'shielded' | 'blanketed' | 'hugged' | 'napping' | 'friend' | 'floating' | 'sticky' | 'wet' | 'magnet', boolean]> = [
        ['crying', k.cry > 0],
        ['stunned', k.stun > 0],
        ['shielded', k.shield > 0],
        ['blanketed', k.blanket > 0],
        ['hugged', k.hug > 0],
        ['napping', k.nap > 0],
        ['friend', k.friend > 0],
        ['floating', k.float > 0],
        ['sticky', k.sticky > 0],
        ['wet', k.wet > 0],
        ['magnet', k.magnet > 0],
      ];
      for (const [key, v] of flags) if (p[key] !== v) p[key] = v;
    }

    // 아이템
    if (this.items) {
      const actors = Array.from(this.karts.values()).map((k) => this.actorOf(k));
      for (const k of this.karts.values()) {
        if (k.tracker.finished) continue;
        this.items.tryPickup(this.actorOf(k), k.state.rank, this.karts.size);
      }
      this.items.update(dt, actors, true);
      for (const ev of this.items.drainEvents()) {
        const k = 'id' in ev ? this.karts.get(ev.id) : undefined;
        switch (ev.type) {
          case 'hit':
            if (k) {
              switch (ev.kind) {
                case 'cry':
                  k.cry = ev.duration;
                  break;
                case 'eat':
                  k.stun = ev.duration;
                  break;
                case 'blanket':
                  k.blanket = ev.duration;
                  break;
                case 'hug':
                  k.hug = ev.duration;
                  break;
                case 'nap':
                  k.nap = ev.duration;
                  break;
                case 'float':
                  k.float = ev.duration;
                  break;
                case 'sticky':
                  k.sticky = ev.duration;
                  break;
                case 'wet':
                  k.wet = ev.duration;
                  break;
                default:
                  break;
              }
              if (ev.kind === 'sticky') k.invuln = ITEM_RULES.stickyReHitSec;
              else if (ev.kind !== 'nap') k.invuln = ev.duration + ITEM_RULES.invulnAfterHitSec;
              k.shield = 0;
            }
            break;
          case 'shield-pop':
            if (k) {
              k.shield = 0;
              k.invuln = 1.0;
            }
            break;
          case 'use':
            if (k && ev.shieldDuration) k.shield = ev.shieldDuration;
            if (k && ev.friendDuration) {
              k.friend = ev.friendDuration;
              k.invuln = Math.max(k.invuln, ev.friendDuration);
            }
            if (k && ev.magnetDuration) k.magnet = ev.magnetDuration;
            break;
          default:
            break;
        }
        this.emit({ t: 'item', ev });
      }
      // 슬롯 동기화
      for (const k of this.karts.values()) {
        const inv = this.items.inventory(k.state.id);
        const s = slotsToString(inv.slots);
        if (k.state.slots !== s) k.state.slots = s;
        const r = Math.round(inv.rouletteTimer * 100) / 100;
        if (k.state.roulette !== r) k.state.roulette = r;
      }
    }

    // 종료: 사람이 모두 완주했거나, 첫 완주 후 유예 시간이 지나면
    const humans = Array.from(this.karts.values()).filter((k) => !k.state.isBot && k.state.connected);
    const allHumansDone = humans.length > 0 && humans.every((k) => k.tracker.finished);
    const graceOver = this.firstFinishAt >= 0 && this.raceTime - this.firstFinishAt > FINISH_GRACE_SEC;
    if (allHumansDone || graceOver || humans.length === 0) this.endRace(ranking);
  }

  private endRace(ranking: string[]): void {
    this.state.phase = 'finished';
    this.state.standings.clear();
    const standings = ranking.map((id, i) => {
      this.state.standings.push(id);
      const k = this.karts.get(id)!;
      return { id, rank: i + 1, time: k.tracker.finished ? k.tracker.finishTime : null };
    });
    this.emit({ t: 'raceEnd', standings });
  }
}

