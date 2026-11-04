import { Color, Fog, Vector3 } from 'three';
import { getCharacter, type CharacterDef } from '@shared/data/characters';
import { getSkin, type KartSkin } from '@shared/data/skins';
import { KART_TUNING } from '@shared/data/kart';
import { RACE_RULES } from '@shared/data/race';
import { CLIENT_SEND_RATE, type BotNetState, type KartNetState, type ServerEvent } from '@shared/net/messages';
import { Countdown, LapTracker } from '@shared/race';
import { itemBoxPositions } from '@shared/sim/ItemWorld';
import { TrackPath, getTrack, type TrackData } from '@shared/track';
import { Autopilot } from '../ai/Autopilot';
import { BotDriver } from '../ai/BotDriver';
import { ItemSystem } from '../items/ItemSystem';
import type { NetClient, NetPlayer } from '../net/NetClient';
import { buildTrack } from '../tracks/TrackBuilder';
import type { Decor } from '../tracks/Decor';
import { Hazards } from '../tracks/Hazards';
import { HAZARD_RULES } from '@shared/data/hazards';
import { SPEED_MODE_DRIFT_THRESHOLD } from '@shared/data/bots';
import { audio } from '../audio';
import { Hud } from '../ui/Hud';
import { PauseScreen } from '../ui/PauseScreen';
import { formatTime } from '../ui/format';
import { ChaseCamera } from './ChaseCamera';
import { DriftSparks } from './DriftSparks';
import type { FrameInput } from './Input';
import { Physics } from './Physics';
import { PlayerKart, type Pose } from './PlayerKart';
import { RemoteKart } from './RemoteKart';
import type { World } from './World';
import type { QualitySettings } from './quality';

export interface OnlineRaceOptions {
  character: CharacterDef;
  autopilot: boolean;
  steerAssist: boolean;
  screenShake: boolean;
  playerSkin?: KartSkin;
  /** 서버가 raceEnd 를 보냈을 때 */
  onRaceEnd: (standings: Array<{ id: string; rank: number; time: number | null }>) => void;
}

interface LocalBot {
  kart: PlayerKart;
  driver: BotDriver;
}

const FIXED_DT = 1 / 60;

/**
 * 멀티플레이 레이스 (기획서 §10.3).
 * - 내 카트: 로컬 물리로 즉시 움직이고 20Hz 로 서버에 상태 전송
 * - 봇(내가 방장이면): 로컬에서 조종해 함께 전송
 * - 다른 플레이어·남의 봇: 서버 스냅샷을 100ms 지연 보간
 * - 랩·순위·아이템 획득/적중·완주: 서버가 결정 → 상태·이벤트로 반영
 */
export class OnlineRace {
  readonly path: TrackPath;
  readonly track: TrackData;
  readonly physics: Physics;
  readonly player: PlayerKart;
  readonly hud: Hud;
  readonly items: ItemSystem | null;
  readonly hazards: Hazards;
  readonly countdown = new Countdown();
  readonly bots = new Map<string, LocalBot>();
  readonly remotes = new Map<string, RemoteKart>();
  phase: 'countdown' | 'racing' | 'finished' = 'countdown';
  paused = false;
  autopilot: boolean;
  raceTime = 0;
  rank = 1;
  finishTime = -1;
  lapTimes: number[] = [];
  /** 시계 보정: 서버 시각 − 로컬 시각 (ms) */
  clockOffset = 0;
  private offsetInit = false;
  private readonly tracker: LapTracker;
  private readonly trackGroup;
  private readonly decor: Decor;
  private readonly camera: ChaseCamera;
  private readonly sparks: DriftSparks;
  private readonly autopilotCtl: Autopilot;
  private readonly visualPos = new Vector3();
  private readonly tmpPose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly assistInput = { throttle: 0, steer: 0, drift: false, throttlePressed: false };
  private pauseScreen: PauseScreen | null = null;
  private lookBack = false;
  private lastSteer = 0;
  private stepCount = 0;
  private sendEvery: number;
  private pendingTeleport = false;
  private autoItemHold = 0;
  private lapStart = 0;
  private gridPlaced = false;
  private readonly unsubscribe: () => void;
  private readonly netState: KartNetState = { x: 0, y: 0, z: 0, heading: 0, speed: 0, slip: 0, drifting: false, driftLevel: 0, boosting: false };
  private readonly botStates: BotNetState[] = [];
  /** 디버그 집계 */
  readonly stats = { sent: 0, events: 0, hits: 0 };

  private constructor(
    private readonly world: World,
    private readonly uiRoot: HTMLElement,
    private readonly quality: QualitySettings,
    private readonly net: NetClient,
    readonly options: OnlineRaceOptions,
    physics: Physics,
  ) {
    const state = net.state!;
    this.track = getTrack(state.trackId);
    const data = this.track;
    this.physics = physics;
    this.path = TrackPath.fromData(data, 1);
    this.autopilot = options.autopilot;
    this.sendEvery = Math.max(1, Math.round(1 / FIXED_DT / CLIENT_SEND_RATE));

    const built = buildTrack(data, this.path, { shadows: quality.shadows, propDensity: quality.level === 'low' ? 0.5 : 1 });
    this.trackGroup = built.group;
    this.decor = built.decor;
    world.scene.add(built.group);
    const sky = new Color(data.colors.sky);
    world.scene.background = sky;
    world.scene.fog = new Fog(sky, quality.viewDistance * 0.55, quality.viewDistance);
    physics.addStaticTrimesh(built.road.vertices, built.road.indices, { sensor: true });
    if (built.walls) physics.addStaticTrimesh(built.walls.vertices, built.walls.indices, { sensor: false });
    physics.addGroundBox(400, 0.5, 400, 0, data.groundY - 0.5, 0);

    this.hazards = new Hazards(data, this.path, data.width / 2, quality.shadows);
    world.scene.add(this.hazards.group);

    if (state.rules === 'items' && data.itemRows.length > 0) {
      this.items = new ItemSystem(this.path, data.width / 2, itemBoxPositions(data, this.path), quality.shadows, false);
      world.scene.add(this.items.group);
    } else {
      this.items = null;
    }

    // 내 카트 (서버가 준 그리드 위치)
    const me = net.me();
    const spawn: Pose = me ? { x: me.x, y: me.y, z: me.z, heading: me.heading } : { x: 0, y: 0, z: 0, heading: 0 };
    this.player = new PlayerKart(options.character, physics, this.path, data.width / 2, quality.shadows, spawn, options.playerSkin);
    this.player.isPlayer = true;
    this.player.netId = net.sessionId;
    this.player.name = me?.name ?? options.character.name;
    this.player.sim.controlEnabled = false;
    this.player.sim.gaugeEnabled = state.rules === 'speed';
    this.player.surfaceHook = (k, dt) => this.hazards.apply(k, dt);
    world.scene.add(this.player.view.root);
    this.items?.register(this.player);
    this.tracker = new LapTracker(this.path, data.checkpointCount, state.laps);

    this.sparks = new DriftSparks(quality.maxParticles);
    world.scene.add(this.sparks.points);
    this.autopilotCtl = new Autopilot(this.path);
    if (data.bumpers?.length) this.autopilotCtl.setObstacles(data.bumpers, HAZARD_RULES.bumperRadius);
    this.camera = new ChaseCamera(world.camera);
    this.visualPos.set(spawn.x, spawn.y, spawn.z);
    this.camera.snap(this.player.sim, this.visualPos, spawn.heading);

    this.hud = new Hud(uiRoot);
    this.hud.setLap(1, state.laps);
    this.hud.setRank(state.players.size, state.players.size);
    this.syncKarts();
    this.unsubscribe = net.onEvent((ev) => this.onServerEvent(ev));
  }

  static async create(world: World, uiRoot: HTMLElement, quality: QualitySettings, net: NetClient, options: OnlineRaceOptions): Promise<OnlineRace> {
    const physics = await Physics.create(FIXED_DT);
    return new OnlineRace(world, uiRoot, quality, net, options, physics);
  }

  get serverNow(): number {
    return Date.now() + this.clockOffset;
  }

  /** 모든 카트(아이템·회피 판단용) */
  private allKarts(): Array<PlayerKart | RemoteKart> {
    const out: Array<PlayerKart | RemoteKart> = [this.player];
    for (const b of this.bots.values()) out.push(b.kart);
    for (const r of this.remotes.values()) out.push(r);
    return out;
  }

  /** 서버 플레이어 목록에 맞춰 로컬 봇·원격 카트를 만들고 지운다 */
  private syncKarts(): void {
    const state = this.net.state;
    if (!state) return;
    const seen = new Set<string>();
    const myId = this.net.sessionId;
    state.players.forEach((p, id) => {
      if (id === myId) return;
      seen.add(id);
      const mineToDrive = p.isBot && p.ownerId === myId;
      if (mineToDrive) {
        if (this.remotes.has(id)) this.dropRemote(id);
        if (!this.bots.has(id)) {
          const kart = new PlayerKart(getCharacter(p.characterId), this.physics, this.path, this.track.width / 2, this.quality.shadows, { x: p.x, y: p.y, z: p.z, heading: p.heading });
          kart.netId = id;
          kart.name = p.name;
          kart.sim.controlEnabled = this.phase === 'racing';
          kart.sim.gaugeEnabled = this.net.state?.rules === 'speed';
          kart.surfaceHook = (k, dt2) => this.hazards.apply(k, dt2);
          this.world.scene.add(kart.view.root);
          this.items?.register(kart);
          const driver = new BotDriver(kart, this.path, 3, (Math.random() - 0.5) * (this.track.width - 6));
          driver.useHandler = (k) => this.net.send('botUse', { id: k.netId });
          if (this.net.state?.rules === 'speed') driver.autopilot.setDriftThreshold(SPEED_MODE_DRIFT_THRESHOLD);
          if (this.track.bumpers?.length) driver.autopilot.setObstacles(this.track.bumpers, HAZARD_RULES.bumperRadius);
          this.bots.set(id, { kart, driver });
        }
      } else {
        if (this.bots.has(id)) this.dropBot(id);
        if (!this.remotes.has(id)) {
          const r = new RemoteKart(id, getCharacter(p.characterId), this.quality.shadows, getSkin(p.skinId));
          r.name = p.name;
          r.snapTo(p.x, p.y, p.z, p.heading);
          this.world.scene.add(r.view.root);
          this.items?.register(r);
          this.remotes.set(id, r);
        }
      }
    });
    for (const id of Array.from(this.bots.keys())) if (!seen.has(id)) this.dropBot(id);
    for (const id of Array.from(this.remotes.keys())) if (!seen.has(id)) this.dropRemote(id);
  }

  private dropBot(id: string): void {
    const b = this.bots.get(id);
    if (!b) return;
    this.world.scene.remove(b.kart.view.root);
    this.bots.delete(id);
  }

  private dropRemote(id: string): void {
    const r = this.remotes.get(id);
    if (!r) return;
    this.world.scene.remove(r.view.root);
    this.remotes.delete(id);
  }

  // ---------------------------------------------------------------- 고정 스텝

  update(dt: number, input: FrameInput): void {
    const state = this.net.state;
    if (!state) return;
    // 시계 보정 (EMA)
    if (state.serverTime > 0) {
      const sample = state.serverTime - Date.now();
      if (!this.offsetInit) {
        this.clockOffset = sample;
        this.offsetInit = true;
      } else {
        this.clockOffset += (sample - this.clockOffset) * 0.05;
      }
    }
    if (input.pausePressed && this.phase !== 'finished') this.togglePause();
    // 멀티에서는 일시정지해도 세상은 흐른다 (메뉴만 띄움)
    this.lookBack = input.lookBack;
    this.syncKarts();

    const me = this.net.me();
    if (this.phase === 'countdown') {
      if (!this.gridPlaced && me) {
        this.player.teleport({ x: me.x, y: me.y, z: me.z, heading: me.heading });
        this.visualPos.set(me.x, me.y, me.z);
        this.camera.snap(this.player.sim, this.visualPos, me.heading);
        this.gridPlaced = true;
      }
      const elapsed = (this.serverNow - state.countdownAt) / 1000;
      this.countdown.syncTo(elapsed - dt);
      const prevNumber = this.countdown.number;
      const go = this.countdown.update(dt, input.throttle > 0);
      const n = this.countdown.number;
      if (n !== null) this.hud.showCenter(String(n), '', `count${n}`, 1.0);
      if (n !== null && n !== prevNumber) audio.play('count');
      if (go) audio.play('go');
      if (go || state.phase === 'racing') {
        this.phase = 'racing';
        this.raceTime = Math.max(0, elapsed - this.countdown.goTime);
        this.lapStart = this.raceTime;
        this.player.sim.controlEnabled = true;
        for (const b of this.bots.values()) b.kart.sim.controlEnabled = true;
        this.tracker.start(this.raceTime);
        this.hud.showCenter('GO!', '', 'go', RACE_RULES.goDisplaySec, 'go');
        if (go && this.countdown.startBoost) {
          this.player.sim.applyBoost(KART_TUNING.startBoostDuration);
          this.hud.showCenter('GO!', '출발 부스터!', 'go-boost', RACE_RULES.goDisplaySec + 0.4, 'go');
        }
      }
    } else {
      this.raceTime += dt;
    }

    const total = state.players.size;
    this.hazards.update(dt, this.raceTime);
    this.decor.update(dt, this.raceTime, this.player.sim.x, this.player.sim.y, this.player.sim.z);

    // 스피드전: 부스터 게이지 (로컬 판정 — 부스트는 로컬 상태)
    if (!this.items && this.phase === 'racing' && this.player.sim.gaugeEnabled) {
      if ((!this.autopilot && input.itemPressed) || (this.autopilot && this.player.sim.storedBoosts > 0 && !this.player.sim.boosting && !this.player.sim.drifting)) {
        if (this.player.sim.useGaugeBoost()) this.hud.showCenter('부스터!', '', `gauge${this.raceTime.toFixed(1)}`, 0.7, 'go');
      }
      for (const b of this.bots.values()) if (b.kart.sim.storedBoosts > 0 && !b.kart.sim.boosting && !b.kart.sim.drifting && Math.random() < dt * 0.5) b.kart.sim.useGaugeBoost();
    }
    // 아이템 사용 요청
    if (this.items && this.phase === 'racing') {
      const held = this.items.heldItem(this.player);
      if (!this.autopilot && input.itemPressed && held) this.net.send('use', {});
      if (this.autopilot && held) {
        this.autoItemHold += dt;
        if (this.autoItemHold > 2 && Math.random() < dt * 0.8) {
          this.net.send('use', {});
          this.autoItemHold = 0;
        }
      } else if (!held) this.autoItemHold = 0;
    }

    // 내 카트 입력
    const player = this.player;
    const useAuto = this.autopilot || this.phase === 'finished';
    let kartInput = useAuto ? this.autopilotCtl.compute(player.sim, player.progress, dt) : input;
    if (!useAuto && this.options.steerAssist) {
      const lateral = this.path.lateralOffset(player.sim.x, player.sim.z, player.pathIndex);
      const edge = this.track.width / 2 - 2.2;
      if (Math.abs(lateral) > edge) {
        const strength = Math.min(1, (Math.abs(lateral) - edge) / 2) * 0.45;
        this.assistInput.throttle = kartInput.throttle;
        this.assistInput.drift = kartInput.drift;
        this.assistInput.throttlePressed = kartInput.throttlePressed;
        this.assistInput.steer = Math.max(-1, Math.min(1, kartInput.steer + Math.sign(lateral) * strength));
        kartInput = this.assistInput;
      }
    }
    this.lastSteer = kartInput.steer;
    const wasRespawning = player.respawnTimer > 0;
    player.preStep(kartInput, dt);

    // 내 봇
    const all = this.allKarts();
    const myRaceDist = this.raceDistance(me, player.progress);
    for (const [id, b] of this.bots) {
      const p = state.players.get(id);
      const inp = b.driver.compute(dt, all, this.raceDistance(p, b.kart.progress), myRaceDist, this.phase === 'racing' ? this.items : null, p?.rank ?? total, total);
      if (this.phase === 'racing' && b.kart.stuckTime > 3) b.kart.requestRespawn();
      b.kart.preStep(inp, dt);
    }

    this.physics.step();
    player.postStep();
    if (wasRespawning && player.respawnTimer <= 0) {
      this.tracker.resetProgress();
      this.pendingTeleport = true;
    }
    for (const b of this.bots.values()) b.kart.postStep();
    if (player.lastImpact > 4 && this.options.screenShake) this.camera.bump(Math.min(1, player.lastImpact / 20));
    if (player.lastImpact > 6) audio.play('bump');
    {
      const ev = player.sim.events;
      if (ev.driftStarted) audio.play('drift1');
      if (ev.driftEnded !== null && ev.driftEnded > 0) audio.play('boost');
      if (ev.instantBoost) audio.play('instant');
      if (ev.gaugeEarned) audio.play('gauge');
      if (ev.hit === 'cry' || ev.hit === 'blanket' || ev.hit === 'hug') audio.play('hit');
      if (ev.hit === 'eat' || ev.hit === 'nap') audio.play('eat');
      if (ev.shieldPopped) audio.play('pop');
    }
    player.view.syncFromSim(player.sim, kartInput.steer);
    for (const b of this.bots.values()) b.kart.view.syncFromSim(b.kart.sim, 0);

    // 원격 카트 보간
    const now = this.serverNow;
    for (const [id, r] of this.remotes) {
      const p = state.players.get(id);
      if (p) r.push(p, state.serverTime || now);
      r.step(now);
      r.pathIndex = this.path.nearestIndex(r.sim.x, r.sim.z, r.pathIndex, 40, r.sim.y);
      r.progress = this.path.progressAt(r.sim.x, r.sim.z, r.pathIndex);
    }
    for (const [id, b] of this.bots) b.kart.rank = state.players.get(id)?.rank ?? total;
    player.rank = me?.rank ?? total;

    // 로컬 랩 추적 (복귀 지점용) — 공식 랩·순위는 서버
    if (this.phase !== 'countdown' && player.respawnTimer <= 0) {
      const lateral = this.path.lateralOffset(player.sim.x, player.sim.z, player.pathIndex);
      const ev = this.tracker.update(player.progress, lateral, this.track.width / 2, this.raceTime, dt);
      if (ev) {
        this.path.poseAt(this.tracker.checkpointDist(ev.checkpoint), this.tmpPose);
        player.respawnPose.x = this.tmpPose.x;
        player.respawnPose.y = this.tmpPose.y;
        player.respawnPose.z = this.tmpPose.z;
        player.respawnPose.heading = this.tmpPose.heading;
      }
    }

    // 아이템 시각 미러링
    if (this.items) {
      this.items.update(dt, all);
      for (const ev of this.items.drainEvents()) {
        if (ev.kart !== player) continue;
        if (ev.type === 'hit') this.hud.showCenter('엉엉!', `${ev.by?.name ?? ''}의 울음 폭탄`, `hit${this.raceTime.toFixed(1)}`, 1.2, 'small');
        else if (ev.type === 'eat') this.hud.showCenter('냠냠', '간식 미끼를 밟았다', `eat${this.raceTime.toFixed(1)}`, 1.2, 'small');
        else if (ev.type === 'shield-pop') this.hud.showCenter('퐁!', '보호막이 막아냈다', `pop${this.raceTime.toFixed(1)}`, 1.0, 'small');
      }
      if (me) this.items.setSlots(player, this.net.mySlots().slots, me.roulette);
    }

    // 불꽃
    for (const k of all) this.sparks.emit(k.sim, dt, k === player ? 1 : 0.5);
    this.sparks.update(dt);

    // 서버 순위·랩 반영
    if (me) {
      if (me.rank !== this.rank) {
        if (this.phase === 'racing' && me.rank < this.rank) {
          audio.play('overtake');
          if (me.rank === 1) {
            player.view.setExpression('first', 2.0);
            this.hud.showCenter('1등!', '', `first${this.raceTime.toFixed(1)}`, 1.0, 'go');
          } else {
            player.view.setExpression('overtake', 1.5);
            this.hud.showCenter('역전!', `${me.rank}위`, `ovt${this.raceTime.toFixed(1)}`, 0.9, 'small');
          }
        }
        this.rank = me.rank;
        this.hud.setRank(me.rank, total);
      }
      this.hud.setLap(Math.min(me.lap, state.laps), state.laps);
      if (me.finished && this.phase === 'racing') this.finish(me.finishTime);
    }

    // 상태 전송 (20Hz)
    this.stepCount += 1;
    if (this.stepCount % this.sendEvery === 0 && this.phase !== 'countdown') this.sendState();
    this.hud.update(dt);
  }

  private raceDistance(p: NetPlayer | undefined, progress: number): number {
    return ((p?.lap ?? 1) - 1) * this.path.totalLength + progress;
  }

  private sendState(): void {
    const s = this.player.sim;
    const n = this.netState;
    n.x = s.x;
    n.y = s.y;
    n.z = s.z;
    n.heading = s.heading;
    n.speed = s.speed;
    n.slip = s.slip;
    n.drifting = s.drifting;
    n.driftLevel = s.driftLevel;
    n.boosting = s.boosting;
    if (this.pendingTeleport) {
      n.teleport = true;
      this.pendingTeleport = false;
    } else delete n.teleport;
    this.net.send('state', n);
    this.stats.sent += 1;
    if (this.bots.size > 0) {
      this.botStates.length = 0;
      for (const [id, b] of this.bots) {
        const bs = b.kart.sim;
        this.botStates.push({ id, x: bs.x, y: bs.y, z: bs.z, heading: bs.heading, speed: bs.speed, slip: bs.slip, drifting: bs.drifting, driftLevel: bs.driftLevel, boosting: bs.boosting });
      }
      this.net.send('bots', this.botStates);
    }
  }

  private onServerEvent(ev: ServerEvent): void {
    this.stats.events += 1;
    switch (ev.t) {
      case 'item':
        if (ev.ev.type === 'hit') this.stats.hits += 1;
        this.items?.applyRemote(ev.ev);
        break;
      case 'lap':
        if (ev.id === this.net.sessionId) {
          audio.play('lap');
          this.lapTimes.push(ev.lapTime);
          this.lapStart = this.raceTime;
          const laps = this.net.state?.laps ?? 3;
          const last = ev.lap === laps;
          this.hud.showCenter(last ? '마지막 랩!' : `${ev.lap}랩`, `랩 타임 ${formatTime(ev.lapTime)}`, `lap${ev.lap}`, 1.6, 'small');
        }
        break;
      case 'finish':
        if (ev.id === this.net.sessionId) this.finish(ev.time);
        break;
      case 'raceEnd':
        this.phase = 'finished';
        this.options.onRaceEnd(ev.standings);
        break;
      default:
        break;
    }
  }

  private finish(time: number): void {
    if (this.phase === 'finished') return;
    this.phase = 'finished';
    this.finishTime = time;
    audio.play('finish');
    this.player.view.setExpression(this.rank === 1 ? 'first' : 'overtake', 4);
    this.hud.showCenter('완주!', `${this.rank}위 · ${formatTime(time)}`, 'finish', RACE_RULES.resultDelaySec, '');
  }

  togglePause(): void {
    this.paused = !this.paused;
    if (this.paused) {
      this.pauseScreen = new PauseScreen(
        this.uiRoot,
        () => this.togglePause(),
        () => this.togglePause(),
      );
    } else {
      this.pauseScreen?.dispose();
      this.pauseScreen = null;
    }
  }

  // ---------------------------------------------------------------- 렌더

  render(alpha: number, frameDt: number): void {
    const player = this.player;
    player.view.flipped = player.flipped;
    player.view.update(player.sim, alpha, frameDt, player.groundNormal);
    for (const b of this.bots.values()) {
      b.kart.view.flipped = b.kart.flipped;
      b.kart.view.update(b.kart.sim, alpha, frameDt, b.kart.groundNormal);
    }
    this.camera.flipped = player.flipped;
    for (const r of this.remotes.values()) r.view.update(r.sim, alpha, frameDt);
    this.visualPos.copy(player.view.root.position);
    audio.updateEngine(player.sim.speed, player.sim.drifting, player.sim.boosting, this.phase !== 'countdown');
    this.camera.update(player.sim, this.visualPos, player.view.root.rotation.y, this.lookBack, frameDt);
    this.world.sun.position.set(this.visualPos.x + 40, 70, this.visualPos.z + 30);
    this.world.sun.target.position.copy(this.visualPos);
    this.hud.setKart(player.sim);
    this.hud.setStatus(player.sim, frameDt);
    if (this.items) {
      const inv = this.items.inventory(player);
      this.hud.setItems(inv.slots, inv.rouletteTimer, frameDt);
    }
    if (player.sim.gaugeEnabled) this.hud.setGauge(player.sim.boostGauge, player.sim.storedBoosts);
    const best = this.lapTimes.length ? Math.min(...this.lapTimes) : null;
    if (this.phase === 'racing') this.hud.setTimes(this.raceTime, this.raceTime - this.lapStart, best);
    else if (this.phase === 'finished') this.hud.setTimes(this.finishTime, 0, best);
    this.hud.setWrongWay(this.phase === 'racing' && this.tracker.wrongWay);
  }

  debugText(): string {
    const s = this.player.sim;
    const st = this.net.state;
    return (
      `online ${this.phase}  players ${st?.players.size ?? 0} (bots ${this.bots.size}, remotes ${this.remotes.size})  host ${this.net.isHost}\n` +
      `rank ${this.rank}  lap ${this.net.me()?.lap ?? 0}/${st?.laps ?? 0}  offset ${this.clockOffset.toFixed(0)}ms  sent ${this.stats.sent}  events ${this.stats.events}\n` +
      `speed ${(s.speed * 3.6).toFixed(0)} km/h  drift ${s.drifting ? `L${s.driftLevel}` : '-'}  boost ${s.boostTimer.toFixed(2)}  steer ${this.lastSteer.toFixed(2)}${this.autopilot ? ' [autopilot]' : ''}\n` +
      `item ${this.items?.heldItem(this.player) ?? '-'}  status${s.crying ? ' cry' : ''}${s.stunned ? ' stun' : ''}${s.shielded ? ' shield' : ''}`
    );
  }

  dispose(): void {
    this.unsubscribe();
    this.world.scene.remove(this.trackGroup);
    this.world.scene.remove(this.sparks.points);
    this.world.scene.remove(this.hazards.group);
    if (this.items) this.world.scene.remove(this.items.group);
    this.world.scene.remove(this.player.view.root);
    for (const id of Array.from(this.bots.keys())) this.dropBot(id);
    for (const id of Array.from(this.remotes.keys())) this.dropRemote(id);
    audio.updateEngine(0, false, false, false);
    this.hud.dispose();
    this.pauseScreen?.dispose();
    this.physics.dispose();
  }
}
