/**
 * 카트 주행 튜닝 수치 — 기획서 §5.
 * 모든 단위는 m, m/s, rad, 초. 게임 규칙 수치는 이 파일(shared)에만 둔다.
 */
export const KART_TUNING = {
  /** 기본 최고 속도 (능력치 3 기준) */
  baseMaxSpeed: 30,
  /** 기본 가속도 */
  baseAccel: 16,
  /** 브레이크 감속도 */
  brakeDecel: 30,
  /** 후진 최고 속도 */
  reverseMaxSpeed: 9,
  /** 후진 가속도 */
  reverseAccel: 8,
  /** 가속 입력이 없을 때 감속도 */
  coastDecel: 6,
  /** 최고 속도를 넘긴 상태(부스트 종료 후)에서 되돌아오는 감속도 */
  overspeedDecay: 10,
  /** 트랙 밖(잔디) 최고 속도 배율 */
  offTrackSpeedMult: 0.55,
  /** 트랙 밖 감속도 (최고 속도를 넘은 만큼 빠르게 줄인다) */
  offTrackDecel: 14,

  /** 일반 조향 각속도 (rad/s, 능력치 3 기준) */
  steerRate: 2.1,
  /** 이 속도 이상이면 조향이 100% (저속에서는 비례해서 줄어듦) */
  steerFullSpeed: 6,
  /** 고속에서 조향이 둔해지는 비율 (최고 속도에서 1 - 이 값) */
  steerHighSpeedLoss: 0.3,

  /** 드리프트 시작 최소 속도 */
  driftMinSpeed: 11,
  /** 이 속도 아래로 떨어지면 드리프트가 강제 종료된다 */
  driftCancelSpeed: 7,
  /** 드리프트 시작에 필요한 최소 조향 입력 */
  driftMinSteer: 0.2,
  /**
   * 드리프트 중 기본 회전 각속도 (드리프트 방향으로 항상 돈다).
   * 조향 중립이면 0.9 rad/s → 30 m/s 에서 반지름 약 33 m (연습 트랙 코너 수준)
   */
  driftBaseTurn: 0.9,
  /** 드리프트 중 조향 입력으로 조절되는 회전 각속도 범위 (안쪽 꽉: 2.0, 바깥쪽 꽉: 0 = 직진) */
  driftSteerRange: 1.1,
  /** 드리프트 충전 속도의 최소 비율 (조향을 바깥으로 풀어도 이만큼은 찬다) */
  driftChargeMinRatio: 0.75,
  /** 드리프트 중 최대 슬립각 (차체 방향과 진행 방향의 차이) */
  driftSlipAngle: 0.55,
  /** 슬립각이 목표로 수렴하는 속도 (1/s) */
  slipRate: 6,
  /** 드리프트 중 프레임(1/60s)당 속도 유지 배율. 0.997 ≈ 초당 16% 감속, 가속을 누르고 있으면 거의 유지 */
  driftSpeedRetain: 0.997,
  /** 초당 드리프트 충전량 (조향을 꽉 채웠을 때) */
  driftChargeRate: 1,
  /** 충전 단계 임계값 (파랑 → 주황 → 보라) */
  driftLevelThresholds: [0.8, 1.7, 2.8] as const,
  /** 단계별 미니 부스트 지속시간 (초) — 기획서: 0.6 / 1.0 / 1.5 */
  driftBoostDurations: [0.6, 1.0, 1.5] as const,

  /** 드리프트 종료 후 순간 부스터 입력 허용 시간 */
  instantBoostWindow: 0.25,
  /** 순간 부스터 추가 지속시간 */
  instantBoostBonus: 0.5,

  /** 부스트 중 최고 속도 배율 */
  boostSpeedMult: 1.32,
  /** 부스트 중 가속도 */
  boostAccel: 45,

  /** 스피드전 부스터 게이지: 드리프트 충전 1초당 차는 양 (3초 드리프트 ≈ 1개), 최대 보관 수, 사용 시 부스트 지속 */
  gaugeFillPerChargeSec: 0.34,
  gaugeMaxStored: 2,
  gaugeBoostDuration: 1.6,

  /** 출발 부스터 지속시간 (카운트다운 GO 직전 타이밍) */
  startBoostDuration: 1.0,
  /** GO 이전에 이 시간 안에 가속을 누르고 있으면 출발 부스터 */
  startBoostWindow: 0.35,

  /** 이 높이 아래로 떨어지면 낙하 판정 */
  fallY: -6,
  /** 낙하 후 복귀까지 시간 (기획서: 1.5초) */
  respawnDelay: 1.5,

  /** 충돌 콜라이더 반지름 */
  colliderRadius: 0.75,
  /** 콜라이더 중심 높이 */
  colliderHeight: 0.75,
  /** 차체 질량 (능력치 무게 3 기준) */
  baseMass: 60,
} as const;

export type DriftLevel = 0 | 1 | 2 | 3;

/** 드리프트 단계 색상 (파랑 → 주황 → 보라). HUD와 불꽃 이펙트가 같이 쓴다 */
export const DRIFT_LEVEL_COLORS: Record<Exclude<DriftLevel, 0>, string> = {
  1: '#4fc3f7',
  2: '#ffa94d',
  3: '#c084fc',
};

/** 충전량(초) → 단계 */
export function driftLevelFor(charge: number): DriftLevel {
  const [t1, t2, t3] = KART_TUNING.driftLevelThresholds;
  if (charge >= t3) return 3;
  if (charge >= t2) return 2;
  if (charge >= t1) return 1;
  return 0;
}

/** 단계 → 미니 부스트 지속시간 */
export function boostDurationForLevel(level: DriftLevel): number {
  if (level === 0) return 0;
  return KART_TUNING.driftBoostDurations[level - 1] ?? 0;
}

/** 현재 단계 안에서의 진행도 0~1 (HUD 게이지용). 3단계면 1 */
export function driftChargeProgress(charge: number): number {
  const level = driftLevelFor(charge);
  const th = KART_TUNING.driftLevelThresholds;
  if (level === 3) return 1;
  const lo = level === 0 ? 0 : (th[level - 1] ?? 0);
  const hi = th[level] ?? lo + 1;
  return Math.min(1, Math.max(0, (charge - lo) / (hi - lo)));
}
