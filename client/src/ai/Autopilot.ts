import { KART_TUNING } from '@shared/data/kart';
import type { KartInput, KartSim } from '@shared/sim/KartSim';
import { wrapAngle } from '@shared/sim/KartSim';
import type { TrackPath } from '@shared/track';

/**
 * 트랙 중심선을 따라가는 자동 조향. 스모크 테스트·완주 후 주행·봇(M3)의 기초.
 * - 앞쪽 lookAhead 지점(+ 차선 오프셋)을 향한 heading 오차로 원하는 회전 각속도를 구하고,
 *   드리프트 중이면 드리프트 회전 공식의 역산으로 조향값을 정한다.
 * - 봇 난이도는 laneNoise(라인 흔들림)·driftUse(드리프트 사용률)로 반영한다.
 */
export interface AutopilotOptions {
  /** 코너에서 드리프트를 사용할 확률 0~1 */
  driftUse: number;
  /** 드리프트를 시작하는 코너 크기(원하는 회전량). 스피드전에서는 낮춰 완만한 코너도 드리프트한다 */
  driftThreshold: number;
  /** 드리프트 종료 직후 가속 재입력(순간 부스터) 시도 */
  instantBoost: boolean;
  /** 회전 각속도 이득 (오차 rad → rad/s) */
  gain: number;
  /** 중심선에서의 기본 차선 오프셋 (m, 왼쪽 +) */
  laneOffset: number;
  /** 라인 흔들림 진폭 (m) */
  laneNoise: number;
}

export const DEFAULT_AUTOPILOT: AutopilotOptions = { driftUse: 1, driftThreshold: 1.1, instantBoost: true, gain: 3, laneOffset: 0, laneNoise: 0 };

const pose = { x: 0, y: 0, z: 0, heading: 0 };

export class Autopilot {
  readonly opts: AutopilotOptions;
  /** 회피 등으로 외부에서 잠시 더하는 오프셋 (m) */
  extraOffset = 0;
  /** 피해 갈 고정 장애물 (젤리 범퍼 등): 트랙 좌표 */
  private obstacles: Array<{ dist: number; lateral: number; radius: number }> = [];
  private readonly out: KartInput = { throttle: 1, steer: 0, drift: false, throttlePressed: false };
  private wantInstant = false;
  private driftHold = 0;
  private cornerDecided = false;
  private cornerUseDrift = true;
  private time = Math.random() * 100;
  private readonly noisePhase = Math.random() * Math.PI * 2;
  private readonly rand: () => number;

  constructor(
    private readonly path: TrackPath,
    opts: Partial<AutopilotOptions> = {},
    rand: () => number = Math.random,
  ) {
    this.opts = { ...DEFAULT_AUTOPILOT, ...opts };
    this.rand = rand;
  }

  /** 스피드전 등에서 드리프트 적극성 조절 */
  setDriftThreshold(v: number): void {
    this.opts.driftThreshold = v;
  }

  /** 트랙 데이터의 범퍼 등을 장애물로 등록 (진행 비율·좌우 거리·반지름) */
  setObstacles(list: Array<{ at: number; lateral: number; radius?: number }>, defaultRadius: number): void {
    this.obstacles = list.map((o) => ({ dist: o.at * this.path.totalLength, lateral: o.lateral, radius: o.radius ?? defaultRadius }));
  }

  /** 앞 30 m 안의 장애물을 비켜 가도록 차선 오프셋을 조정 */
  private avoid(progress: number, offset: number): number {
    let out = offset;
    for (const o of this.obstacles) {
      const ahead = this.path.wrapDist(o.dist - progress);
      if (ahead < 1 || ahead > 40) continue;
      const clear = o.radius + 3.0;
      if (Math.abs(out - o.lateral) >= clear) continue;
      // 이미 치우친 쪽으로, 가운데 장애물이면 바깥쪽 아무 쪽으로
      const side = out > o.lateral ? 1 : out < o.lateral ? -1 : o.lateral > 0 ? -1 : 1;
      out = o.lateral + side * clear;
    }
    return out;
  }

  compute(sim: KartSim, progress: number, dt: number): KartInput {
    const o = this.out;
    const T = KART_TUNING;
    this.time += dt;
    const speed = Math.max(0, sim.speed);
    const lookAhead = Math.min(26, 9 + speed * 0.55);
    this.path.poseAt(progress + lookAhead, pose);
    // 차선 오프셋: 기본 + 느린 흔들림 + 회피
    const noise = this.opts.laneNoise * Math.sin(this.time * 0.6 + this.noisePhase) * 0.5 + this.opts.laneNoise * Math.sin(this.time * 1.7 + this.noisePhase * 2) * 0.5;
    const offset = this.avoid(progress, this.opts.laneOffset + noise + this.extraOffset);
    const nx = Math.cos(pose.heading); // 좌측 법선
    const nz = -Math.sin(pose.heading);
    const tx = pose.x + nx * offset;
    const tz = pose.z + nz * offset;
    const desired = Math.atan2(tx - sim.x, tz - sim.z);
    const err = wrapAngle(desired - sim.heading);
    // 오른쪽 회전 = heading 감소 → 원하는 회전(오른쪽 +) = -err
    const desiredTurn = -err * this.opts.gain;

    o.throttle = 1;
    o.throttlePressed = false;

    // 순간 부스터: 직전 스텝에 드리프트가 끝났으면 가속 재입력
    if (this.wantInstant) {
      o.throttlePressed = true;
      this.wantInstant = false;
    }
    if (sim.events.driftEnded !== null && sim.events.driftEnded > 0 && this.opts.instantBoost) {
      this.wantInstant = true;
    }

    if (sim.drifting) {
      const dir = sim.driftDir;
      // turnRate = dir * (base + range * steer * dir) 를 steer 에 대해 푼다
      const tightness = (desiredTurn * dir - T.driftBaseTurn) / T.driftSteerRange;
      o.steer = clamp(tightness, -1, 1) * dir;
      this.driftHold += dt;
      // 코너가 끝나(원하는 회전이 바깥쪽으로 바뀜) 2단계 이상 충전됐으면 놓는다.
      // 코너가 짧아 1단계뿐이면 조금 더 끌다가 놓고, 너무 오래 끌지는 않는다.
      const cornerOver = desiredTurn * dir < 0.35;
      const wrongWay = desiredTurn * dir < -0.9; // 반대로 꺾어야 함 → 바로 놓는다
      const release =
        wrongWay || (cornerOver && sim.driftLevel >= 2) || (cornerOver && this.driftHold > 2.6 && sim.driftLevel >= 1) || this.driftHold > 4.5;
      o.drift = !release;
    } else {
      o.steer = clamp(desiredTurn / (T.steerRate * 0.8), -1, 1);
      this.driftHold = 0;
      // 큰 코너에서 드리프트 시작: 원하는 회전이 크고 속도가 충분할 때. 코너마다 사용 여부를 확률로 정한다.
      const bigCorner = Math.abs(desiredTurn) > this.opts.driftThreshold;
      if (!bigCorner) this.cornerDecided = false;
      else if (!this.cornerDecided) {
        this.cornerDecided = true;
        this.cornerUseDrift = this.rand() < this.opts.driftUse;
      }
      o.drift = bigCorner && this.cornerUseDrift && speed > T.driftMinSpeed + 2;
      if (o.drift && Math.abs(o.steer) < T.driftMinSteer) o.steer = Math.sign(desiredTurn) * T.driftMinSteer;
    }
    return o;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
