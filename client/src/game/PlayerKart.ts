import type RAPIER from '@dimforge/rapier3d';
import { Vector3 } from 'three';

const UP = new Vector3(0, 1, 0);
function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
import type { CharacterDef } from '@shared/data/characters';
import type { KartSkin } from '@shared/data/skins';
import { HAZARD_RULES } from '@shared/data/hazards';
import { KART_TUNING } from '@shared/data/kart';
import { statToMultiplier } from '@shared/data/characters';
import { KartSim, type KartInput } from '@shared/sim/KartSim';
import type { TrackPath } from '@shared/track';
import { KartView } from './KartView';
import type { Physics } from './Physics';

export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/**
 * 플레이어/봇 카트 한 대 = 주행 모델(KartSim) + 물리 바디(Rapier) + 모델(KartView) + 트랙 위치 추적.
 */
export class PlayerKart {
  readonly sim: KartSim;
  readonly view: KartView;
  readonly body: RAPIER.RigidBody;
  /** 가장 가까운 트랙 샘플 (힌트 탐색용) */
  pathIndex = 0;
  /** 중심선 기준 진행 거리 (m) */
  progress = 0;
  /** 직전 스텝의 진행 거리 (점프대·게이트 통과 판정) */
  prevProgress = 0;
  /** 낙하 후 복귀 타이머 (>0 이면 복귀 대기 중) */
  respawnTimer = 0;
  /** 복귀 지점 (M2에서 체크포인트가 갱신) */
  readonly respawnPose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  /** 마지막 스텝에서 충돌로 잃은 속도 */
  lastImpact = 0;
  /** 지면에 닿아 있는지 (레이캐스트) */
  grounded = true;
  /** 주행 통계 (별 조건·튜토리얼 판정·스모크 테스트에 사용) */
  readonly stats = { driftBoosts: 0, instantBoosts: 0, maxDriftLevel: 0, wallHits: 0, falls: 0, itemsUsed: 0, hitsTaken: 0, jumps: 0, pressHits: 0, hazardHits: 0, shortcutTaken: false, gaugeBoosts: 0, boostPads: 0, bumperHits: 0, cannons: 0 };
  /** 지면 법선 (경사 기울기 연출) */
  readonly groundNormal = new Vector3(0, 1, 0);
  private launchVy = 0;
  /** 플레이어인지 (봇이면 false) */
  isPlayer = false;
  /** 아이템·네트워크용 식별자 (멀티에서는 서버 세션 id) */
  netId: string;
  /** 표시 이름 */
  name: string;
  /** 거의 멈춘 채로 보낸 시간 (봇 막힘 감지) */
  stuckTime = 0;
  /** 현재 순위 (아이템 판정용, Race 가 갱신) */
  rank = 1;
  /** 중심선 기준 좌우 거리 (왼쪽 +) */
  lateral = 0;
  /** 기믹 적용 훅: sim.step 직전에 호출 */
  surfaceHook: ((kart: PlayerKart, dt: number) => void) | null = null;
  /** 젤리 범퍼에 튕겼을 때 (효과음·카메라) */
  onBumper: (() => void) | null = null;
  /** 대포 발사 때 (효과음·카메라) */
  onCannon: (() => void) | null = null;
  /** 대포 비행 상태 */
  flight: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; height: number; t: number; dur: number } | null = null;
  /** 도로 밖에 머문 시간 (자동 복귀용) */
  offTrackTime = 0;
  /** 중력 반전 구간 안 (연출) */
  flipped = false;
  /** 지붕 아래인지 (낮잠 구름 해제, 기믹 시스템이 갱신) */
  underRoof = false;
  /** 공중일 때 수직 속도 */
  private vy = 0;

  private static nextId = 1;
  private readonly radius = KART_TUNING.colliderRadius;
  private static readonly RAY_UP = 2.0;
  private static readonly RAY_MAX = 6.0;
  private static readonly GROUND_SNAP = 0.6;
  private static readonly GRAVITY = 24;

  constructor(
    readonly character: CharacterDef,
    private readonly physics: Physics,
    private readonly path: TrackPath,
    private readonly halfWidth: number,
    shadows: boolean,
    spawn: Pose,
    skin?: KartSkin,
  ) {
    this.sim = new KartSim(character);
    this.view = new KartView(character, shadows, skin);
    this.name = character.name;
    this.netId = `k${PlayerKart.nextId++}`;
    const mass = KART_TUNING.baseMass * statToMultiplier(character.stats.weight) ** 3;
    this.body = physics.createKartBody(spawn.x, spawn.y + this.radius + 0.05, spawn.z, this.radius, mass);
    this.teleport(spawn);
  }

  teleport(pose: Pose): void {
    this.respawnPose.x = pose.x;
    this.respawnPose.y = pose.y;
    this.respawnPose.z = pose.z;
    this.respawnPose.heading = pose.heading;
    this.sim.reset(pose.x, pose.y, pose.z, pose.heading);
    this.body.setTranslation({ x: pose.x, y: pose.y + this.radius + 0.05, z: pose.z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.vy = 0;
    this.grounded = true;
    this.pathIndex = this.path.nearestIndex(pose.x, pose.z, undefined, 40, pose.y);
    this.progress = this.path.progressAt(pose.x, pose.z, this.pathIndex);
    this.prevProgress = this.progress;
    this.respawnTimer = 0;
    this.stuckTime = 0;
    this.launchVy = 0;
    this.groundNormal.set(0, 1, 0);
    this.view.snap(this.sim);
  }

  /** 물리 스텝 전: 입력 → 원하는 속도를 바디에 적용 */
  preStep(input: KartInput, dt: number): void {
    const sim = this.sim;
    if (this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      if (this.respawnTimer <= 0) this.teleport(this.respawnPose);
      return;
    }
    // 트랙 위치 추적 + 이탈 판정
    this.pathIndex = this.path.nearestIndex(sim.x, sim.z, this.pathIndex, 40, sim.y);
    const lateral = this.path.lateralOffset(sim.x, sim.z, this.pathIndex);
    sim.offTrack = Math.abs(lateral) > this.halfWidth;
    this.lateral = lateral;
    this.prevProgress = this.progress;
    this.progress = this.path.progressAt(sim.x, sim.z, this.pathIndex);
    // 대포 비행: 포물선을 따라 위치를 직접 옮긴다 (조작·물리 없음)
    if (this.flight) {
      const f = this.flight;
      f.t += dt;
      const k = Math.min(1, f.t / f.dur);
      const x = f.x0 + (f.x1 - f.x0) * k;
      const z = f.z0 + (f.z1 - f.z0) * k;
      const y = f.y0 + (f.y1 - f.y0) * k + Math.sin(k * Math.PI) * f.height;
      sim.heading = Math.atan2(f.x1 - f.x0, f.z1 - f.z0);
      sim.x = x;
      sim.y = y;
      sim.z = z;
      sim.speed = HAZARD_RULES.cannonSpeed;
      sim.drifting = false;
      this.body.setTranslation({ x, y: y + this.radius + 0.05, z }, true);
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.vy = 0;
      this.grounded = false;
      if (k >= 1) {
        this.flight = null;
        this.grounded = true;
        sim.speed = HAZARD_RULES.cannonLandSpeed;
        this.respawnPose.x = x;
        this.respawnPose.y = y;
        this.respawnPose.z = z;
        this.respawnPose.heading = sim.heading;
      }
      return;
    }
    // 도로에서 멀리 벗어나거나 도로 아래(끊긴 도로·다리 밑 바닥)에 머물면 복귀
    const roadY = this.path.samples[this.pathIndex]!.y;
    const below = this.grounded && roadY - sim.y > 4;
    if ((Math.abs(lateral) > this.halfWidth + HAZARD_RULES.offTrackRespawnMargin || below) && this.grounded) this.offTrackTime += dt;
    else this.offTrackTime = 0;
    if (this.offTrackTime > HAZARD_RULES.offTrackRespawnSec) {
      this.offTrackTime = 0;
      this.stats.falls++;
      this.respawnTimer = KART_TUNING.respawnDelay;
      return;
    }
    // 트랙 기믹 (그립·흐름·웅덩이·지름길 등)
    this.surfaceHook?.(this, dt);

    sim.step(input, dt);
    const ev = sim.events;
    if (ev.driftStarted) this.view.hop();
    if (ev.driftEnded !== null && ev.driftEnded > 0) {
      this.stats.driftBoosts++;
      this.stats.maxDriftLevel = Math.max(this.stats.maxDriftLevel, ev.driftEnded);
    }
    if (ev.instantBoost) this.stats.instantBoosts++;
    if (ev.gaugeUsed) this.stats.gaugeBoosts++;
    if (ev.hit) this.stats.hitsTaken++;
    // 막힘 감지 (조작 가능한데 거의 안 움직임)
    if (sim.controlEnabled && !sim.stunned && input.throttle > 0.5 && Math.abs(sim.speed) < 2.5) this.stuckTime += dt;
    else this.stuckTime = 0;

    // 지면 레이캐스트로 높이 결정 (기획서 §5.1). 바닥에 가까우면 붙이고, 아니면 자유 낙하
    const center = this.body.translation();
    const rayY = center.y + PlayerKart.RAY_UP;
    const hit = this.physics.raycastDown(center.x, rayY, center.z, PlayerKart.RAY_MAX, this.body);
    let vy: number;
    if (this.launchVy > 0) {
      // 점프대: 위로 발사
      this.vy = this.launchVy;
      this.launchVy = 0;
      this.grounded = false;
      this.stats.jumps++;
      vy = this.vy;
    } else if (hit && this.vy <= 0.5) {
      const targetY = rayY - hit.distance + this.radius;
      const gap = center.y - targetY;
      if (gap < PlayerKart.GROUND_SNAP) {
        this.grounded = true;
        this.vy = 0;
        // 경사에서도 지면에 붙되, 한 스텝에 너무 크게 튀지 않도록 제한
        vy = clamp((targetY - center.y) / dt, -30, 30);
        this.groundNormal.set(hit.nx, hit.ny, hit.nz);
      } else {
        this.grounded = false;
        this.vy -= PlayerKart.GRAVITY * dt;
        vy = this.vy;
      }
    } else {
      this.grounded = false;
      this.vy -= PlayerKart.GRAVITY * dt;
      vy = this.vy;
    }
    if (!this.grounded) this.groundNormal.lerp(UP, Math.min(1, dt * 3));
    this.body.setLinvel({ x: sim.velX, y: vy, z: sim.velZ }, true);
  }

  /** 대포 발사: 지금 위치에서 목표 지점까지 포물선 비행 */
  startFlight(x1: number, y1: number, z1: number, height: number): void {
    if (this.flight || this.respawnTimer > 0) return;
    const sim = this.sim;
    const d = Math.hypot(x1 - sim.x, z1 - sim.z);
    this.flight = { x0: sim.x, y0: sim.y, z0: sim.z, x1, y1, z1, height, t: 0, dur: Math.max(0.6, d / HAZARD_RULES.cannonSpeed) };
    this.stats.cannons++;
  }

  /** 점프대 통과: 다음 스텝에 위로 발사 (방울 특성: 비거리↑) */
  launch(strength: number): void {
    if (!this.grounded) return;
    const mult = this.character.trait === 'long-jump' ? 1.25 : 1;
    this.launchVy = strength * mult;
  }

  /** 물리 스텝 후: 실제 위치·속도 반영, 낙하 판정 */
  postStep(): void {
    if (this.respawnTimer > 0 || this.flight) return;
    const t = this.body.translation();
    const lv = this.body.linvel();
    this.lastImpact = this.sim.applyCollisionFeedback(t.x, t.y - this.radius, t.z, lv.x, lv.z);
    if (this.lastImpact > 4) this.stats.wallHits++;
    if (this.sim.y < KART_TUNING.fallY) {
      this.stats.falls++;
      this.respawnTimer = KART_TUNING.respawnDelay;
    }
  }

  /** 복귀 지점으로 (낙하·봇 막힘·스모크 테스트). 플레이어 수동 되돌리기는 없다 */
  requestRespawn(): void {
    if (this.respawnTimer <= 0) this.respawnTimer = 0.01;
  }
}
