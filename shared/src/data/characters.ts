/**
 * 캐릭터 8명 능력치 — 기획서 §3.
 * 능력치는 1~5, 합계는 전원 15로 동일.
 */
export type CharacterId = 'kong' | 'bori' | 'mongsil' | 'todo' | 'bbojjak' | 'nurung' | 'kkomul' | 'bangul';

export interface CharacterStats {
  speed: number;
  accel: number;
  handling: number;
  weight: number;
  luck: number;
}

export type CharacterTrait =
  | 'balanced'
  | 'quick-start'
  | 'heavy'
  | 'fast-drift-charge'
  | 'ice-grip'
  | 'lucky-items'
  | 'top-speed'
  | 'long-jump';

export interface CharacterDef {
  id: CharacterId;
  name: string;
  nameEn: string;
  motif: string;
  stats: CharacterStats;
  trait: CharacterTrait;
  /** 처음부터 사용 가능한지 */
  unlockedByDefault: boolean;
  /** 대표 색상 (코드 생성 모델·UI에 사용) */
  color: string;
}

export const CHARACTERS: readonly CharacterDef[] = [
  { id: 'kong', name: '콩이', nameEn: 'Kong', motif: '하얀 찹쌀떡', stats: { speed: 3, accel: 3, handling: 3, weight: 3, luck: 3 }, trait: 'balanced', unlockedByDefault: true, color: '#fff7f0' },
  { id: 'bori', name: '보리', nameEn: 'Bori', motif: '햄스터', stats: { speed: 2, accel: 5, handling: 3, weight: 2, luck: 3 }, trait: 'quick-start', unlockedByDefault: true, color: '#f3c98b' },
  { id: 'mongsil', name: '몽실', nameEn: 'Mongsil', motif: '구름 양', stats: { speed: 3, accel: 2, handling: 2, weight: 5, luck: 3 }, trait: 'heavy', unlockedByDefault: true, color: '#e9eefb' },
  { id: 'todo', name: '토도', nameEn: 'Todo', motif: '도토리 다람쥐', stats: { speed: 3, accel: 3, handling: 5, weight: 2, luck: 2 }, trait: 'fast-drift-charge', unlockedByDefault: false, color: '#c88a5a' },
  { id: 'bbojjak', name: '뽀짝', nameEn: 'Bbojjak', motif: '아기 펭귄', stats: { speed: 3, accel: 3, handling: 3, weight: 3, luck: 3 }, trait: 'ice-grip', unlockedByDefault: false, color: '#6f8fb3' },
  { id: 'nurung', name: '누룽', nameEn: 'Nurung', motif: '누룽지 고양이', stats: { speed: 3, accel: 3, handling: 2, weight: 2, luck: 5 }, trait: 'lucky-items', unlockedByDefault: false, color: '#e0b26a' },
  { id: 'kkomul', name: '꼬물', nameEn: 'Kkomul', motif: '애벌레', stats: { speed: 5, accel: 2, handling: 2, weight: 3, luck: 3 }, trait: 'top-speed', unlockedByDefault: false, color: '#9fd39a' },
  { id: 'bangul', name: '방울', nameEn: 'Bangul', motif: '물방울 개구리', stats: { speed: 3, accel: 3, handling: 3, weight: 2, luck: 4 }, trait: 'long-jump', unlockedByDefault: false, color: '#8fd6e8' },
];

export const CHARACTER_STAT_TOTAL = 15;

/** 능력치 1칸당 체감 비율. 3을 기준으로 1→-8%, 5→+8% (기획서 §3 "±8% 이내") */
export const STAT_STEP_RATIO = 0.04;

export function getCharacter(id: CharacterId): CharacterDef {
  const found = CHARACTERS.find((c) => c.id === id);
  if (!found) throw new Error(`알 수 없는 캐릭터: ${id}`);
  return found;
}

/** 능력치(1~5)를 배율로 변환: 3 → 1.0, 1 → 0.92, 5 → 1.08 */
export function statToMultiplier(stat: number): number {
  const clamped = Math.min(5, Math.max(1, stat));
  return 1 + (clamped - 3) * STAT_STEP_RATIO;
}
