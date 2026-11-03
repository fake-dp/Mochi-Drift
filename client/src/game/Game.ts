import { Color, Fog, Vector3 } from 'three';
import type { WebGLRenderer } from 'three';
import { getCharacter, type CharacterId } from '@shared/data/characters';
import { TrackPath, getTrack, type TrackData } from '@shared/track';
import { GameLoop } from './GameLoop';
import { createRenderer, watchResize } from './Renderer';
import { World } from './World';
import { getQualitySettings } from './quality';
import { Physics } from './Physics';
import { Input } from './Input';
import { PlayerKart } from './PlayerKart';
import { ChaseCamera } from './ChaseCamera';
import { DriftSparks } from './DriftSparks';
import { buildTrack } from '../tracks/TrackBuilder';
import { DebugOverlay, isDebugEnabled } from '../ui/DebugOverlay';
import { ControlsHint } from '../ui/ControlsHint';
import { Autopilot } from '../ai/Autopilot';

const FIXED_DT = 1 / 60;

/**
 * 게임 최상위 오케스트레이터.
 * M1: 연습 트랙에서 플레이어 카트 1대 자유 주행 (가속·조향·드리프트·부스트·카메라).
 */
export class Game {
  readonly quality = getQualitySettings();
  readonly renderer: WebGLRenderer;
  readonly world: World;
  readonly input: Input;
  physics: Physics | null = null;
  player: PlayerKart | null = null;
  track: { data: TrackData; path: TrackPath } | null = null;
  /** 자동 조향 (스모크 테스트·데모). `?autopilot` 또는 window.__mochi.autopilot = true */
  autopilot = false;
  private autopilotCtl: Autopilot | null = null;
  readonly trackId: string;
  readonly characterId: CharacterId;

  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay | null = null;
  private camera: ChaseCamera;
  private sparks: DriftSparks | null = null;
  private readonly visualPos = new Vector3();
  private lookBack = false;
  private lastSteer = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly uiRoot: HTMLElement,
  ) {
    const params = new URLSearchParams(location.search);
    this.trackId = params.get('track') ?? 'practice';
    this.characterId = (params.get('char') as CharacterId | null) ?? 'kong';
    this.autopilot = params.has('autopilot');

    this.renderer = createRenderer(canvas, this.quality);
    this.world = new World(this.quality);
    this.input = new Input();
    this.camera = new ChaseCamera(this.world.camera);
    watchResize(this.renderer, (w, h) => this.world.resize(w, h));
    if (isDebugEnabled()) this.debug = new DebugOverlay(uiRoot);
    this.loop = new GameLoop(
      {
        update: (dt) => this.update(dt),
        render: (alpha, frameDt) => this.render(alpha, frameDt),
      },
      FIXED_DT,
    );
  }

  async start(): Promise<void> {
    const physics = await Physics.create(FIXED_DT);
    this.physics = physics;

    // 트랙
    const data = getTrack(this.trackId);
    const path = TrackPath.fromData(data, 1);
    const built = buildTrack(data, path, { shadows: this.quality.shadows, propDensity: this.quality.level === 'low' ? 0.5 : 1 });
    this.world.scene.add(built.group);
    const sky = new Color(data.colors.sky);
    this.world.scene.background = sky;
    this.world.scene.fog = new Fog(sky, this.quality.viewDistance * 0.55, this.quality.viewDistance);
    physics.addStaticTrimesh(built.road.vertices, built.road.indices, { sensor: true });
    if (built.walls) physics.addStaticTrimesh(built.walls.vertices, built.walls.indices, { sensor: false });
    physics.addGroundBox(400, 0.5, 400, 0, data.groundY - 0.5, 0);
    this.track = { data, path };
    this.autopilotCtl = new Autopilot(path);

    // 플레이어
    const spawn = { x: 0, y: 0, z: 0, heading: 0 };
    path.poseAt(-data.gridStartOffset, spawn);
    const player = new PlayerKart(getCharacter(this.characterId), physics, path, data.width / 2, this.quality.shadows, spawn);
    this.world.scene.add(player.view.root);
    this.player = player;

    this.sparks = new DriftSparks(this.quality.maxParticles);
    this.world.scene.add(this.sparks.points);

    this.visualPos.set(spawn.x, spawn.y, spawn.z);
    this.camera.snap(player.sim, this.visualPos, spawn.heading);
    this.world.sun.target.position.set(spawn.x, 0, spawn.z);

    new ControlsHint(this.uiRoot);
    this.loop.start();
  }

  private update(dt: number): void {
    const physics = this.physics;
    const player = this.player;
    if (!physics || !player) return;

    const inp = this.input.sample();
    this.lookBack = inp.lookBack;
    if (inp.resetPressed) player.requestRespawn();

    const kartInput = this.autopilot && this.autopilotCtl ? this.autopilotCtl.compute(player.sim, player.progress, dt) : inp;
    this.lastSteer = kartInput.steer;

    player.preStep(kartInput, dt);
    physics.step();
    player.postStep();
    if (player.lastImpact > 4) this.camera.bump(Math.min(1, player.lastImpact / 20));
    player.view.syncFromSim(player.sim, kartInput.steer);
    this.sparks?.update(player.sim, dt);
  }

  private render(alpha: number, frameDt: number): void {
    const player = this.player;
    if (player) {
      player.view.update(player.sim, alpha, frameDt);
      this.visualPos.copy(player.view.root.position);
      this.camera.update(player.sim, this.visualPos, player.view.root.rotation.y, this.lookBack, frameDt);
      // 그림자 카메라가 플레이어를 따라가도록
      this.world.sun.position.set(this.visualPos.x + 40, 70, this.visualPos.z + 30);
      this.world.sun.target.position.copy(this.visualPos);
      if (this.debug) {
        const s = player.sim;
        this.debug.setExtra(
          `quality ${this.quality.level}\n` +
            `speed ${(s.speed * 3.6).toFixed(0)} km/h  ${s.offTrack ? 'OFF' : 'on'}-track\n` +
            `drift ${s.drifting ? `L${s.driftLevel} ${s.driftCharge.toFixed(2)}s` : '-'}  boost ${s.boostTimer.toFixed(2)}\n` +
            `progress ${player.progress.toFixed(1)}m  steer ${this.lastSteer.toFixed(2)}${this.autopilot ? '  [autopilot]' : ''}\n` +
            `drift boosts ${player.stats.driftBoosts}  instant ${player.stats.instantBoosts}  wall hits ${player.stats.wallHits}`,
        );
      }
    }
    this.renderer.render(this.world.scene, this.world.camera);
    this.debug?.update(frameDt, this.renderer);
  }

  /** 스모크 테스트용: 마지막 프레임의 드로우콜 수 */
  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.debug?.dispose();
    this.physics?.dispose();
    this.renderer.dispose();
  }
}
