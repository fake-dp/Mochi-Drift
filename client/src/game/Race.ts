import { Color, Fog, Vector3 } from 'three';
import { CHARACTERS, type CharacterDef } from '@shared/data/characters';
import type { KartSkin } from '@shared/data/skins';
import { KART_TUNING } from '@shared/data/kart';
import { RACE_RULES } from '@shared/data/race';
import { type BotDifficulty, RACE_KART_COUNT, SPEED_MODE_DRIFT_THRESHOLD } from '@shared/data/bots';
import { ITEMS } from '@shared/data/items';
import { Countdown, LapTracker, computeRanking, type RankEntry } from '@shared/race';
import { TrackPath, type TrackData } from '@shared/track';
import { Autopilot } from '../ai/Autopilot';
import { BotDriver } from '../ai/BotDriver';
import { ItemSystem, type ItemEvent } from '../items/ItemSystem';
import { itemBoxPositions } from '@shared/sim/ItemWorld';
import { JUMP_RAMP_LENGTH } from '../tracks/TrackBuilder';
import { buildTrack } from '../tracks/TrackBuilder';
import type { Decor } from '../tracks/Decor';
import { Hazards } from '../tracks/Hazards';
import { HAZARD_RULES } from '@shared/data/hazards';
import { audio } from '../audio';
import { GHOST_INTERVAL, GhostKart, GhostRecorder, type GhostData } from './GhostKart';
import { Hud } from '../ui/Hud';
import { PauseScreen } from '../ui/PauseScreen';
import { ResultScreen, type StandingRow } from '../ui/ResultScreen';
import { formatTime } from '../ui/format';
import { ChaseCamera } from './ChaseCamera';
import { DriftSparks } from './DriftSparks';
import type { FrameInput } from './Input';
import { Physics } from './Physics';
import { PlayerKart, type Pose } from './PlayerKart';
import type { World } from './World';
import type { QualitySettings } from './quality';

export type RacePhase = 'countdown' | 'racing' | 'finished';

export interface RaceOptions {
  track: TrackData;
  character: CharacterDef;
  laps?: number;
  /** 플레이어를 자동 조향으로 (데모·스모크) */
  autopilot: boolean;
  /** 봇 수 (0~7). 기본 7 */
  botCount: number;
  /** 봇 난이도 1~5 */
  botDifficulty: BotDifficulty;
  /** 아이템 사용 여부 (스피드전이면 false) */
  items: boolean;
  /** 스피드전: 부스터 게이지 규칙 (아이템 대신) */
  gauge?: boolean;
  /** 난수 시드 (재현용). 없으면 Math.random */
  seed?: number;
  /** 'race': 카운트다운·랩·완주. 'free': 바로 주행, 완주 없음 (튜토리얼·연습) */
  mode?: 'race' | 'free';
  /** 완주 후(결과 지연 뒤) 호출. 있으면 Race 는 자체 결과 화면을 띄우지 않는다 */
  onFinish?: (summary: RaceSummaryData) => void;
  /** 매 고정 스텝 뒤 호출 (튜토리얼 미션 판정) */
  onStep?: (race: Race, dt: number) => void;
  /** 조향 보조: 벽에 가까워지면 안쪽으로 살짝 (접근성) */
  steerAssist?: boolean;
  /** 충돌 시 카메라 흔들림 */
  screenShake?: boolean;
  /** 플레이어 카트 스킨 */
  playerSkin?: KartSkin;
  /** 타임어택: 봇 없음·아이템 없음, 고스트 기록·재생 */
  timeAttack?: { ghost: GhostData | null };
}

/** 완주 요약 (스테이지 별·기록·결과 화면) */
export interface RaceSummaryData {
  rank: number;
  total: number;
  totalTime: number;
  lapTimes: number[];
  bestLap: number | null;
  stats: PlayerKart['stats'];
  standings: StandingRow[];
  ledLastLap: boolean;
  pressHits: number;
  shortcutTaken: boolean;
  gaugeBoosts: number;
  boostPads: number;
  bumperHits: number;
  jumps: number;
  cannons: number;
  /** 타임어택 고스트 기록 */
  ghost?: GhostData;
  trackName: string;
  characterName: string;
}

/** 결정적 난수 (시드가 있을 때) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 레이스 한 판: 카운트다운 → 주행(랩·체크포인트·순위·아이템) → 완주 → 결과 화면.
 * 플레이어 1대 + 봇 최대 7대. M6 네트워크 플레이어도 karts 배열에 추가되는 구조.
 */
export class Race {
  readonly path: TrackPath;
  readonly physics: Physics;
  readonly karts: PlayerKart[] = [];
  readonly trackers: LapTracker[] = [];
  readonly bots: BotDriver[] = [];
  readonly player: PlayerKart;
  readonly countdown = new Countdown();
  readonly hud: Hud;
  readonly items: ItemSystem | null;
  readonly hazards: Hazards;
  readonly totalLaps: number;
  phase: RacePhase = 'countdown';
  paused = false;
  autopilot: boolean;
  /** 플레이어 현재 순위 (1부터) */
  rank = 1;
  /** 완주 후 레이스 시간 (결과 화면용) */
  finishTime = 0;
  /** GO 이후 경과 시간 (일시정지 중엔 멈춤) */
  raceTime = 0;
  /** 현재 순위 순서의 카트 인덱스 */
  ranking: number[] = [];
  /** 레이스 전체 아이템 집계 (디버그·스모크) */
  readonly itemStats = { pickups: 0, uses: 0, hits: 0, eats: 0, shieldPops: 0 };
  /** 마지막 랩 내내 1위였는지 (별 조건) */
  ledLastLap = false;
  /** 점프대 위치 (m) */
  private readonly jumpPadDists: Array<{ dist: number; strength: number }> = [];
  private finishSent = false;
  /** 마지막으로 꺼낸 아이템 이벤트 (onStep 훅에서 읽는다) */
  lastItemEvents: ItemEvent[] = [];

  private readonly trackGroup;
  private readonly decor: Decor;
  private readonly camera: ChaseCamera;
  private readonly sparks: DriftSparks;
  private readonly autopilotCtl: Autopilot;
  private readonly visualPos = new Vector3();
  private readonly rankEntries: RankEntry[] = [];
  private readonly tmpPose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly rand: () => number;
  private result: ResultScreen | null = null;
  private pauseScreen: PauseScreen | null = null;
  private resultTimer = 0;
  private lookBack = false;
  private lastSteer = 0;
  private autoItemHold = 0;
  private ghost: GhostKart | null = null;
  private ghostRecorder: GhostRecorder | null = null;
  private lastRank = 0;
  private readonly assistInput = { throttle: 0, steer: 0, drift: false, throttlePressed: false };
  private onRestart: (() => void) | null = null;
  /** 완주 순서 (카트 인덱스) */
  private readonly finishOrder: number[] = [];

  private constructor(
    private readonly world: World,
    private readonly uiRoot: HTMLElement,
    private readonly quality: QualitySettings,
    readonly options: RaceOptions,
    physics: Physics,
  ) {
    const data = options.track;
    this.physics = physics;
    this.path = TrackPath.fromData(data, 1);
    this.totalLaps = options.laps ?? data.laps;
    this.autopilot = options.autopilot;
    this.rand = options.seed !== undefined ? mulberry32(options.seed) : Math.random;

    // 트랙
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

    // 트랙 기믹
    this.hazards = new Hazards(data, this.path, data.width / 2, quality.shadows);
    world.scene.add(this.hazards.group);

    // 아이템
    if (options.items && data.itemRows.length > 0) {
      this.items = new ItemSystem(this.path, data.width / 2, itemBoxPositions(data, this.path), quality.shadows, true, this.rand);
      world.scene.add(this.items.group);
    } else {
      this.items = null;
    }

    // 출발 그리드: 2열 × 4행, 플레이어는 맨 뒤 (기획서 §13 결정)
    const botCount = Math.max(0, Math.min(RACE_KART_COUNT - 1, options.botCount));
    const total = botCount + 1;
    const botCharacters = CHARACTERS.filter((c) => c.id !== options.character.id).slice(0, botCount);
    const spawnPose = (gridIndex: number): Pose => {
      const row = Math.floor(gridIndex / 2);
      const col = gridIndex % 2;
      const p: Pose = { x: 0, y: 0, z: 0, heading: 0 };
      this.path.poseAt(-data.gridStartOffset - row * 4.5, p);
      const nx = Math.cos(p.heading);
      const nz = -Math.sin(p.heading);
      const off = col === 0 ? 2.4 : -2.4;
      p.x += nx * off;
      p.z += nz * off;
      return p;
    };

    botCharacters.forEach((c, i) => {
      const kart = new PlayerKart(c, physics, this.path, data.width / 2, quality.shadows, spawnPose(i));
      kart.sim.controlEnabled = false;
      this.addKart(kart);
      const laneOffset = (this.rand() - 0.5) * (data.width - 6);
      const driver = new BotDriver(kart, this.path, options.botDifficulty, laneOffset, this.rand);
      if (options.gauge) driver.autopilot.setDriftThreshold(SPEED_MODE_DRIFT_THRESHOLD);
      if (data.bumpers?.length) driver.autopilot.setObstacles(data.bumpers, HAZARD_RULES.bumperRadius);
      this.bots.push(driver);
    });

    const player = new PlayerKart(options.character, physics, this.path, data.width / 2, quality.shadows, spawnPose(total - 1), options.playerSkin);
    player.isPlayer = true;
    player.sim.controlEnabled = false;
    this.addKart(player);
    this.player = player;

    this.sparks = new DriftSparks(quality.maxParticles);
    world.scene.add(this.sparks.points);
    this.autopilotCtl = new Autopilot(this.path);
    if (data.bumpers?.length) this.autopilotCtl.setObstacles(data.bumpers, HAZARD_RULES.bumperRadius);
    if (options.gauge) this.autopilotCtl.setDriftThreshold(SPEED_MODE_DRIFT_THRESHOLD);

    this.camera = new ChaseCamera(world.camera);
    this.visualPos.set(player.sim.x, player.sim.y, player.sim.z);
    this.camera.snap(player.sim, this.visualPos, player.sim.heading);
    world.sun.target.position.set(player.sim.x, 0, player.sim.z);

    this.hud = new Hud(uiRoot);
    this.hud.setLap(1, this.totalLaps);
    this.hud.setRank(total, total);
    this.rank = total;
    this.lastRank = total;
    this.ranking = this.karts.map((_, i) => i);
    // 타임어택 고스트
    if (options.timeAttack) {
      this.ghostRecorder = new GhostRecorder();
      if (options.timeAttack.ghost) {
        const g = options.timeAttack.ghost;
        const ch = CHARACTERS.find((c) => c.id === g.characterId) ?? options.character;
        this.ghost = new GhostKart(ch, g, false);
        world.scene.add(this.ghost.view.root);
      }
      this.hud.setMode('time-attack');
    }
    for (const pad of data.jumpPads ?? []) this.jumpPadDists.push({ dist: pad.at * this.path.totalLength, strength: pad.strength });

    if (options.mode === 'free') {
      // 자유 주행: 카운트다운 없이 바로, 랩·순위 표시는 숨긴다
      this.phase = 'racing';
      for (const k of this.karts) k.sim.controlEnabled = true;
      for (const t of this.trackers) t.start(0);
      this.hud.setMode('free');
    }
  }

  get isFree(): boolean {
    return this.options.mode === 'free';
  }

  static async create(world: World, uiRoot: HTMLElement, quality: QualitySettings, options: RaceOptions, fixedDt: number): Promise<Race> {
    const physics = await Physics.create(fixedDt);
    return new Race(world, uiRoot, quality, options, physics);
  }

  setRestartHandler(fn: () => void): void {
    this.onRestart = fn;
  }

  private addKart(kart: PlayerKart): void {
    this.karts.push(kart);
    kart.sim.gaugeEnabled = Boolean(this.options.gauge);
    kart.onBumper = () => {
      if (kart !== this.player) return;
      audio.play('jump');
      if (this.options.screenShake !== false) this.camera.bump(0.5);
      kart.view.hop();
    };
    kart.onCannon = () => {
      if (kart !== this.player) return;
      audio.play('boost');
      this.hud.showCenter('발사!', '', `cannon${this.raceTime.toFixed(1)}`, 0.8, 'go');
      if (this.options.screenShake !== false) this.camera.bump(0.8);
    };
    kart.surfaceHook = (k, dt) => this.hazards.apply(k, dt);
    this.trackers.push(new LapTracker(this.path, this.options.track.checkpointCount, this.totalLaps));
    this.world.scene.add(kart.view.root);
    this.items?.register(kart);
  }

  get playerIndex(): number {
    return this.karts.indexOf(this.player);
  }

  get playerTracker(): LapTracker {
    return this.trackers[this.playerIndex]!;
  }

  /** 카트의 레이스 거리 (랩 × 길이 + 진행도). 러버밴딩·순위 보조 */
  raceDistance(i: number): number {
    const t = this.trackers[i]!;
    return (t.lap - 1) * this.path.totalLength + this.karts[i]!.progress;
  }

  rankOfKart(i: number): number {
    return this.ranking.indexOf(i) + 1;
  }

  // ---------------------------------------------------------------- 고정 스텝

  update(dt: number, input: FrameInput): void {
    if (input.pausePressed && this.phase !== 'finished') this.togglePause();
    if (this.paused) return;
    if (this.phase === 'finished' && input.confirmPressed && this.result) {
      this.onRestart?.();
      return;
    }
    this.lookBack = input.lookBack;

    if (this.phase === 'countdown') this.updateCountdown(dt, input);
    else this.raceTime += dt;

    const player = this.player;
    const playerIdx = this.playerIndex;
    const total = this.karts.length;

    // 아이템 사용 (플레이어) / 스피드전 부스터 게이지
    if (this.items && this.phase === 'racing' && !this.autopilot && input.itemPressed) {
      if (this.items.use(player, this.rank, total)) player.stats.itemsUsed++;
    }
    if (this.options.gauge && this.phase === 'racing') {
      if ((!this.autopilot && input.itemPressed) || (this.autopilot && player.sim.storedBoosts > 0 && !player.sim.boosting && !player.sim.drifting)) {
        if (player.sim.useGaugeBoost()) this.hud.showCenter('부스터!', '', `gauge${this.raceTime.toFixed(1)}`, 0.7, 'go');
      }
      // 봇도 보관한 부스터를 직선에서 쓴다
      for (const b of this.bots) if (b.kart.sim.storedBoosts > 0 && !b.kart.sim.boosting && !b.kart.sim.drifting && this.rand() < dt * 0.5) b.kart.sim.useGaugeBoost();
    }

    // 기믹 물체 이동 (레이스 시간 기준) + 장식 애니메이션
    this.hazards.update(dt, this.raceTime);
    this.decor.update(dt, this.raceTime, player.sim.x, player.sim.y, player.sim.z);

    // 입력 결정 → 물리 전 처리
    const playerRaceDist = this.raceDistance(playerIdx);
    const wasRespawning = this.karts.map((k) => k.respawnTimer > 0);
    this.karts.forEach((kart, i) => {
      let kartInput;
      if (kart === player) {
        const useAuto = this.autopilot || this.phase === 'finished';
        kartInput = useAuto ? this.autopilotCtl.compute(player.sim, player.progress, dt) : input;
        if (!useAuto && this.options.steerAssist) {
          // 조향 보조: 도로 가장자리 2.2 m 안쪽부터 중앙 쪽으로 밀어준다
          const lateral = this.path.lateralOffset(player.sim.x, player.sim.z, player.pathIndex);
          const edge = this.options.track.width / 2 - 2.2;
          if (Math.abs(lateral) > edge) {
            const strength = Math.min(1, (Math.abs(lateral) - edge) / 2) * 0.45;
            // 왼쪽(+)에 있으면 오른쪽(steer +)으로
            this.assistInput.throttle = kartInput.throttle;
            this.assistInput.drift = kartInput.drift;
            this.assistInput.throttlePressed = kartInput.throttlePressed;
            this.assistInput.steer = Math.max(-1, Math.min(1, kartInput.steer + Math.sign(lateral) * strength));
            kartInput = this.assistInput;
          }
        }
        if (useAuto && this.items && this.phase === 'racing' && this.items.heldItem(player)) {
          this.autoItemHold += dt;
          if (this.autoItemHold > 2 && this.rand() < dt * 0.8) {
            if (this.items.use(player, this.rank, total)) player.stats.itemsUsed++;
            this.autoItemHold = 0;
          }
        } else {
          this.autoItemHold = 0;
        }
        this.lastSteer = kartInput.steer;
      } else {
        const bot = this.bots[i]!;
        const before = this.items?.heldItem(kart);
        kartInput = bot.compute(dt, this.karts, this.raceDistance(i), playerRaceDist, this.phase === 'racing' ? this.items : null, this.rankOfKart(i), total);
        if (before && this.items && !this.items.heldItem(kart)) kart.stats.itemsUsed++;
        // 봇 막힘 → 복귀
        if (this.phase === 'racing' && kart.stuckTime > 3) kart.requestRespawn();
      }
      kart.preStep(kartInput, dt);
      kart.view.syncFromSim(kart.sim, kartInput.steer);
    });

    this.physics.step();

    this.karts.forEach((kart, i) => {
      kart.postStep();
      if (wasRespawning[i] && kart.respawnTimer <= 0) this.trackers[i]!.resetProgress();
      // 보호막이 충돌이 아닌 시간 만료로 끝난 경우는 조용히. 피격으로 터진 건 ItemSystem 이 처리.
      this.sparks.emit(kart.sim, dt, kart === player ? 1 : 0.5);
    });
    this.sparks.update(dt);
    if (player.lastImpact > 4 && this.options.screenShake !== false) this.camera.bump(Math.min(1, player.lastImpact / 20));
    if (player.lastImpact > 6) audio.play('bump');
    this.playerSounds(player);
    if (this.ghostRecorder && this.phase === 'racing') this.ghostRecorder.record(dt, player.sim.x, player.sim.y, player.sim.z, player.sim.heading);

    // 점프대: 쐐기 시작점을 앞으로 지나면 발사
    if (this.jumpPadDists.length) {
      const L = this.path.totalLength;
      for (const kart of this.karts) {
        if (kart.respawnTimer > 0) continue;
        let d = kart.progress - kart.prevProgress;
        if (d > L / 2) d -= L;
        if (d < -L / 2) d += L;
        if (d <= 0 || d > 25) continue;
        for (const pad of this.jumpPadDists) {
          const start = this.path.wrapDist(pad.dist - JUMP_RAMP_LENGTH);
          const ahead = this.path.wrapDist(start - kart.prevProgress);
          if (ahead <= d) kart.launch(pad.strength);
        }
      }
    }

    if (this.phase === 'racing') this.updateRacing(dt);
    else if (this.phase === 'finished') this.updateFinished(dt);
    this.hud.update(dt);
    this.options.onStep?.(this, dt);
  }

  private updateCountdown(dt: number, input: FrameInput): void {
    const prevNumber = this.countdown.number;
    const go = this.countdown.update(dt, input.throttle > 0);
    const n = this.countdown.number;
    if (n !== null) this.hud.showCenter(String(n), '', `count${n}`, 1.0);
    if (n !== null && n !== prevNumber) audio.play('count');
    if (go) {
      audio.play('go');
      this.phase = 'racing';
      this.raceTime = 0;
      for (const k of this.karts) k.sim.controlEnabled = true;
      for (const t of this.trackers) t.start(0);
      this.hud.showCenter('GO!', '', 'go', RACE_RULES.goDisplaySec, 'go');
      if (this.countdown.startBoost) {
        this.player.sim.applyBoost(KART_TUNING.startBoostDuration);
        this.hud.showCenter('GO!', '출발 부스터!', 'go-boost', RACE_RULES.goDisplaySec + 0.4, 'go');
      }
      // 봇 출발 부스터 (난이도별 확률)
      for (const bot of this.bots) {
        if (this.rand() < bot.params.startBoostChance) bot.kart.sim.applyBoost(KART_TUNING.startBoostDuration);
      }
    }
  }

  private updateRacing(dt: number): void {
    const raceTime = this.raceTime;
    const halfW = this.options.track.width / 2;
    const total = this.karts.length;
    this.karts.forEach((kart, i) => {
      const tracker = this.trackers[i]!;
      if (kart.respawnTimer > 0) return;
      const lateral = this.path.lateralOffset(kart.sim.x, kart.sim.z, kart.pathIndex);
      const ev = tracker.update(kart.progress, lateral, halfW, raceTime, dt);
      if (!ev) return;
      // 복귀 지점 = 마지막 체크포인트 (트랙 중앙, 진행 방향)
      this.path.poseAt(tracker.checkpointDist(ev.checkpoint), this.tmpPose);
      kart.respawnPose.x = this.tmpPose.x;
      kart.respawnPose.y = this.tmpPose.y;
      kart.respawnPose.z = this.tmpPose.z;
      kart.respawnPose.heading = this.tmpPose.heading;
      if (ev.type === 'finish') {
        this.finishOrder.push(i);
        if (kart !== this.player) kart.sim.controlEnabled = true; // 봇은 계속 달린다
      }
      if (kart !== this.player) return;
      if (ev.type === 'lap') {
        this.hud.setLap(tracker.lap, this.totalLaps);
        audio.play('lap');
        const last = tracker.lap === this.totalLaps;
        if (last) this.ledLastLap = this.rank === 1;
        if (!this.isFree) this.hud.showCenter(last ? '마지막 랩!' : `${tracker.lap}랩`, `랩 타임 ${formatTime(ev.lapTime)}`, `lap${tracker.lap}`, 1.6, 'small');
      } else if (ev.type === 'finish') {
        this.finish(tracker.finishTime);
      }
    });
    this.updateRank();
    if (this.playerTracker.lap === this.totalLaps && this.rank !== 1) this.ledLastLap = false;

    // 아이템: 상자 획득, 투사체 이동·적중
    if (this.items) {
      this.karts.forEach((kart, i) => {
        if (kart.respawnTimer > 0) return;
        this.items!.tryPickup(kart, this.rankOfKart(i), total);
      });
      this.items.update(dt, this.karts);
      this.lastItemEvents = this.items.drainEvents();
      for (const ev of this.lastItemEvents) {
        if (ev.type === 'pickup') this.itemStats.pickups++;
        else if (ev.type === 'use') this.itemStats.uses++;
        else if (ev.type === 'hit') this.itemStats.hits++;
        else if (ev.type === 'eat') this.itemStats.eats++;
        else if (ev.type === 'shield-pop') this.itemStats.shieldPops++;
        if (ev.kart !== this.player) continue;
        if (ev.type === 'pickup') audio.play('pickup');
        else if (ev.type === 'roulette') audio.play('roulette');
        else if (ev.type === 'use') audio.play(ev.item === 'bubble-shield' ? 'shield' : 'use');
        if (ev.type === 'hit') {
          const who = ev.by?.name ?? '';
          const [title, sub] =
            ev.item === 'bubble-gun' ? ['둥둥~', `${who}의 비눗방울`] : ev.item === 'honey-pot' ? ['끈적끈적!', `${who}의 꿀 웅덩이`] : ev.item === 'rain-shower' ? ['소나기!', `${who}의 소나기, 미끌미끌`] : ev.item === 'blanket' ? ['이불!', `${who}의 이불`] : ['엉엉!', `${who}의 울음 폭탄`];
          this.hud.showCenter(title, sub, `hit${raceTime.toFixed(1)}`, 1.2, 'small');
        }
        else if (ev.type === 'eat') this.hud.showCenter('냠냠', '간식 미끼를 밟았다', `eat${raceTime.toFixed(1)}`, 1.2, 'small');
        else if (ev.type === 'shield-pop') this.hud.showCenter('퐁!', '보호막이 막아냈다', `pop${raceTime.toFixed(1)}`, 1.0, 'small');
        else if (ev.type === 'use' && ev.item) this.hud.showCenter(ITEMS[ev.item].name, '', `use${raceTime.toFixed(1)}`, 0.8, 'small');
      }
    }
  }

  /** 플레이어 이벤트 → 효과음·표정 */
  private playerSounds(player: PlayerKart): void {
    const ev = player.sim.events;
    const s = player.sim;
    if (ev.driftStarted) audio.play('drift1');
    if (s.drifting && s.driftLevel !== this.lastDriftLevel) {
      if (s.driftLevel === 2) audio.play('drift2');
      if (s.driftLevel === 3) audio.play('drift3');
    }
    this.lastDriftLevel = s.drifting ? s.driftLevel : 0;
    if (ev.driftEnded !== null && ev.driftEnded > 0) audio.play('boost');
    if (ev.instantBoost) audio.play('instant');
    if (ev.gaugeEarned) audio.play('gauge');
    if (ev.gaugeUsed) audio.play('boost');
    if (ev.hit === 'cry' || ev.hit === 'blanket' || ev.hit === 'hug') audio.play('hit');
    if (ev.hit === 'eat' || ev.hit === 'nap') audio.play('eat');
    if (ev.shieldPopped) audio.play('pop');
    if (ev.boostStarted && !ev.driftEnded && !ev.instantBoost && !ev.gaugeUsed) audio.play('boost');
  }

  private lastDriftLevel = 0;

  private updateRank(): void {
    const entries = this.rankEntries;
    entries.length = 0;
    this.karts.forEach((kart, i) => {
      const t = this.trackers[i]!;
      entries.push({
        id: String(i),
        finished: t.finished,
        finishTime: t.finishTime,
        lap: t.lap,
        checkpointsPassed: t.checkpointsPassed,
        distToNext: t.distToNext(kart.progress),
      });
    });
    this.ranking = computeRanking(entries).map(Number);
    this.ranking.forEach((ki, pos) => {
      this.karts[ki]!.rank = pos + 1;
    });
    this.rank = this.ranking.indexOf(this.playerIndex) + 1;
    this.hud.setRank(this.rank, this.karts.length);
    // 역전·1등·꼴찌 연출 (플레이어)
    if (this.phase === 'racing' && this.karts.length > 1 && this.rank !== this.lastRank) {
      if (this.rank < this.lastRank) {
        audio.play('overtake');
        if (this.rank === 1) {
          this.player.view.setExpression('first', 2.0);
          this.hud.showCenter('1등!', '', `first${this.raceTime.toFixed(1)}`, 1.0, 'go');
        } else {
          this.player.view.setExpression('overtake', 1.5);
          this.hud.showCenter('역전!', `${this.rank}위`, `ovt${this.raceTime.toFixed(1)}`, 0.9, 'small');
        }
      } else if (this.rank === this.karts.length) {
        this.player.view.setExpression('last', 2.0);
      }
      this.lastRank = this.rank;
    }
  }

  private finish(finishTime: number): void {
    this.phase = 'finished';
    this.finishTime = finishTime;
    audio.play('finish');
    audio.voice(0.75 + Math.max(0, CHARACTERS.findIndex((c) => c.id === this.options.character.id)) * 0.07);
    this.player.view.setExpression(this.rank === 1 ? 'first' : this.rank === this.karts.length ? 'last' : 'overtake', 4);
    this.player.sim.controlEnabled = true; // 자동 조향으로 계속 달린다
    this.resultTimer = RACE_RULES.resultDelaySec;
    this.hud.showCenter('완주!', `${this.rank}위 · ${formatTime(finishTime)}`, 'finish', RACE_RULES.resultDelaySec, '');
    this.hud.setWrongWay(false);
  }

  private updateFinished(dt: number): void {
    // 완주 후에도 봇 랩·순위는 계속 갱신 (결과표용)
    const halfW = this.options.track.width / 2;
    this.karts.forEach((kart, i) => {
      const tracker = this.trackers[i]!;
      if (kart.respawnTimer > 0 || tracker.finished) return;
      const lateral = this.path.lateralOffset(kart.sim.x, kart.sim.z, kart.pathIndex);
      const ev = tracker.update(kart.progress, lateral, halfW, this.raceTime, dt);
      if (ev?.type === 'finish') this.finishOrder.push(i);
    });
    if (this.result || this.finishSent) return;
    this.resultTimer -= dt;
    if (this.resultTimer > 0) return;
    this.updateRank();
    const t = this.playerTracker;
    this.hud.setVisible(false);
    const summary = this.summary();
    if (this.options.onFinish) {
      this.finishSent = true;
      this.options.onFinish(summary);
      return;
    }
    const standings = summary.standings;
    this.result = new ResultScreen(
      this.uiRoot,
      {
        rank: this.rank,
        total: this.karts.length,
        characterName: this.options.character.name,
        trackName: this.options.track.name,
        totalTime: t.finishTime,
        lapTimes: [...t.lapTimes],
        driftBoosts: this.player.stats.driftBoosts,
        instantBoosts: this.player.stats.instantBoosts,
        wallHits: this.player.stats.wallHits,
        itemsUsed: this.player.stats.itemsUsed,
        hitsTaken: this.player.stats.hitsTaken,
        standings,
      },
      () => this.onRestart?.(),
    );
  }

  /** 현재 상태 요약 (완주 전에도 호출 가능) */
  summary(): RaceSummaryData {
    const t = this.playerTracker;
    const standings: StandingRow[] = this.ranking.map((ki, pos) => ({
      rank: pos + 1,
      name: this.karts[ki]!.name,
      time: this.trackers[ki]!.finished ? this.trackers[ki]!.finishTime : null,
      isPlayer: ki === this.playerIndex,
    }));
    return {
      rank: this.rank,
      total: this.karts.length,
      totalTime: t.finished ? t.finishTime : this.raceTime,
      lapTimes: [...t.lapTimes],
      bestLap: t.bestLap,
      stats: { ...this.player.stats },
      standings,
      ledLastLap: this.ledLastLap,
      pressHits: this.player.stats.pressHits,
      shortcutTaken: this.player.stats.shortcutTaken,
      gaugeBoosts: this.player.stats.gaugeBoosts,
      boostPads: this.player.stats.boostPads,
      bumperHits: this.player.stats.bumperHits,
      jumps: this.player.stats.jumps,
      cannons: this.player.stats.cannons,
      ...(this.ghostRecorder
        ? {
            ghost: {
              characterId: this.options.character.id,
              skinId: this.options.playerSkin?.id ?? 'classic',
              interval: GHOST_INTERVAL,
              samples: this.ghostRecorder.samples.slice(),
              time: t.finished ? t.finishTime : this.raceTime,
            },
          }
        : {}),
      trackName: this.options.track.name,
      characterName: this.options.character.name,
    };
  }

  togglePause(): void {
    this.paused = !this.paused;
    if (this.paused) {
      this.pauseScreen = new PauseScreen(
        this.uiRoot,
        () => this.togglePause(),
        () => this.onRestart?.(),
      );
    } else {
      this.pauseScreen?.dispose();
      this.pauseScreen = null;
    }
  }

  // ---------------------------------------------------------------- 렌더

  render(alpha: number, frameDt: number): void {
    const player = this.player;
    const dt = this.paused ? 0 : frameDt;
    for (const kart of this.karts) {
      kart.view.flipped = kart.flipped;
      kart.view.update(kart.sim, alpha, dt, kart.groundNormal);
    }
    if (this.ghost) this.ghost.update(this.raceTime, dt); // 카운트다운 중엔 raceTime 0 → 출발 위치
    audio.updateEngine(player.sim.speed, player.sim.drifting, player.sim.boosting, !this.paused && this.phase !== 'countdown');
    this.visualPos.copy(player.view.root.position);
    this.camera.flipped = player.flipped;
    if (!this.paused) this.camera.update(player.sim, this.visualPos, player.view.root.rotation.y, this.lookBack, frameDt);
    this.world.sun.position.set(this.visualPos.x + 40, 70, this.visualPos.z + 30);
    this.world.sun.target.position.copy(this.visualPos);

    const t = this.playerTracker;
    this.hud.setKart(player.sim);
    this.hud.setStatus(player.sim, dt);
    if (this.items) {
      const inv = this.items.inventory(player);
      this.hud.setItems(inv.slots, inv.rouletteTimer, dt);
    }
    if (this.options.gauge) this.hud.setGauge(player.sim.boostGauge, player.sim.storedBoosts);
    if (this.phase === 'racing') {
      this.hud.setTimes(this.raceTime, t.currentLapTime(this.raceTime), t.bestLap);
      this.hud.setWrongWay(t.wrongWay);
    } else if (this.phase === 'finished') {
      this.hud.setTimes(this.finishTime, 0, t.bestLap);
    }
  }

  debugText(): string {
    const s = this.player.sim;
    const t = this.playerTracker;
    const held = this.items?.heldItem(this.player) ?? '-';
    return (
      `phase ${this.phase}${this.paused ? ' (paused)' : ''}  lap ${t.lap}/${this.totalLaps}  cp next ${t.nextCheckpoint}  rank ${this.rank}/${this.karts.length}\n` +
      `speed ${(s.speed * 3.6).toFixed(0)} km/h  ${s.offTrack ? 'OFF' : 'on'}-track  progress ${this.player.progress.toFixed(1)}m  item ${held}\n` +
      `drift ${s.drifting ? `L${s.driftLevel} ${s.driftCharge.toFixed(2)}s` : '-'}  boost ${s.boostTimer.toFixed(2)}  steer ${this.lastSteer.toFixed(2)}${this.autopilot ? ' [autopilot]' : ''}\n` +
      `status${s.crying ? ' cry' : ''}${s.stunned ? ' stun' : ''}${s.shielded ? ' shield' : ''}${s.invulnerable ? ' invuln' : ''}  bots ${this.bots.length} (lv${this.options.botDifficulty})\n` +
      `drift boosts ${this.player.stats.driftBoosts}  instant ${this.player.stats.instantBoosts}  wall hits ${this.player.stats.wallHits}  items ${this.player.stats.itemsUsed}  hits ${this.player.stats.hitsTaken}\n` +
      `hazard hits ${this.player.stats.hazardHits}  press ${this.player.stats.pressHits}  shortcut ${this.player.stats.shortcutTaken}  jumps ${this.player.stats.jumps}  falls ${this.player.stats.falls}  pads ${this.player.stats.boostPads}  bumpers ${this.player.stats.bumperHits}  cannons ${this.player.stats.cannons}  ${this.hazards.debugCounts}${this.player.flipped ? '  FLIP' : ''}`
    );
  }

  dispose(): void {
    this.world.scene.remove(this.trackGroup);
    this.world.scene.remove(this.sparks.points);
    this.world.scene.remove(this.hazards.group);
    if (this.items) this.world.scene.remove(this.items.group);
    for (const k of this.karts) this.world.scene.remove(k.view.root);
    if (this.ghost) this.world.scene.remove(this.ghost.view.root);
    audio.updateEngine(0, false, false, false);
    this.hud.dispose();
    this.result?.dispose();
    this.pauseScreen?.dispose();
    this.physics.dispose();
  }
}
