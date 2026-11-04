/**
 * 카트 스킨 — 캐릭터와 별개로 고른다. 별 누적으로 해금, 별빛은 스테이지 10 보상.
 * 'classic' 은 캐릭터 고유 색을 쓴다.
 */
export type SkinId = 'classic' | 'strawberry' | 'mint' | 'lemon' | 'blueberry' | 'sakura' | 'checker' | 'starlight';

export interface KartSkin {
  id: SkinId;
  name: string;
  /** 차체 색. null 이면 캐릭터 색 기반 */
  body: string | null;
  /** 좌석·줄무늬 색 */
  accent: string;
  /** 차체 가운데 줄무늬 */
  stripe: boolean;
  /** 해금 조건 */
  unlock: { stars: number } | { special: true };
  description: string;
}

export const KART_SKINS: readonly KartSkin[] = [
  { id: 'classic', name: '기본', body: null, accent: '#6b4e7a', stripe: false, unlock: { stars: 0 }, description: '캐릭터 색 카트' },
  { id: 'strawberry', name: '딸기 우유', body: '#ff8aa6', accent: '#fff6ea', stripe: true, unlock: { stars: 0 }, description: '분홍 바탕에 크림 줄' },
  { id: 'mint', name: '말차', body: '#9fd39a', accent: '#fff6ea', stripe: true, unlock: { stars: 3 }, description: '별 3개' },
  { id: 'lemon', name: '레몬', body: '#ffd166', accent: '#6b4e7a', stripe: false, unlock: { stars: 6 }, description: '별 6개' },
  { id: 'blueberry', name: '블루베리', body: '#6f8fb3', accent: '#fff6ea', stripe: true, unlock: { stars: 10 }, description: '별 10개' },
  { id: 'sakura', name: '벚꽃', body: '#ffd6e3', accent: '#ff6f91', stripe: true, unlock: { stars: 15 }, description: '별 15개' },
  { id: 'checker', name: '체커', body: '#3b2f3f', accent: '#fff6ea', stripe: true, unlock: { stars: 20 }, description: '별 20개' },
  { id: 'starlight', name: '별빛', body: '#ffd166', accent: '#c084fc', stripe: true, unlock: { special: true }, description: '스테이지 10 클리어 보상' },
];

export function getSkin(id: string | undefined | null): KartSkin {
  return KART_SKINS.find((s) => s.id === id) ?? KART_SKINS[0]!;
}

export function isSkinUnlocked(skin: KartSkin, totalStars: number, special: boolean): boolean {
  return 'special' in skin.unlock ? special : totalStars >= skin.unlock.stars;
}
