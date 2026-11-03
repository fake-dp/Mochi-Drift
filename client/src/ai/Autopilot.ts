import { KART_TUNING } from '@shared/data/kart';
import type { KartInput, KartSim } from '@shared/sim/KartSim';
import { wrapAngle } from '@shared/sim/KartSim';
import type { TrackPath } from '@shared/track';

/**
 * 트랙 중심선을 따라가는 자동 조향. 스모크 테스트와 M3 봇 AI의 기초.
 * - 앞쪽 lookAhead 지점을 향한 heading 오차로 원하는 회전 각속도를 구하고,
 *   드리프트 중이면 드리프트 회전 공식의 역산으로 조향값을 정한다.
 */
export interface AutopilotOptions {
  /** 코너에서 드리프트를 사용할지 */
  useDrift: boolean;
  /** 드리프트 종료 직후 가속 재입력(순간 부스터) 시도 */
  instantBoost: boolean;
  /** 회전 각속도 이득 (오차 rad → rad/s) */
  gain: number;
}

export const DEFAULT_AUTOPILOT: AutopilotOptions = { useDrift: true, instantBoost: true, gain: 3 };

const pose = { x: 0, y: 0, z: 0, heading: 0 };

export class Autopilot {
  private readonly out: KartInput = { throttle: 1, steer: 0, drift: false, throttlePressed: false };
  private wantInstant = false;
  private driftHold = 0;

  constructor(
    private readonly path: TrackPath,
    private readonly opts: AutopilotOptions = DEFAULT_AUTOPILOT,
  ) {}

  compute(sim: KartSim, progress: number, dt: number): KartInput {
    const o = this.out;
    const T = KART_TUNING;
    const speed = Math.max(0, sim.speed);
    const lookAhead = Math.min(26, 9 + speed * 0.55);
    this.path.poseAt(progress + lookAhead, pose);
    const desired = Math.atan2(pose.x - sim.x, pose.z - sim.z);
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
      // 큰 코너에서 드리프트 시작: 원하는 회전이 크고 속도가 충분할 때
      o.drift = this.opts.useDrift && Math.abs(desiredTurn) > 1.1 && speed > T.driftMinSpeed + 2;
      if (o.drift && Math.abs(o.steer) < T.driftMinSteer) o.steer = Math.sign(desiredTurn) * T.driftMinSteer;
    }
    return o;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
