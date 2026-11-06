/** 레이스 진행 규칙 수치 — 기획서 §5.2(출발 부스터), §5.3(랩·순위), §6 */
export const RACE_RULES = {
  /** 카운트다운 숫자 개수 (3 → 2 → 1 → GO) */
  countdownSteps: 3,
  /** 숫자 하나당 시간 (초) */
  countdownStepSec: 1.0,
  /** 카운트다운 시작 전 대기 (카메라 정리용) */
  countdownDelaySec: 0.8,
  /** "GO" 표시 유지 시간 */
  goDisplaySec: 0.9,
  /** 체크포인트 통과 판정 시 중심선에서 허용하는 좌우 거리 = 도로 반폭 × 이 값 */
  checkpointLateralTolerance: 1.35,
  /** 한 스텝에 이 거리(m) 이상 진행도가 튀면 체크포인트 통과로 치지 않는다 (순간이동·리스폰 방지) */
  checkpointMaxStep: 25,
  /** 역주행 경고까지 걸리는 시간 (초) */
  wrongWayWarnSec: 1.0,
  /** 완주 후 결과 화면까지 대기 (초) */
  resultDelaySec: 1.6,
} as const;
