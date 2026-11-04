/**
 * 아이템 정의와 순위별 확률표 — 기획서 §7.
 * M3 에서는 4종(울음 폭탄, 간식 미끼, 비눗방울 보호막, 용기 부스터)만 사용한다. 나머지 4종은 M7.
 */
export type ItemId =
  | 'cry-bomb'
  | 'snack-lure'
  | 'bubble-shield'
  | 'courage-boost'
  | 'blanket'
  | 'hug'
  | 'nap-cloud'
  | 'friend-call'
  | 'bubble-gun'
  | 'honey-pot'
  | 'magnet'
  | 'rain-shower';

export interface ItemDef {
  id: ItemId;
  name: string;
  /** 짧은 설명 (HUD 툴팁·튜토리얼) */
  description: string;
  /** 효과 지속시간(초). 용기 부스터는 순위에 따라 min~max */
  duration: number;
  durationMax?: number;
  /** 구현 완료 여부 (확률표는 구현된 것만 사용) */
  implemented: boolean;
  /** HUD 색상 */
  color: string;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  'cry-bomb': { id: 'cry-bomb', name: '울음 폭탄', description: '앞으로 던진다. 맞으면 엉엉 울며 느려진다', duration: 2.0, implemented: true, color: '#4fc3f7' },
  'snack-lure': { id: 'snack-lure', name: '간식 미끼', description: '뒤에 떡을 떨군다. 밟으면 멈춰서 냠냠', duration: 1.2, implemented: true, color: '#fff1d6' },
  'bubble-shield': { id: 'bubble-shield', name: '비눗방울 보호막', description: '공격 1회 방어. 터질 때 주변을 살짝 밀친다', duration: 8.0, implemented: true, color: '#b9f0ff' },
  'courage-boost': { id: 'courage-boost', name: '용기 부스터', description: '부스트. 순위가 낮을수록 더 길고 강하다', duration: 1.0, durationMax: 2.5, implemented: true, color: '#ffa94d' },
  blanket: { id: 'blanket', name: '이불 덮기', description: '바로 앞 차에 날아가 이불을 덮는다. 조향 둔화 + 감속. 드리프트 연타로 빨리 벗긴다', duration: 2.0, implemented: true, color: '#f3c98b' },
  hug: { id: 'hug', name: '꽉 안기', description: '가장 가까운 옆 차에 달라붙어 속도를 빼앗는다. 부딪히면 떨어진다', duration: 2.5, implemented: true, color: '#ff9fb6' },
  'nap-cloud': { id: 'nap-cloud', name: '낮잠 구름', description: '1등 머리 위를 따라가며 졸음 감속. 지붕 아래를 지나면 사라진다', duration: 4.0, implemented: true, color: '#c9c3e6' },
  'friend-call': { id: 'friend-call', name: '친구 소환', description: '친구가 뒤에서 밀어주고 앞의 방해물을 치운다', duration: 2.0, implemented: true, color: '#9fd39a' },
  'bubble-gun': { id: 'bubble-gun', name: '비눗방울 총', description: '앞으로 비눗방울 세 발. 맞으면 둥둥 떠서 느려진다', duration: 1.5, implemented: true, color: '#d6f4ff' },
  'honey-pot': { id: 'honey-pot', name: '꿀단지', description: '앞으로 던져 끈적한 꿀 웅덩이를 만든다. 밟으면 끈적끈적', duration: 1.2, implemented: true, color: '#ffc14d' },
  magnet: { id: 'magnet', name: '자석', description: '앞 차에게 쭉 끌려간다. 따라잡기용', duration: 3.0, implemented: true, color: '#ff6b6b' },
  'rain-shower': { id: 'rain-shower', name: '소나기', description: '앞에 있는 모두에게 소나기. 길이 미끄러워진다', duration: 3.0, implemented: true, color: '#8ec5ff' },
};

/** 아이템 슬롯 수 (기획서: 최대 2칸) */
export const ITEM_SLOTS = 2;

export const ITEM_RULES = {
  /** 상자 먹은 뒤 룰렛 시간 */
  rouletteSec: 1.0,
  /** 상자 리스폰 시간 */
  boxRespawnSec: 3.0,
  /** 상자 획득 반경 (m). 폭 14 m 도로에 4개를 놓으면 간격 3.5 m → 어디로 지나가도 하나는 먹도록 넉넉하게 */
  boxPickupRadius: 2.0,
  /** 피격 후 추가 무적 시간 (기획서: 연속 피격 시 1초 무적) */
  invulnAfterHitSec: 1.0,
  /** 울음 상태 최고 속도 배율 */
  crySpeedMult: 0.55,
  /** 울음 상태 조향 흔들림 (rad) */
  cryWobble: 0.35,
  /** 폭탄 투척 속도 (카트 속도 + 이 값) */
  bombThrowSpeed: 22,
  /** 폭탄 수명 (초) */
  bombLifeSec: 2.5,
  /** 폭탄 적중 반경 */
  bombHitRadius: 1.7,
  /** 미끼 적중 반경 */
  lureHitRadius: 1.4,
  /** 미끼 수명 (초) */
  lureLifeSec: 25,
  /** 보호막 터질 때 밀치는 반경·세기 */
  shieldPopRadius: 4.5,
  shieldPopPush: 9,

  /** 이불: 조향 배율·최고 속도 배율, 드리프트 연타 1회당 줄어드는 시간 */
  blanketSteerMult: 0.4,
  blanketSpeedMult: 0.7,
  blanketMashReduce: 0.35,
  /** 이불 투사체: 앞 차를 찾는 거리, 비행 속도, 추적 회전(1/s), 수명 */
  blanketSeekRange: 45,
  blanketSpeed: 34,
  blanketTurn: 5,
  blanketLifeSec: 3.0,
  blanketHitRadius: 2.0,

  /** 꽉 안기: 붙을 수 있는 거리, 피해자 속도 배율, 사용자 부스트 지속 */
  hugRange: 12,
  hugSpeedMult: 0.75,
  hugUserBoostSec: 1.2,
  /** 부딪혀서 떼어내는 충격 (속도 손실 m/s) */
  hugDetachImpact: 4,

  /** 낮잠 구름: 졸음 주기·지속·속도 배율 */
  napPulseEverySec: 1.0,
  napPulseSec: 0.5,
  napSpeedMult: 0.55,

  /** 친구 소환: 부스트 세기(지속은 ITEMS 의 duration), 앞 방해물 제거 거리 */
  friendClearAhead: 14,

  /** 비눗방울 총: 발 수·부채꼴 각도·속도·수명·적중 반경, 맞으면 둥둥(속도·조향 배율, 떠오르는 높이) */
  bubbleCount: 3,
  bubbleSpread: 0.22,
  bubbleSpeed: 26,
  bubbleLifeSec: 2.2,
  bubbleHitRadius: 1.5,
  floatSpeedMult: 0.5,
  floatSteerMult: 0.3,
  floatHeight: 1.4,

  /** 꿀단지: 던지는 속도, 웅덩이 수명·반경, 끈적 상태 속도·그립 배율, 다시 끈적해지기까지 무적 */
  honeyThrowSpeed: 14,
  honeyLifeSec: 12,
  honeyRadius: 2.4,
  stickySpeedMult: 0.55,
  stickyGrip: 0.7,
  stickyReHitSec: 0.5,

  /** 자석: 앞 차를 찾는 거리, 끌려갈 때 속도 배율, 조향 자동 보정 세기 */
  magnetRange: 55,
  magnetSpeedMult: 1.28,
  magnetSteer: 2.2,

  /** 소나기: 앞 차들의 그립·속도 배율 */
  wetGrip: 0.45,
  wetSpeedMult: 0.85,
} as const;

/** 순위 구간: 상위(1~2) / 중위 / 하위(끝 2명) */
export type RankBucket = 'top' | 'mid' | 'bottom';

export function rankBucket(rank: number, total: number): RankBucket {
  if (total <= 2) return rank === 1 ? 'top' : 'bottom';
  if (rank <= 2) return 'top';
  if (rank > total - 2) return 'bottom';
  return 'mid';
}

/** 구간별 확률 (가중치, 합이 1일 필요 없음). 앞 순위는 방어형, 뒤 순위는 역전형 (기획서 §7 "주로 나오는 순위") */
export const ITEM_WEIGHTS: Record<RankBucket, Partial<Record<ItemId, number>>> = {
  top: { 'bubble-shield': 28, 'snack-lure': 26, 'honey-pot': 16, 'cry-bomb': 8, blanket: 5, hug: 6, 'bubble-gun': 6, 'courage-boost': 2, 'nap-cloud': 1, 'friend-call': 2 },
  mid: { 'cry-bomb': 18, 'bubble-gun': 16, blanket: 14, hug: 12, 'honey-pot': 10, 'snack-lure': 8, 'bubble-shield': 8, magnet: 6, 'courage-boost': 5, 'nap-cloud': 2, 'friend-call': 1 },
  bottom: { 'courage-boost': 18, magnet: 16, 'rain-shower': 16, 'nap-cloud': 14, 'friend-call': 12, 'bubble-gun': 8, blanket: 6, 'cry-bomb': 6, hug: 2, 'bubble-shield': 1, 'snack-lure': 1 },
};

/** "좋은 아이템" (누룽 특성이 확률을 올리는 대상) */
export const LUCKY_ITEMS: readonly ItemId[] = ['courage-boost', 'bubble-shield', 'friend-call', 'nap-cloud', 'magnet', 'rain-shower'];

/**
 * 순위·아이템운으로 아이템을 뽑는다.
 * @param luck 능력치 1~5. 3 기준으로 좋은 아이템 가중치를 ±(15%×칸) 조정
 * @param rand 0~1 난수 (테스트·서버 재현용)
 */
export function rollItem(rank: number, total: number, luck: number, rand: () => number): ItemId {
  const weights = ITEM_WEIGHTS[rankBucket(rank, total)];
  const luckMult = 1 + (Math.min(5, Math.max(1, luck)) - 3) * 0.15;
  const entries: Array<[ItemId, number]> = [];
  let sum = 0;
  for (const [id, w] of Object.entries(weights) as Array<[ItemId, number]>) {
    if (!ITEMS[id].implemented || w <= 0) continue;
    const adjusted = LUCKY_ITEMS.includes(id) ? w * luckMult : w;
    entries.push([id, adjusted]);
    sum += adjusted;
  }
  let r = rand() * sum;
  for (const [id, w] of entries) {
    r -= w;
    if (r <= 0) return id;
  }
  return entries[entries.length - 1]![0];
}

/** 용기 부스터 지속시간: 1위 1.0s → 꼴찌 2.5s */
export function courageBoostDuration(rank: number, total: number): number {
  const def = ITEMS['courage-boost'];
  const max = def.durationMax ?? def.duration;
  if (total <= 1) return def.duration;
  const t = Math.min(1, Math.max(0, (rank - 1) / (total - 1)));
  return def.duration + (max - def.duration) * t;
}
