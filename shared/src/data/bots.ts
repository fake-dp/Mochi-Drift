/**
 * 봇 난이도 파라미터 — 기획서 §6.2.
 * 조정 축: 레이싱 라인 정확도, 드리프트 사용률, 아이템 사용 지능, 최고 속도 보정, 러버밴딩 폭.
 * 러버밴딩은 티 나지 않게: 뒤처진 봇 최대 +5%, 앞선 봇 최대 −3%.
 */
export type BotDifficulty = 1 | 2 | 3 | 4 | 5;

export interface BotParams {
  /** 레이싱 라인에서 벗어나는 흔들림 진폭 (m) */
  lineNoise: number;
  /** 코너에서 드리프트를 시도할 확률 0~1 */
  driftUse: number;
  /** 아이템을 "잘" 쓰는 정도 0~1 (타이밍·대상 판단) */
  itemSmart: number;
  /** 최고 속도 배율 (플레이어 기준 1.0) */
  topSpeedMult: number;
  /** 아이템 사용까지 최소 지연 (초) */
  itemDelaySec: number;
  /** 출발 부스터 성공 확률 */
  startBoostChance: number;
}

/** 스피드전에서 봇·자동 조향이 드리프트를 시작하는 코너 크기 (기본 1.1 → 완만한 코너도 드리프트) */
export const SPEED_MODE_DRIFT_THRESHOLD = 0.55;

export const BOT_PARAMS: Record<BotDifficulty, BotParams> = {
  1: { lineNoise: 2.6, driftUse: 0.15, itemSmart: 0.2, topSpeedMult: 0.86, itemDelaySec: 3.0, startBoostChance: 0.1 },
  2: { lineNoise: 2.0, driftUse: 0.35, itemSmart: 0.4, topSpeedMult: 0.9, itemDelaySec: 2.2, startBoostChance: 0.3 },
  3: { lineNoise: 1.4, driftUse: 0.6, itemSmart: 0.6, topSpeedMult: 0.94, itemDelaySec: 1.5, startBoostChance: 0.5 },
  4: { lineNoise: 0.9, driftUse: 0.8, itemSmart: 0.8, topSpeedMult: 0.97, itemDelaySec: 1.0, startBoostChance: 0.7 },
  5: { lineNoise: 0.5, driftUse: 1.0, itemSmart: 1.0, topSpeedMult: 1.0, itemDelaySec: 0.6, startBoostChance: 0.9 },
};

export const RUBBER_BAND = {
  /** 뒤처진 봇 최대 가속 보정 */
  behindMax: 0.05,
  /** 앞선 봇 최대 감속 보정 */
  aheadMax: 0.03,
  /** 이 거리(m) 차이에서 보정이 최대가 된다 */
  fullEffectDistance: 90,
} as const;

/** 플레이어와의 거리 차(양수 = 봇이 뒤처짐)로 속도 배율을 계산 */
export function rubberBandMult(gapBehind: number): number {
  const t = Math.min(1, Math.abs(gapBehind) / RUBBER_BAND.fullEffectDistance);
  return gapBehind >= 0 ? 1 + RUBBER_BAND.behindMax * t : 1 - RUBBER_BAND.aheadMax * t;
}

/** 봇 수 기본값: 플레이어 포함 8대 */
export const RACE_KART_COUNT = 8;
