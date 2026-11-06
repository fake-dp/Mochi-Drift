import type { BotDifficulty } from './bots';
import type { CharacterId } from './characters';

/**
 * 1인 모드 스테이지 10개 — 기획서 §6.2.
 * M4 에서는 1~3 만 플레이 가능(available). 나머지는 M7.
 */
export type Star3Condition =
  | { type: 'wall-hits-max'; value: number }
  | { type: 'drift-boosts-min'; value: number }
  | { type: 'hits-taken-max'; value: number }
  | { type: 'shortcut' }
  | { type: 'press-hits-max'; value: number }
  | { type: 'instant-boosts-min'; value: number }
  | { type: 'falls-max'; value: number }
  | { type: 'lead-last-lap' }
  | { type: 'gauge-boosts-min'; value: number }
  | { type: 'boost-pads-min'; value: number }
  | { type: 'bumper-hits-max'; value: number }
  | { type: 'jumps-min'; value: number }
  | { type: 'cannons-min'; value: number }
  | { type: 'time-under'; value: number };

export interface StageDef {
  id: number;
  name: string;
  trackId: string;
  laps: number;
  botDifficulty: BotDifficulty;
  /** 새 기믹 설명 (스테이지 선택 화면) */
  gimmick: string;
  /** 별 3개 추가 조건 (1위 + 조건) */
  star3: Star3Condition;
  star3Text: string;
  /** 클리어(별 1개 이상) 시 해금되는 캐릭터 */
  unlockCharacter?: CharacterId;
  /** 플레이 가능 여부 (M4: 1~3) */
  available: boolean;
  /** 규칙: 아이템전(기본) / 스피드전(아이템 없음, 부스터 게이지) */
  rules?: 'items' | 'speed';
}

export const STAGES: readonly StageDef[] = [
  { id: 1, name: '들판 피크닉', trackId: 'picnic', laps: 2, botDifficulty: 1, gimmick: '넓은 도로', star3: { type: 'wall-hits-max', value: 3 }, star3Text: '벽 충돌 3회 이하', available: true },
  { id: 2, name: '들판 피크닉 R', trackId: 'picnic-r', laps: 3, botDifficulty: 1, gimmick: '점프대', star3: { type: 'drift-boosts-min', value: 10 }, star3Text: '드리프트 부스트 10회', unlockCharacter: 'bangul', available: true },
  { id: 3, name: '꽃밭 언덕', trackId: 'flower-hill', laps: 3, botDifficulty: 2, gimmick: '오르막·내리막', star3: { type: 'hits-taken-max', value: 0 }, star3Text: '아이템 피격 0회', available: true },
  { id: 4, name: '과자 공장', trackId: 'factory', laps: 3, botDifficulty: 2, gimmick: '컨베이어 벨트', star3: { type: 'shortcut' }, star3Text: '컨베이어 역이용 지름길 통과', unlockCharacter: 'nurung', available: true },
  { id: 5, name: '과자 공장 지하', trackId: 'factory-b', laps: 3, botDifficulty: 3, gimmick: '초콜릿 웅덩이, 프레스', star3: { type: 'press-hits-max', value: 0 }, star3Text: '프레스 피격 0회', available: true },
  { id: 6, name: '눈사람 마을', trackId: 'snow', laps: 3, botDifficulty: 3, gimmick: '빙판, 눈덩이', star3: { type: 'instant-boosts-min', value: 5 }, star3Text: '순간 부스터 5회', unlockCharacter: 'bbojjak', available: true },
  { id: 7, name: '눈사람 마을 정상', trackId: 'snow-peak', laps: 3, botDifficulty: 4, gimmick: '좁은 절벽길', star3: { type: 'falls-max', value: 0 }, star3Text: '낙하 0회', available: true },
  { id: 8, name: '밤의 장난감방', trackId: 'toyroom', laps: 3, botDifficulty: 4, gimmick: '움직이는 블록', star3: { type: 'lead-last-lap' }, star3Text: '1위로 마지막 랩 유지', unlockCharacter: 'kkomul', available: true },
  { id: 9, name: '폭풍 구름길', trackId: 'storm', laps: 3, botDifficulty: 5, gimmick: '바람, 번개 · 스피드전', star3: { type: 'gauge-boosts-min', value: 2 }, star3Text: '부스트 게이지 2회 이상 사용', available: true, rules: 'speed' },
  { id: 10, name: '별빛 레인보우', trackId: 'rainbow', laps: 3, botDifficulty: 5, gimmick: '모든 기믹 + 중력 반전', star3: { type: 'time-under', value: 170 }, star3Text: '1위 + 2:50 안에 완주', available: true },
  // 보너스 스테이지 (M9: 맵 확장)
  { id: 11, name: '꿀벌 농장', trackId: 'honey-farm', laps: 3, botDifficulty: 4, gimmick: '뱅킹 코너, 부스트 패드, 젤리 범퍼, 꿀 웅덩이', star3: { type: 'boost-pads-min', value: 8 }, star3Text: '부스트 패드 8회', available: true },
  { id: 12, name: '달빛 항구', trackId: 'harbor', laps: 3, botDifficulty: 5, gimmick: '교차 다리, 바닷바람, 부표 범퍼', star3: { type: 'bumper-hits-max', value: 0 }, star3Text: '범퍼 피격 0회', available: true },
  // 월드 2: 다이내믹 트랙 (M10)
  { id: 13, name: '하늘 섬 점프', trackId: 'sky-islands', laps: 3, botDifficulty: 3, gimmick: '끊긴 길 점프 3곳, 대포', star3: { type: 'falls-max', value: 0 }, star3Text: '낙하 0회', available: true },
  { id: 14, name: '용암 화산길', trackId: 'volcano-run', laps: 3, botDifficulty: 3, gimmick: '급경사, 용암 웅덩이, 회전 바, 터널', star3: { type: 'hits-taken-max', value: 1 }, star3Text: '아이템 피격 1회 이하', available: true },
  { id: 15, name: '크리스탈 동굴', trackId: 'crystal-cave', laps: 3, botDifficulty: 4, gimmick: '좁은 길, 긴 터널, 수정 빙판', star3: { type: 'wall-hits-max', value: 4 }, star3Text: '벽 충돌 4회 이하', available: true },
  { id: 16, name: '나선 타워', trackId: 'spiral-tower', laps: 2, botDifficulty: 4, gimmick: '나선 상승 두 바퀴, 급하강, 센 뱅킹', star3: { type: 'drift-boosts-min', value: 12 }, star3Text: '드리프트 부스트 12회', available: true },
  { id: 17, name: '용암 협곡', trackId: 'lava-canyon', laps: 3, botDifficulty: 4, gimmick: '협곡 점프 3곳, 대포 2번, 부스트 체인', star3: { type: 'cannons-min', value: 6 }, star3Text: '대포 6회 (매 랩 2번)', available: true },
  { id: 18, name: '장난감 롤러코스터', trackId: 'toy-coaster', laps: 3, botDifficulty: 4, gimmick: '언덕 연속, 프로펠러, 미니카', star3: { type: 'instant-boosts-min', value: 6 }, star3Text: '순간 부스터 6회', available: true },
  { id: 19, name: '눈썰매 활강', trackId: 'snow-slide', laps: 3, botDifficulty: 5, gimmick: '긴 활강, 빙판, 눈덩이, 대포로 복귀', star3: { type: 'jumps-min', value: 3 }, star3Text: '점프 3회', available: true },
  { id: 20, name: '공장 급행', trackId: 'factory-express', laps: 3, botDifficulty: 5, gimmick: '고속 컨베이어, 프레스, 터널, 대포', star3: { type: 'press-hits-max', value: 0 }, star3Text: '프레스 피격 0회', available: true },
  { id: 21, name: '폭풍 8자 스피드웨이', trackId: 'storm-eight', laps: 3, botDifficulty: 5, gimmick: '8자 교차, 바람, 번개 · 스피드전', star3: { type: 'gauge-boosts-min', value: 4 }, star3Text: '부스트 게이지 4회 이상', available: true, rules: 'speed' },
  { id: 22, name: '레인보우 스카이 로드', trackId: 'rainbow-sky', laps: 3, botDifficulty: 5, gimmick: '하늘 길: 점프·대포·중력 반전·컨베이어', star3: { type: 'boost-pads-min', value: 10 }, star3Text: '부스트 패드 10회', available: true },
];

export function getStage(id: number): StageDef {
  const s = STAGES.find((st) => st.id === id);
  if (!s) throw new Error(`알 수 없는 스테이지: ${id}`);
  return s;
}

/** 별 계산에 쓰는 레이스 결과 요약 */
export interface RaceSummary {
  rank: number;
  totalTime: number;
  wallHits: number;
  driftBoosts: number;
  instantBoosts: number;
  hitsTaken: number;
  falls: number;
  /** 마지막 랩 내내 1위였는지 */
  ledLastLap: boolean;
  /** 프레스에 눌린 횟수 */
  pressHits: number;
  /** 지름길을 지났는지 */
  shortcutTaken: boolean;
  /** 스피드전 부스터 게이지 사용 횟수 */
  gaugeBoosts: number;
  /** 부스트 패드를 밟은 횟수 */
  boostPads: number;
  /** 젤리 범퍼에 부딪힌 횟수 */
  bumperHits: number;
  /** 점프대 점프 횟수 */
  jumps: number;
  /** 대포 탑승 횟수 */
  cannons: number;
}

export function star3Met(cond: Star3Condition, r: RaceSummary): boolean {
  switch (cond.type) {
    case 'wall-hits-max':
      return r.wallHits <= cond.value;
    case 'drift-boosts-min':
      return r.driftBoosts >= cond.value;
    case 'hits-taken-max':
      return r.hitsTaken <= cond.value;
    case 'instant-boosts-min':
      return r.instantBoosts >= cond.value;
    case 'falls-max':
      return r.falls <= cond.value;
    case 'lead-last-lap':
      return r.ledLastLap;
    case 'time-under':
      return r.totalTime <= cond.value;
    case 'press-hits-max':
      return r.pressHits <= cond.value;
    case 'shortcut':
      return r.shortcutTaken;
    case 'gauge-boosts-min':
      return r.gaugeBoosts >= cond.value;
    case 'boost-pads-min':
      return r.boostPads >= cond.value;
    case 'bumper-hits-max':
      return r.bumperHits <= cond.value;
    case 'jumps-min':
      return r.jumps >= cond.value;
    case 'cannons-min':
      return r.cannons >= cond.value;
    default:
      return false;
  }
}

/** 별 개수: 완주 1 / 3위 이내 2 / 1위 + 조건 3 */
export function computeStars(stage: StageDef, r: RaceSummary): 0 | 1 | 2 | 3 {
  if (r.rank <= 0) return 0;
  if (r.rank === 1 && star3Met(stage.star3, r)) return 3;
  if (r.rank <= 3) return 2;
  return 1;
}

/** 스테이지 n 이 열렸는지: 1은 항상, 그 외엔 이전 스테이지를 클리어(별 1 이상) */
export function isStageUnlocked(stageId: number, starsByStage: Readonly<Record<number, number>>): boolean {
  if (stageId <= 1) return true;
  return (starsByStage[stageId - 1] ?? 0) >= 1;
}
