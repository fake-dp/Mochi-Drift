/** 튜토리얼 단계 — 기획서 §6.1 */
export type TutorialStepId = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6';

export interface TutorialStepDef {
  id: TutorialStepId;
  title: string;
  /** 배우는 것 */
  learn: string;
  /** 화면 안내 문구 (PC 키보드 기준) */
  hint: string;
  /** 목표 횟수 (진행도 표시) */
  goal: number;
}

export const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  { id: 'T1', title: '가속과 조향', learn: '가속·조향', hint: '↑ 로 달리고 ← → 로 방향을 바꿔 콘 사이를 지나가 보자', goal: 5 },
  { id: 'T2', title: '브레이크와 코너', learn: '브레이크·코너', hint: '코너 앞에서 ↓ 로 속도를 줄이고, 벽에 닿지 않게 코너 3개를 돌자', goal: 3 },
  { id: 'T3', title: '드리프트', learn: '드리프트', hint: '코너에서 Shift 를 누른 채 꺾으면 드리프트! 불꽃이 주황색이 될 때까지 유지해 보자', goal: 1 },
  { id: 'T4', title: '순간 부스터', learn: '미니 부스트·순간 부스터', hint: '드리프트를 놓은 직후 ↑ 를 다시 누르면 더 긴 부스트! 한 번 성공해 보자', goal: 1 },
  { id: 'T5', title: '아이템', learn: '아이템', hint: '상자를 먹고 Ctrl 또는 E 로 울음 폭탄을 던져 앞의 표적을 맞히자', goal: 1 },
  { id: 'T6', title: '미니 레이스', learn: '실전', hint: '친구 셋과 한 바퀴! 배운 것을 모두 써 보자', goal: 1 },
];

export const TUTORIAL_RULES = {
  /** T1 콘 게이트 개수·간격 (출발 직선에 놓는다) */
  coneGates: 5,
  coneGateSpacing: 18,
  /** T1 게이트 통과 허용 폭 (중심선에서 ±) */
  coneGateHalfWidth: 3.2,
  /** T2 코너로 치는 구간: 진행 거리 비율 */
  cornerZones: [
    [0.3, 0.42],
    [0.5, 0.6],
    [0.68, 0.8],
  ] as const,
  /** T2 벽 충돌 판정 속도 손실 (m/s) */
  wallHitImpact: 4,
  /** T5 표적 위치: 플레이어 앞 거리 (m) */
  targetAhead: 28,
  /** T6 봇 수·랩 */
  miniRaceBots: 3,
  miniRaceLaps: 1,
  /** 완료 시 해금 캐릭터 */
  unlockCharacter: 'todo' as const,
} as const;
