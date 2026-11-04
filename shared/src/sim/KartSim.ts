import { statToMultiplier, type CharacterDef } from '../data/characters';
import { KART_TUNING, boostDurationForLevel, driftLevelFor, type DriftLevel } from '../data/kart';
import { ITEM_RULES } from '../data/items';

/**
 * 아케이드 카트 주행 모델 (기획서 §5.1~5.2).
 * - 2D(XZ 평면) 아케이드 컨트롤러. 물리 엔진 없이 속도·조향을 직접 계산한다.
 * - 벽·충돌은 클라이언트가 Rapier로 처리하고, 결과(실제 위치·속도)를 `applyCollisionFeedback`로 되돌려준다.
 * - Three.js에 의존하지 않으므로 서버와 테스트에서 그대로 쓸 수 있다.
 *
 * 좌표 규약: heading=0 이면 +Z 방향을 본다. forward = (sin h, cos h), right = (-cos h, sin h).
 * 오른쪽으로 돌면 heading 이 감소한다 (Three.js rotation.y 와 같은 방향).
 */
export interface KartInput {
  /** -1(브레이크/후진) ~ 1(가속) */
  throttle: number;
  /** -1(왼쪽) ~ 1(오른쪽) */
  steer: number;
  /** 드리프트 버튼을 누르고 있는지 */
  drift: boolean;
  /** 이번 스텝에 가속 키가 새로 눌렸는지 (순간 부스터 판정) */
  throttlePressed: boolean;
}

export interface KartEvents {
  driftStarted: boolean;
  /** 드리프트가 끝났을 때의 단계 (0이면 부스트 없음) */
  driftEnded: DriftLevel | null;
  instantBoost: boolean;
  boostStarted: boolean;
  /** 이번 스텝에 맞은 공격 종류 */
  hit: HitKind | null;
  /** 보호막이 공격을 막고 터졌다 */
  shieldPopped: boolean;
  /** 스피드전: 부스터 게이지가 차서 1개 획득 */
  gaugeEarned: boolean;
  /** 스피드전: 보관한 부스터 사용 */
  gaugeUsed: boolean;
}

/** 피격 종류: 울음(감속+조향 흔들림) / 냠냠(정지) / 이불(조향 둔화+감속) / 꽉 안기(감속) / 졸음(짧은 감속) */
export type HitKind = 'cry' | 'eat' | 'blanket' | 'hug' | 'nap' | 'float' | 'sticky' | 'wet';

export class KartSim {
  x = 0;
  y = 0;
  z = 0;
  /** 차체가 보는 방향 (rad) */
  heading = 0;
  /** 진행 방향 기준 속도 (음수면 후진) */
  speed = 0;
  /** 차체 방향과 진행 방향의 차이 (rad). 양수면 차체가 진행 방향보다 오른쪽을 본다 (오른쪽 드리프트) */
  slip = 0;

  drifting = false;
  /** 드리프트 방향: -1 왼쪽, 1 오른쪽 */
  driftDir: -1 | 1 = 1;
  driftCharge = 0;
  driftLevel: DriftLevel = 0;

  boostTimer = 0;
  instantWindowTimer = 0;

  /** 트랙 밖(잔디) 여부 — 트랙 시스템이 매 스텝 갱신 */
  offTrack = false;
  /** 조작 가능 여부 (카운트다운·결과 화면에서 false) */
  controlEnabled = true;

  /** 마지막 스텝의 진행 방향 벡터 */
  dirX = 0;
  dirZ = 1;
  /** 마지막 스텝에서 원하는 속도 벡터 */
  velX = 0;
  velZ = 0;

  // --- 상태 효과 (아이템 피격 등) ---
  /** 울음: 감속 + 조향 흔들림 */
  cryTimer = 0;
  /** 냠냠(정지): 조작 불가, 속도 0 */
  stunTimer = 0;
  /** 피격 무적 */
  invulnTimer = 0;
  /** 비눗방울 보호막 남은 시간 */
  shieldTimer = 0;
  /** 이불: 조향 둔화 + 감속 (드리프트 연타로 단축) */
  blanketTimer = 0;
  /** 꽉 안기 당함: 감속 (부딪히면 해제) */
  hugTimer = 0;
  /** 졸음 펄스 (낮잠 구름) */
  napTimer = 0;
  /** 친구 소환: 무적 + 앞 방해물 제거 (연출용 타이머) */
  friendTimer = 0;
  /** 둥둥 (비눗방울 총) */
  floatTimer = 0;
  /** 끈적 (꿀 웅덩이) */
  stickyTimer = 0;
  /** 미끌 (소나기) */
  wetTimer = 0;
  /** 자석: 앞 차에게 끌려감 */
  magnetTimer = 0;
  /** 자석 대상 위치 (외부에서 매 스텝 갱신, 없으면 hasTarget=false) */
  magnetTx = 0;
  magnetTz = 0;
  magnetHasTarget = false;
  /** 트랙 기믹: 이번 스텝의 바닥 그립 배율 (빙판 0.5 등). 매 스텝 외부에서 설정, 기본 1 */
  gripMult = 1;
  /** 트랙 기믹: 이번 스텝의 최고 속도 배율 (웅덩이 등). 매 스텝 외부에서 설정, 기본 1 */
  surfaceSpeedMult = 1;
  /** 트랙 기믹: 바닥 흐름 속도 (컨베이어·바람). 속도 벡터에 그대로 더해진다 */
  flowX = 0;
  flowZ = 0;
  /** 이번 스텝 속도 벡터에 더해진 외부 성분 (밀침 + 흐름). 충돌 피드백에서 제외 */
  private extraX = 0;
  private extraZ = 0;
  private prevDriftHeld = false;
  /** 외부 밀침 속도 (보호막 터짐·충돌 연출). 빠르게 감쇠 */
  pushX = 0;
  pushZ = 0;
  /** 외부 속도 배율 (봇 난이도·러버밴딩). 플레이어는 1 */
  externalSpeedMult = 1;
  /** 스피드전 규칙: 드리프트로 게이지를 채워 부스터를 보관 (기획서 §5.2) */
  gaugeEnabled = false;
  /** 게이지 0~1 */
  boostGauge = 0;
  /** 보관한 부스터 수 (최대 gaugeMaxStored) */
  storedBoosts = 0;
  /** 상태 효과 연출용 누적 시간 */
  private effectTime = 0;

  readonly events: KartEvents = {
    driftStarted: false,
    driftEnded: null,
    instantBoost: false,
    boostStarted: false,
    hit: null,
    shieldPopped: false,
    gaugeEarned: false,
    gaugeUsed: false,
  };

  private readonly speedMult: number;
  private readonly accelMult: number;
  private readonly handlingMult: number;
  private readonly chargeMult: number;

  constructor(character: CharacterDef) {
    this.speedMult = statToMultiplier(character.stats.speed);
    this.accelMult = statToMultiplier(character.stats.accel);
    this.handlingMult = statToMultiplier(character.stats.handling);
    // 토도: 드리프트 충전 빠름
    this.chargeMult = character.trait === 'fast-drift-charge' ? 1.25 : 1;
  }

  get maxSpeed(): number {
    let max = KART_TUNING.baseMaxSpeed * this.speedMult * this.externalSpeedMult;
    if (this.boostTimer > 0) max *= KART_TUNING.boostSpeedMult;
    if (this.offTrack) max *= KART_TUNING.offTrackSpeedMult;
    if (this.cryTimer > 0) max *= ITEM_RULES.crySpeedMult;
    if (this.blanketTimer > 0) max *= ITEM_RULES.blanketSpeedMult;
    if (this.hugTimer > 0) max *= ITEM_RULES.hugSpeedMult;
    if (this.napTimer > 0) max *= ITEM_RULES.napSpeedMult;
    if (this.floatTimer > 0) max *= ITEM_RULES.floatSpeedMult;
    if (this.stickyTimer > 0) max *= ITEM_RULES.stickySpeedMult;
    if (this.wetTimer > 0) max *= ITEM_RULES.wetSpeedMult;
    if (this.magnetTimer > 0 && this.magnetHasTarget) max *= ITEM_RULES.magnetSpeedMult;
    max *= this.surfaceSpeedMult;
    return max;
  }

  get blanketed(): boolean {
    return this.blanketTimer > 0;
  }

  get hugged(): boolean {
    return this.hugTimer > 0;
  }

  get napping(): boolean {
    return this.napTimer > 0;
  }

  get friendActive(): boolean {
    return this.friendTimer > 0;
  }

  get floating(): boolean {
    return this.floatTimer > 0;
  }

  get sticky(): boolean {
    return this.stickyTimer > 0;
  }

  get wet(): boolean {
    return this.wetTimer > 0;
  }

  get magnetActive(): boolean {
    return this.magnetTimer > 0;
  }

  /** 자석 켜기 (대상은 매 스텝 magnetTx/Tz 로 지정) */
  activateMagnet(duration: number): void {
    this.magnetTimer = duration;
    this.magnetHasTarget = false;
  }

  /** 친구 소환: 잠시 무적 + 부스트 */
  activateFriend(duration: number): void {
    this.friendTimer = duration;
    this.invulnTimer = Math.max(this.invulnTimer, duration);
    this.applyBoost(duration);
  }

  get boosting(): boolean {
    return this.boostTimer > 0;
  }

  get crying(): boolean {
    return this.cryTimer > 0;
  }

  get stunned(): boolean {
    return this.stunTimer > 0;
  }

  get shielded(): boolean {
    return this.shieldTimer > 0;
  }

  get invulnerable(): boolean {
    return this.invulnTimer > 0;
  }

  /** 비눗방울 보호막 켜기 */
  activateShield(duration: number): void {
    this.shieldTimer = duration;
  }

  /**
   * 공격 피격. 무적이면 무시, 보호막이 있으면 막고 터뜨린다.
   * @returns 효과가 실제로 적용됐는지
   */
  applyHit(kind: HitKind, duration: number): boolean {
    if (this.invulnTimer > 0) return false;
    if (this.shieldTimer > 0) {
      this.shieldTimer = 0;
      this.invulnTimer = ITEM_RULES.invulnAfterHitSec;
      this.events.shieldPopped = true;
      return false;
    }
    this.events.hit = kind;
    this.invulnTimer = duration + ITEM_RULES.invulnAfterHitSec;
    switch (kind) {
      case 'cry':
        this.cryTimer = duration;
        break;
      case 'eat':
        this.stunTimer = duration;
        this.speed = 0;
        this.boostTimer = 0;
        break;
      case 'blanket':
        this.blanketTimer = duration;
        break;
      case 'hug':
        this.hugTimer = duration;
        break;
      case 'nap':
        // 졸음 펄스는 구름 지속 동안 반복되므로 무적을 길게 주지 않는다
        this.napTimer = duration;
        this.invulnTimer = Math.min(this.invulnTimer, duration);
        break;
      case 'float':
        this.floatTimer = duration;
        break;
      case 'sticky':
        // 웅덩이 안에 있는 동안 계속 끈적해야 하므로 무적은 짧게
        this.stickyTimer = duration;
        this.invulnTimer = Math.min(this.invulnTimer, ITEM_RULES.stickyReHitSec);
        break;
      case 'wet':
        this.wetTimer = duration;
        break;
      default:
        break;
    }
    // 맞으면 드리프트는 끊긴다 (충전은 잃음)
    if (this.drifting) {
      this.drifting = false;
      this.driftCharge = 0;
      this.driftLevel = 0;
    }
    return true;
  }

  /** 외부 밀침 (보호막 터짐 등) */
  push(vx: number, vz: number): void {
    this.pushX += vx;
    this.pushZ += vz;
  }

  /** 위치·방향을 지정하고 주행 상태를 초기화 (스폰·리스폰) */
  reset(x: number, y: number, z: number, heading: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.heading = heading;
    this.speed = 0;
    this.slip = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.boostTimer = 0;
    this.instantWindowTimer = 0;
    this.velX = 0;
    this.velZ = 0;
    this.dirX = Math.sin(heading);
    this.dirZ = Math.cos(heading);
    this.cryTimer = 0;
    this.stunTimer = 0;
    this.invulnTimer = 0;
    this.blanketTimer = 0;
    this.hugTimer = 0;
    this.napTimer = 0;
    this.friendTimer = 0;
    this.floatTimer = 0;
    this.stickyTimer = 0;
    this.wetTimer = 0;
    this.magnetTimer = 0;
    this.pushX = 0;
    this.pushZ = 0;
    this.flowX = 0;
    this.flowZ = 0;
  }

  /** 스피드전: 보관한 부스터 사용. @returns 사용했는지 */
  private pendingGaugeUsed = false;

  useGaugeBoost(): boolean {
    if (!this.gaugeEnabled || this.storedBoosts <= 0 || !this.controlEnabled || this.stunTimer > 0) return false;
    this.storedBoosts -= 1;
    this.applyBoost(KART_TUNING.gaugeBoostDuration);
    // 보통 step 직전에 호출되므로 다음 step 의 이벤트로 보고한다
    this.pendingGaugeUsed = true;
    return true;
  }

  /** 외부에서 부스트 부여 (출발 부스터, 아이템) */
  applyBoost(duration: number): void {
    if (this.boostTimer <= 0) this.events.boostStarted = true;
    this.boostTimer = Math.max(this.boostTimer, duration);
  }

  /**
   * 한 스텝 진행. 이후 velX/velZ 를 물리 바디에 적용하고, 물리 결과를 applyCollisionFeedback 로 돌려준다.
   */
  step(input: KartInput, dt: number): void {
    const ev = this.events;
    ev.driftStarted = false;
    ev.driftEnded = null;
    ev.instantBoost = false;
    ev.boostStarted = false;
    ev.hit = null;
    ev.shieldPopped = false;
    ev.gaugeEarned = false;
    ev.gaugeUsed = this.pendingGaugeUsed;
    this.pendingGaugeUsed = false;

    const T = KART_TUNING;
    this.effectTime += dt;
    // --- 상태 효과 타이머 ---
    if (this.cryTimer > 0) this.cryTimer = Math.max(0, this.cryTimer - dt);
    if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - dt);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.shieldTimer > 0) this.shieldTimer = Math.max(0, this.shieldTimer - dt);
    if (this.hugTimer > 0) this.hugTimer = Math.max(0, this.hugTimer - dt);
    if (this.napTimer > 0) this.napTimer = Math.max(0, this.napTimer - dt);
    if (this.friendTimer > 0) this.friendTimer = Math.max(0, this.friendTimer - dt);
    if (this.floatTimer > 0) this.floatTimer = Math.max(0, this.floatTimer - dt);
    if (this.stickyTimer > 0) this.stickyTimer = Math.max(0, this.stickyTimer - dt);
    if (this.wetTimer > 0) this.wetTimer = Math.max(0, this.wetTimer - dt);
    if (this.magnetTimer > 0) this.magnetTimer = Math.max(0, this.magnetTimer - dt);
    // 소나기·끈적: 그립이 준다 (기믹 배율과 같은 경로)
    if (this.wetTimer > 0) this.gripMult = Math.min(this.gripMult, ITEM_RULES.wetGrip);
    if (this.stickyTimer > 0) this.gripMult = Math.min(this.gripMult, ITEM_RULES.stickyGrip);
    if (this.blanketTimer > 0) {
      this.blanketTimer = Math.max(0, this.blanketTimer - dt);
      // 드리프트 연타로 빨리 벗기기
      if (input.drift && !this.prevDriftHeld) this.blanketTimer = Math.max(0, this.blanketTimer - ITEM_RULES.blanketMashReduce);
    }
    this.prevDriftHeld = input.drift;
    const pushDecay = Math.exp(-6 * dt);
    this.pushX *= pushDecay;
    this.pushZ *= pushDecay;
    if (Math.abs(this.pushX) < 0.01) this.pushX = 0;
    if (Math.abs(this.pushZ) < 0.01) this.pushZ = 0;

    const canControl = this.controlEnabled && this.stunTimer <= 0;
    const throttle = canControl ? clamp(input.throttle, -1, 1) : 0;
    let steer = canControl ? clamp(input.steer, -1, 1) : 0;
    // 울음: 조향이 흔들린다
    if (this.cryTimer > 0 && canControl) steer = clamp(steer + Math.sin(this.effectTime * 9) * ITEM_RULES.cryWobble, -1, 1);
    // 자석: 대상 쪽으로 조향을 보정한다 (오른쪽 회전 = heading 감소 → 원하는 회전 = -오차)
    if (this.magnetTimer > 0 && this.magnetHasTarget && canControl) {
      const desired = Math.atan2(this.magnetTx - this.x, this.magnetTz - this.z);
      const err = wrapAngle(desired - this.heading);
      steer = clamp(steer * 0.35 + clamp(-err * ITEM_RULES.magnetSteer, -1, 1) * 0.65, -1, 1);
    }
    // 이불: 조향이 둔하다. 둥둥: 공중이라 조향이 거의 안 듣는다. 빙판 등: 그립이 줄면 조향도 준다
    const steerMult = (this.blanketTimer > 0 ? ITEM_RULES.blanketSteerMult : 1) * (this.floatTimer > 0 ? ITEM_RULES.floatSteerMult : 1) * (0.45 + 0.55 * this.gripMult);
    const driftHeld = canControl && input.drift;
    const absSpeed = Math.abs(this.speed);

    // --- 타이머 ---
    if (this.boostTimer > 0) this.boostTimer = Math.max(0, this.boostTimer - dt);
    if (this.instantWindowTimer > 0) {
      this.instantWindowTimer = Math.max(0, this.instantWindowTimer - dt);
      if (input.throttlePressed && this.controlEnabled) {
        this.instantWindowTimer = 0;
        this.applyBoost(this.boostTimer + T.instantBoostBonus);
        ev.instantBoost = true;
      }
    }

    // --- 드리프트 시작/종료 ---
    if (!this.drifting) {
      if (driftHeld && this.speed > T.driftMinSpeed && Math.abs(steer) >= T.driftMinSteer) {
        this.drifting = true;
        this.driftDir = steer < 0 ? -1 : 1;
        this.driftCharge = 0;
        this.driftLevel = 0;
        ev.driftStarted = true;
      }
    } else if (!driftHeld || this.speed < T.driftCancelSpeed) {
      const level = driftLevelFor(this.driftCharge);
      this.drifting = false;
      this.driftCharge = 0;
      this.driftLevel = 0;
      ev.driftEnded = level;
      if (level > 0) {
        this.applyBoost(boostDurationForLevel(level));
        this.instantWindowTimer = T.instantBoostWindow;
      }
    }

    // --- 조향 ---
    let turnRate: number;
    if (this.drifting) {
      // 드리프트 방향으로 항상 돌고, 조향 입력으로 조임/풀림을 조절한다.
      const tightness = clamp(steer * this.driftDir, -1, 1); // 1: 안쪽으로 꽉, -1: 바깥으로 풀기
      turnRate = this.driftDir * (T.driftBaseTurn + T.driftSteerRange * tightness) * this.handlingMult * steerMult;
      // 충전: 조향을 안쪽으로 줄수록 빨리 찬다.
      const minRatio = T.driftChargeMinRatio;
      const chargeGain = (minRatio + (1 - minRatio) * Math.max(0, tightness)) * T.driftChargeRate * this.chargeMult;
      this.driftCharge += chargeGain * dt;
      this.driftLevel = driftLevelFor(this.driftCharge);
      // 스피드전: 드리프트가 게이지를 채운다
      if (this.gaugeEnabled && this.storedBoosts < T.gaugeMaxStored) {
        this.boostGauge += chargeGain * dt * T.gaugeFillPerChargeSec;
        if (this.boostGauge >= 1) {
          this.boostGauge -= 1;
          this.storedBoosts += 1;
          ev.gaugeEarned = true;
          if (this.storedBoosts >= T.gaugeMaxStored) this.boostGauge = 0;
        }
      }
    } else {
      const speedRatio = clamp(absSpeed / this.maxSpeed, 0, 1);
      const lowSpeedFactor = clamp(absSpeed / T.steerFullSpeed, 0, 1);
      const highSpeedFactor = 1 - T.steerHighSpeedLoss * speedRatio;
      turnRate = steer * T.steerRate * this.handlingMult * lowSpeedFactor * highSpeedFactor * steerMult;
      if (this.speed < 0) turnRate = -turnRate; // 후진 시 조향 반전
    }
    // turnRate > 0 = 오른쪽 회전 = heading 감소
    this.heading = wrapAngle(this.heading - turnRate * dt);

    // --- 슬립각 (드리프트 연출용 진행 방향 차이) ---
    // 그립이 낮으면(빙판) 드리프트가 아니어도 조향 반대쪽으로 살짝 미끄러진다
    const iceSlip = (1 - this.gripMult) * 0.35 * steer;
    const slipTarget = (this.drifting ? T.driftSlipAngle * this.driftDir * (0.6 + 0.4 * clamp(steer * this.driftDir, 0, 1)) : 0) + iceSlip;
    const prevSlip = this.slip;
    this.slip += (slipTarget - this.slip) * Math.min(1, T.slipRate * dt);
    // 드리프트 중 슬립각이 생길 땐 차체가 코너 안쪽으로 꺾이고 진행 방향은 이어진다.
    // 드리프트가 끝나면 차체는 그대로, 진행 방향이 차체 쪽으로 다시 붙는다(그립 회복).
    if (this.drifting) this.heading = wrapAngle(this.heading - (this.slip - prevSlip));

    // --- 속도 ---
    const maxSpeed = this.maxSpeed;
    if (this.stunTimer > 0) {
      // 냠냠: 그 자리에 멈춘다
      this.speed = Math.max(0, this.speed - T.brakeDecel * 3 * dt);
    } else if (throttle > 0) {
      const accel = this.boostTimer > 0 ? T.boostAccel : T.baseAccel * this.accelMult;
      if (this.speed < maxSpeed) this.speed = Math.min(maxSpeed, this.speed + accel * throttle * dt);
    } else if (throttle < 0) {
      if (this.speed > 0.3) {
        this.speed = Math.max(0, this.speed - T.brakeDecel * -throttle * dt);
      } else {
        this.speed = Math.max(-T.reverseMaxSpeed, this.speed - T.reverseAccel * -throttle * dt);
      }
    } else {
      // 가속 입력 없음: 서서히 멈춘다
      if (this.speed > 0) this.speed = Math.max(0, this.speed - T.coastDecel * dt);
      else if (this.speed < 0) this.speed = Math.min(0, this.speed + T.coastDecel * dt);
    }
    // 최고 속도 초과분(부스트 종료·잔디 진입)은 빠르게 감소
    if (this.speed > maxSpeed) {
      const decay = this.offTrack ? T.offTrackDecel : T.overspeedDecay;
      this.speed = Math.max(maxSpeed, this.speed - decay * dt);
    }
    if (this.drifting) this.speed *= Math.pow(T.driftSpeedRetain, dt * 60);

    // --- 진행 방향·속도 벡터 ---
    // 차체가 진행 방향보다 slip 만큼 오른쪽을 보므로 진행 방향은 그만큼 왼쪽(heading +)
    const moveHeading = this.heading + this.slip;
    this.dirX = Math.sin(moveHeading);
    this.dirZ = Math.cos(moveHeading);
    this.extraX = this.pushX + this.flowX;
    this.extraZ = this.pushZ + this.flowZ;
    this.velX = this.dirX * this.speed + this.extraX;
    this.velZ = this.dirZ * this.speed + this.extraZ;
    // 기믹 배율은 매 스텝 외부에서 다시 설정한다
    this.gripMult = 1;
    this.surfaceSpeedMult = 1;
    this.flowX = 0;
    this.flowZ = 0;
  }

  /** 물리 엔진 없이 위치를 직접 적분한다 (테스트·서버 예측용). 클라이언트는 Rapier 결과를 쓴다 */
  integrate(dt: number): void {
    this.x += this.velX * dt;
    this.z += this.velZ * dt;
  }

  /**
   * 물리 엔진이 실제로 움직인 결과를 반영한다. 벽에 막혀 느려졌으면 속도도 줄인다.
   * @returns 충돌로 잃은 속도 (m/s). 연출(흔들림·효과음)에 사용
   */
  applyCollisionFeedback(x: number, y: number, z: number, actualVelX: number, actualVelZ: number): number {
    this.x = x;
    this.y = y;
    this.z = z;
    // 외부 성분(컨베이어·바람·밀침)은 의도된 속도이므로 빼고 비교한다
    const along = (actualVelX - this.extraX) * this.dirX + (actualVelZ - this.extraZ) * this.dirZ;
    const lost = this.speed - along;
    if (lost > 0.5 && this.speed > 0) {
      this.speed = Math.max(0, along);
      // 꽉 안기: 부딪혀서 떼어낸다
      if (lost > ITEM_RULES.hugDetachImpact && this.hugTimer > 0) this.hugTimer = 0;
      if (this.drifting && this.speed < KART_TUNING.driftCancelSpeed) {
        // 벽에 박혀 느려지면 드리프트도 끊긴다 (충전은 잃음)
        this.drifting = false;
        this.driftCharge = 0;
        this.driftLevel = 0;
        this.events.driftEnded = 0;
      }
      return lost;
    }
    return 0;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
