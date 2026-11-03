import { KART_TUNING } from '../data/kart';
import { ITEM_RULES } from '../data/items';
import type { KartNetState } from './messages';

/**
 * 서버 위치 검증 — 기획서 §10.3 "속도 상한·순간이동 검사".
 * 한 번에 허용되는 이동 거리 = (최고 속도 × 부스트 × 여유) × 경과 시간 + 밀침 여유.
 */
export const VALIDATION = {
  /** 속도 상한 여유 배율 (능력치·러버밴딩·충돌 밀림 포함) */
  speedSlack: 1.35,
  /** 추가 허용 거리 (m): 보호막 밀침·네트워크 지터 */
  extraMeters: 3,
  /** 이 횟수 이상 연속 위반이면 마지막 유효 위치로 되돌린다 */
  maxStrikes: 3,
} as const;

export function maxTravel(elapsedSec: number): number {
  const top = KART_TUNING.baseMaxSpeed * 1.08 * KART_TUNING.boostSpeedMult * VALIDATION.speedSlack;
  return top * Math.max(elapsedSec, 0.01) + VALIDATION.extraMeters + ITEM_RULES.shieldPopPush * 0.3;
}

/** 이동이 허용 범위 안인지 */
export function isPlausibleMove(prev: { x: number; z: number }, next: KartNetState, elapsedSec: number): boolean {
  if (next.teleport) return true;
  const d = Math.hypot(next.x - prev.x, next.z - prev.z);
  return d <= maxTravel(elapsedSec);
}

/** 숫자 필드가 유한한지 (조작된 패킷 방어) */
export function isFiniteState(s: KartNetState): boolean {
  return [s.x, s.y, s.z, s.heading, s.speed, s.slip].every((v) => typeof v === 'number' && Number.isFinite(v)) && Math.abs(s.speed) < 200;
}
