/** 트랙 기믹 수치 — 기획서 §6.2 스테이지 기믹 */
export const HAZARD_RULES = {
  /** 초콜릿 웅덩이 최고 속도 배율 */
  puddleSpeedMult: 0.55,
  /** 프레스가 올라가 있을 때 높이 (m) */
  pressLift: 7,
  /** 프레스에 눌렸을 때 정지 시간 */
  pressStunSec: 1.0,
  /** 눈덩이 반지름·정지 시간·밀침 */
  snowballRadius: 1.6,
  snowballStunSec: 0.8,
  snowballPush: 7,
  /** 움직이는 블록·미니카 정지 시간·밀침 */
  blockStunSec: 0.6,
  blockPush: 6,
  /** 번개: 번쩍이는 시간, 맞으면 울음 */
  lightningFlashSec: 0.35,
  lightningCrySec: 1.2,
  /** 뽀짝(빙판 미끄러짐 감소): 그립 손실의 이 비율만큼 회복 */
  iceGripTraitBonus: 0.6,
  /** 부스트 패드: 부스트 지속, 같은 패드 재사용 대기 */
  boostPadSec: 1.0,
  boostPadCooldownSec: 1.5,
  /** 젤리 범퍼: 기본 반지름, 튕겨 나가는 속도, 남는 속도 비율 */
  bumperRadius: 1.4,
  bumperPush: 12,
  bumperSpeedMult: 0.55,
  /** 회전 바: 맞으면 정지 시간·밀침, 막대 두께 */
  spinnerStunSec: 0.7,
  spinnerPush: 8,
  spinnerThickness: 0.9,
  /** 대포: 비행 속도, 기본 최고 높이, 착지 후 속도 */
  cannonSpeed: 42,
  cannonHeight: 12,
  cannonLandSpeed: 26,
  /** 도로 밖(도로 가장자리 + 이 거리)에 이 시간 이상 있으면 복귀 */
  offTrackRespawnMargin: 6,
  offTrackRespawnSec: 2.5,
} as const;
