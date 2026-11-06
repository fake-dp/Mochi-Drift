import { describe, expect, it } from 'vitest';
import { ITEMS, ITEM_WEIGHTS, courageBoostDuration, rankBucket, rollItem } from './items';
import { BOT_PARAMS, rubberBandMult } from './bots';

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('items', () => {
  it('아이템 12종 전부 구현', () => {
    expect(Object.values(ITEMS).filter((i) => i.implemented)).toHaveLength(12);
  });

  it('순위 구간: 1~2위 top, 끝 2명 bottom, 나머지 mid', () => {
    expect(rankBucket(1, 8)).toBe('top');
    expect(rankBucket(2, 8)).toBe('top');
    expect(rankBucket(3, 8)).toBe('mid');
    expect(rankBucket(6, 8)).toBe('mid');
    expect(rankBucket(7, 8)).toBe('bottom');
    expect(rankBucket(8, 8)).toBe('bottom');
    expect(rankBucket(1, 1)).toBe('top');
  });

  it('확률표는 구현된 아이템만 참조한다', () => {
    for (const table of Object.values(ITEM_WEIGHTS)) {
      for (const id of Object.keys(table)) expect(ITEMS[id as keyof typeof ITEMS].implemented).toBe(true);
    }
  });

  it('하위권은 용기 부스터, 상위권은 보호막·미끼가 잘 나온다', () => {
    const rand = seeded(7);
    const count = (rank: number, luck = 3) => {
      const c: Record<string, number> = {};
      for (let i = 0; i < 4000; i++) {
        const id = rollItem(rank, 8, luck, rand);
        c[id] = (c[id] ?? 0) + 1;
      }
      return c;
    };
    const bottom = count(8);
    const top = count(1);
    expect(bottom['courage-boost']!).toBeGreaterThan(bottom['snack-lure']! * 3);
    expect(bottom['nap-cloud']! + bottom['friend-call']!).toBeGreaterThan(bottom['hug']! * 3);
    expect(top['bubble-shield']! + top['snack-lure']!).toBeGreaterThan(top['cry-bomb']! * 3);
    // 누룽(아이템운 5)은 좋은 아이템이 더 자주
    const lucky = count(4, 5);
    const normal = count(4, 3);
    expect(lucky['courage-boost']! + lucky['bubble-shield']!).toBeGreaterThan(normal['courage-boost']! + normal['bubble-shield']!);
  });

  it('용기 부스터는 순위가 낮을수록 길다 (1.0~2.5s)', () => {
    expect(courageBoostDuration(1, 8)).toBeCloseTo(1.0);
    expect(courageBoostDuration(8, 8)).toBeCloseTo(2.5);
    expect(courageBoostDuration(4, 8)).toBeGreaterThan(1.0);
    expect(courageBoostDuration(1, 1)).toBeCloseTo(1.0);
  });
});

describe('bots', () => {
  it('난이도가 오를수록 라인이 정확하고 빠르다', () => {
    for (let d = 1; d < 5; d++) {
      const a = BOT_PARAMS[d as 1 | 2 | 3 | 4];
      const b = BOT_PARAMS[(d + 1) as 2 | 3 | 4 | 5];
      expect(b.lineNoise).toBeLessThan(a.lineNoise);
      expect(b.topSpeedMult).toBeGreaterThanOrEqual(a.topSpeedMult);
      expect(b.driftUse).toBeGreaterThanOrEqual(a.driftUse);
    }
    expect(BOT_PARAMS[5].topSpeedMult).toBe(1);
  });

  it('러버밴딩은 +5% / −3% 안에서만', () => {
    expect(rubberBandMult(0)).toBeCloseTo(1);
    expect(rubberBandMult(1000)).toBeCloseTo(1.05);
    expect(rubberBandMult(-1000)).toBeCloseTo(0.97);
    expect(rubberBandMult(45)).toBeGreaterThan(1);
    expect(rubberBandMult(45)).toBeLessThan(1.05);
  });
});
