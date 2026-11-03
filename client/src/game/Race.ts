import { Color, Fog, Vector3 } from 'three';
import type { CharacterDef } from '@shared/data/characters';
import { KART_TUNING } from '@shared/data/kart';
import { RACE_RULES } from '@shared/data/race';
import { Countdown, LapTracker, computeRanking, type RankEntry } from '@shared/race';
import { TrackPath, type TrackData } from '@shared/track';
import { Autopilot } from '../ai/Autopilot';
import { buildTrack } from '../tracks/TrackBuilder';
import { Hud } from '../ui/Hud';
import { PauseScreen } from '../ui/PauseScreen';
import { ResultScreen } from '../ui/ResultScreen';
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
}

/**
 * 레이스 한 판: 카운트다운 → 주행(랩·체크포인트·순위) → 완주 → 결과 화면.
 * 지금은 플레이어 1대. 봇(M3)·네트워크 플레이어(M6)는 karts 배열에 추가되는 구조.
 */
export class Race {
  readonly path: TrackPath;
  readonly physics: Physics;
  readonly karts: PlayerKart[] = [];
  readonly trackers: LapTracker[] = [];
  readonly player: PlayerKart;
  readonly countdown = new Countdown();
  readonly hud: Hud;
  readonly totalLaps: number;
  phase: RacePhase = 'countdown';
  paused = false;
  autopilot: boolean;
  /** 플레이어 현재 순위 (1부터) */
  rank = 1;
  /** 완주 후 레이스 시간 (결과 화면용) */
  finishTime = 0;

  private readonly trackGroup;
  private readonly camera: ChaseCamera;
  private readonly sparks: DriftSparks;
  private readonly autopilotCtl: Autopilot;
  private readonly visualPos = new Vector3();
  private readonly rankEntries: RankEntry[] = [];
  private readonly tmpPose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  private result: ResultScreen | null = null;
  private pauseScreen: PauseScreen | null = null;
  private resultTimer = 0;
  private lookBack = false;
  private lastSteer = 0;
  private onRestart: (() => void) | null = null;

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

    // 트랙
    const built = buildTrack(data, this.path, { shadows: quality.shadows, propDensity: quality.level === 'low' ? 0.5 : 1 });
    this.trackGroup = built.group;
    world.scene.add(built.group);
    const sky = new Color(data.colors.sky);
    world.scene.background = sky;
    world.scene.fog = new Fog(sky, quality.viewDistance * 0.55, quality.viewDistance);
    physics.addStaticTrimesh(built.road.vertices, built.road.indices, { sensor: true });
    if (built.walls) physics.addStaticTrimesh(built.walls.vertices, built.walls.indices, { sensor: false });
    physics.addGroundBox(400, 0.5, 400, 0, data.groundY - 0.5, 0);

    // 플레이어
    const spawn: Pose = { x: 0, y: 0, z: 0, heading: 0 };
    this.path.poseAt(-data.gridStartOffset, spawn);
    this.player = new PlayerKart(options.character, physics, this.path, data.width / 2, quality.shadows, spawn);
    this.player.sim.controlEnabled = false;
    this.addKart(this.player);

    this.sparks = new DriftSparks(quality.maxParticles);
    world.scene.add(this.sparks.points);
    this.autopilotCtl = new Autopilot(this.path);

    this.camera = new ChaseCamera(world.camera);
    this.visualPos.set(spawn.x, spawn.y, spawn.z);
    this.camera.snap(this.player.sim, this.visualPos, spawn.heading);
    world.sun.target.position.set(spawn.x, 0, spawn.z);

    this.hud = new Hud(uiRoot);
    this.hud.setLap(1, this.totalLaps);
    this.hud.setRank(1, this.karts.length);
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
    this.trackers.push(new LapTracker(this.path, this.options.track.checkpointCount, this.totalLaps));
    this.world.scene.add(kart.view.root);
  }

  /** GO 이후 경과 시간 (일시정지 중엔 멈춤) */
  raceTime = 0;

  get playerTracker(): LapTracker {
    return this.trackers[0]!;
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
    if (input.resetPressed && this.phase === 'racing') player.requestRespawn();

    const useAuto = this.autopilot || this.phase === 'finished';
    const kartInput = useAuto ? this.autopilotCtl.compute(player.sim, player.progress, dt) : input;
    this.lastSteer = kartInput.steer;

    // 리스폰 직후엔 진행도 점프를 통과로 치지 않는다
    const wasRespawning = player.respawnTimer > 0;
    player.preStep(kartInput, dt);
    this.physics.step();
    player.postStep();
    if (wasRespawning && player.respawnTimer <= 0) this.playerTracker.resetProgress();
    if (player.lastImpact > 4) this.camera.bump(Math.min(1, player.lastImpact / 20));
    player.view.syncFromSim(player.sim, kartInput.steer);
    this.sparks.update(player.sim, dt);

    if (this.phase === 'racing') this.updateRacing(dt);
    else if (this.phase === 'finished') this.updateFinished(dt);
    this.hud.update(dt);
  }

  private updateCountdown(dt: number, input: FrameInput): void {
    const go = this.countdown.update(dt, input.throttle > 0);
    const n = this.countdown.number;
    if (n !== null) this.hud.showCenter(String(n), '', `count${n}`, 1.0);
    if (go) {
      this.phase = 'racing';
      this.raceTime = 0;
      for (const k of this.karts) k.sim.controlEnabled = true;
      for (const t of this.trackers) t.start(0);
      this.hud.showCenter('GO!', '', 'go', RACE_RULES.goDisplaySec, 'go');
      if (this.countdown.startBoost) {
        this.player.sim.applyBoost(KART_TUNING.startBoostDuration);
        this.hud.showCenter('GO!', '출발 부스터!', 'go-boost', RACE_RULES.goDisplaySec + 0.4, 'go');
      }
    }
  }

  private updateRacing(dt: number): void {
    const raceTime = this.raceTime;
    const halfW = this.options.track.width / 2;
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
      if (kart !== this.player) return;
      if (ev.type === 'lap') {
        this.hud.setLap(tracker.lap, this.totalLaps);
        const last = tracker.lap === this.totalLaps;
        this.hud.showCenter(last ? '마지막 랩!' : `${tracker.lap}랩`, `랩 타임 ${formatTime(ev.lapTime)}`, `lap${tracker.lap}`, 1.6, 'small');
      } else if (ev.type === 'finish') {
        this.finish(tracker.finishTime);
      }
    });
    this.updateRank();
  }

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
    this.rank = computeRanking(entries).indexOf('0') + 1;
    this.hud.setRank(this.rank, this.karts.length);
  }

  private finish(finishTime: number): void {
    this.phase = 'finished';
    this.finishTime = finishTime;
    this.player.sim.controlEnabled = true; // 자동 조향으로 계속 달린다
    this.resultTimer = RACE_RULES.resultDelaySec;
    this.hud.showCenter('완주!', formatTime(finishTime), 'finish', RACE_RULES.resultDelaySec, '');
    this.hud.setWrongWay(false);
  }

  private updateFinished(dt: number): void {
    if (this.result) return;
    this.resultTimer -= dt;
    if (this.resultTimer > 0) return;
    const t = this.playerTracker;
    this.hud.setVisible(false);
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
      },
      () => this.onRestart?.(),
    );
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
    player.view.update(player.sim, alpha, this.paused ? 0 : frameDt);
    this.visualPos.copy(player.view.root.position);
    if (!this.paused) this.camera.update(player.sim, this.visualPos, player.view.root.rotation.y, this.lookBack, frameDt);
    this.world.sun.position.set(this.visualPos.x + 40, 70, this.visualPos.z + 30);
    this.world.sun.target.position.copy(this.visualPos);

    const t = this.playerTracker;
    this.hud.setKart(player.sim);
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
    return (
      `phase ${this.phase}${this.paused ? ' (paused)' : ''}  lap ${t.lap}/${this.totalLaps}  cp next ${t.nextCheckpoint}  rank ${this.rank}\n` +
      `speed ${(s.speed * 3.6).toFixed(0)} km/h  ${s.offTrack ? 'OFF' : 'on'}-track  progress ${this.player.progress.toFixed(1)}m\n` +
      `drift ${s.drifting ? `L${s.driftLevel} ${s.driftCharge.toFixed(2)}s` : '-'}  boost ${s.boostTimer.toFixed(2)}  steer ${this.lastSteer.toFixed(2)}${this.autopilot ? ' [autopilot]' : ''}\n` +
      `drift boosts ${this.player.stats.driftBoosts}  instant ${this.player.stats.instantBoosts}  wall hits ${this.player.stats.wallHits}`
    );
  }

  dispose(): void {
    this.world.scene.remove(this.trackGroup);
    this.world.scene.remove(this.sparks.points);
    for (const k of this.karts) this.world.scene.remove(k.view.root);
    this.hud.dispose();
    this.result?.dispose();
    this.pauseScreen?.dispose();
    this.physics.dispose();
  }
}
