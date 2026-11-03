import { statToMultiplier, type CharacterDef } from '../data/characters';
import { KART_TUNING, boostDurationForLevel, driftLevelFor, type DriftLevel } from '../data/kart';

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
}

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

  readonly events: KartEvents = { driftStarted: false, driftEnded: null, instantBoost: false, boostStarted: false };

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
    let max = KART_TUNING.baseMaxSpeed * this.speedMult;
    if (this.boostTimer > 0) max *= KART_TUNING.boostSpeedMult;
    if (this.offTrack) max *= KART_TUNING.offTrackSpeedMult;
    return max;
  }

  get boosting(): boolean {
    return this.boostTimer > 0;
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

    const T = KART_TUNING;
    const throttle = this.controlEnabled ? clamp(input.throttle, -1, 1) : 0;
    const steer = this.controlEnabled ? clamp(input.steer, -1, 1) : 0;
    const driftHeld = this.controlEnabled && input.drift;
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
      turnRate = this.driftDir * (T.driftBaseTurn + T.driftSteerRange * tightness) * this.handlingMult;
      // 충전: 조향을 안쪽으로 줄수록 빨리 찬다.
      const minRatio = T.driftChargeMinRatio;
      const chargeGain = (minRatio + (1 - minRatio) * Math.max(0, tightness)) * T.driftChargeRate * this.chargeMult;
      this.driftCharge += chargeGain * dt;
      this.driftLevel = driftLevelFor(this.driftCharge);
    } else {
      const speedRatio = clamp(absSpeed / this.maxSpeed, 0, 1);
      const lowSpeedFactor = clamp(absSpeed / T.steerFullSpeed, 0, 1);
      const highSpeedFactor = 1 - T.steerHighSpeedLoss * speedRatio;
      turnRate = steer * T.steerRate * this.handlingMult * lowSpeedFactor * highSpeedFactor;
      if (this.speed < 0) turnRate = -turnRate; // 후진 시 조향 반전
    }
    // turnRate > 0 = 오른쪽 회전 = heading 감소
    this.heading = wrapAngle(this.heading - turnRate * dt);

    // --- 슬립각 (드리프트 연출용 진행 방향 차이) ---
    const slipTarget = this.drifting ? T.driftSlipAngle * this.driftDir * (0.6 + 0.4 * clamp(steer * this.driftDir, 0, 1)) : 0;
    const prevSlip = this.slip;
    this.slip += (slipTarget - this.slip) * Math.min(1, T.slipRate * dt);
    // 드리프트 중 슬립각이 생길 땐 차체가 코너 안쪽으로 꺾이고 진행 방향은 이어진다.
    // 드리프트가 끝나면 차체는 그대로, 진행 방향이 차체 쪽으로 다시 붙는다(그립 회복).
    if (this.drifting) this.heading = wrapAngle(this.heading - (this.slip - prevSlip));

    // --- 속도 ---
    const maxSpeed = this.maxSpeed;
    if (throttle > 0) {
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
    this.velX = this.dirX * this.speed;
    this.velZ = this.dirZ * this.speed;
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
    const along = actualVelX * this.dirX + actualVelZ * this.dirZ;
    const lost = this.speed - along;
    if (lost > 0.5 && this.speed > 0) {
      this.speed = Math.max(0, along);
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
