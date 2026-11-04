import { BOT_PARAMS, rubberBandMult, type BotDifficulty, type BotParams } from '@shared/data/bots';
import type { KartInput } from '@shared/sim/KartSim';
import type { TrackPath } from '@shared/track';
import type { PlayerKart } from '../game/PlayerKart';
import type { ItemSystem } from '../items/ItemSystem';
import { Autopilot } from './Autopilot';
import type { KartSim } from '@shared/sim/KartSim';

/** 회피·아이템 판단에 필요한 최소 정보 (로컬·원격 카트 공통) */
export interface NearbyKart {
  sim: KartSim;
}

/**
 * 봇 한 대의 두뇌: 자동 조향 + 난이도 보정 + 러버밴딩 + 간단한 회피 + 아이템 사용.
 * 기획서 §6.2: 라인 정확도·드리프트 사용률·아이템 지능·최고 속도 보정·러버밴딩(+5%/−3%).
 */
export class BotDriver {
  readonly params: BotParams;
  readonly autopilot: Autopilot;
  private itemHoldTime = 0;
  private avoidTimer = 0;
  /** 멀티: 아이템 사용을 서버에 요청하는 경로 (없으면 로컬 ItemSystem) */
  useHandler: ((kart: PlayerKart) => void) | null = null;
  private readonly rand: () => number;

  constructor(
    readonly kart: PlayerKart,
    path: TrackPath,
    readonly difficulty: BotDifficulty,
    laneOffset: number,
    rand: () => number = Math.random,
  ) {
    this.params = BOT_PARAMS[difficulty];
    this.rand = rand;
    this.autopilot = new Autopilot(path, { driftUse: this.params.driftUse, laneNoise: this.params.lineNoise, laneOffset, gain: 2.6 }, rand);
  }

  /**
   * @param playerRaceDist 플레이어의 레이스 거리 (랩×길이 + 진행도). 러버밴딩용
   * @param myRaceDist 이 봇의 레이스 거리
   */
  compute(dt: number, karts: readonly NearbyKart[], myRaceDist: number, playerRaceDist: number, items: ItemSystem | null, rank: number, total: number): KartInput {
    const kart = this.kart;
    const sim = kart.sim;

    // 난이도 최고 속도 + 러버밴딩 (티 나지 않게)
    sim.externalSpeedMult = this.params.topSpeedMult * rubberBandMult(playerRaceDist - myRaceDist);

    // 회피: 바로 앞 같은 차선에 카트가 있으면 잠시 옆으로
    this.avoidTimer = Math.max(0, this.avoidTimer - dt);
    if (this.avoidTimer <= 0) {
      this.autopilot.extraOffset *= Math.exp(-2 * dt);
      const fx = Math.sin(sim.heading);
      const fz = Math.cos(sim.heading);
      const lx = fz; // 왼쪽
      const lz = -fx;
      for (const other of karts) {
        if (other.sim === sim) continue;
        const dx = other.sim.x - sim.x;
        const dz = other.sim.z - sim.z;
        const ahead = dx * fx + dz * fz;
        const side = dx * lx + dz * lz;
        if (ahead > 2 && ahead < 9 && Math.abs(side) < 2.2 && other.sim.speed < sim.speed + 1) {
          this.autopilot.extraOffset = side >= 0 ? -3 : 3;
          this.avoidTimer = 0.8;
          break;
        }
      }
    }

    // 아이템 사용 판단
    if (items) this.decideItem(dt, karts, items, rank, total);

    return this.autopilot.compute(sim, kart.progress, dt);
  }

  private decideItem(dt: number, karts: readonly NearbyKart[], items: ItemSystem, rank: number, total: number): void {
    const kart = this.kart;
    const held = items.heldItem(kart);
    if (!held) {
      this.itemHoldTime = 0;
      return;
    }
    this.itemHoldTime += dt;
    if (this.itemHoldTime < this.params.itemDelaySec) return;
    const smart = this.params.itemSmart;
    const sim = kart.sim;
    const fx = Math.sin(sim.heading);
    const fz = Math.cos(sim.heading);
    let aheadNear = false;
    let behindNear = false;
    for (const other of karts) {
      if (other.sim === sim) continue;
      const dx = other.sim.x - sim.x;
      const dz = other.sim.z - sim.z;
      const along = dx * fx + dz * fz;
      const dist = Math.hypot(dx, dz);
      if (along > 4 && along < 45 && dist < 48 && Math.abs(dx * fz - dz * fx) < 6) aheadNear = true;
      if (along < -3 && along > -18) behindNear = true;
    }
    // 똑똑할수록 상황을 보고 쓰고, 아니면 그냥 시간이 지나면 쓴다
    const impatient = this.itemHoldTime > this.params.itemDelaySec + 6 * smart;
    let use: boolean;
    switch (held) {
      case 'cry-bomb':
        use = aheadNear || (impatient && this.rand() < 0.3);
        break;
      case 'snack-lure':
        use = behindNear || impatient || smart < 0.5;
        break;
      case 'bubble-shield':
        use = behindNear || impatient || rank <= 2 || smart < 0.5;
        break;
      case 'courage-boost':
        use = !sim.boosting && !sim.drifting;
        break;
      case 'bubble-gun':
      case 'honey-pot':
        use = aheadNear || (impatient && this.rand() < 0.4);
        break;
      case 'magnet':
        use = aheadNear || impatient;
        break;
      case 'rain-shower':
        use = rank > 1 && (impatient || smart < 0.5 || this.rand() < 0.2);
        break;
      default:
        use = impatient;
    }
    if (use) {
      if (this.useHandler) this.useHandler(kart);
      else items.use(kart, rank, total);
      this.itemHoldTime = 0;
    }
  }
}
