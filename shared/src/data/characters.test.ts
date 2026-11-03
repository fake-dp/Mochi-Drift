import { describe, expect, it } from 'vitest';
import { CHARACTERS, CHARACTER_STAT_TOTAL, getCharacter, statToMultiplier } from './characters';

describe('characters', () => {
  it('8명이고 id가 중복되지 않는다', () => {
    expect(CHARACTERS).toHaveLength(8);
    expect(new Set(CHARACTERS.map((c) => c.id)).size).toBe(8);
  });

  it('능력치 합계가 전원 동일하다 (밸런스)', () => {
    for (const c of CHARACTERS) {
      const sum = c.stats.speed + c.stats.accel + c.stats.handling + c.stats.weight + c.stats.luck;
      expect(sum, c.id).toBe(CHARACTER_STAT_TOTAL);
    }
  });

  it('처음엔 콩이·보리·몽실만 해금', () => {
    const unlocked = CHARACTERS.filter((c) => c.unlockedByDefault).map((c) => c.id);
    expect(unlocked).toEqual(['kong', 'bori', 'mongsil']);
  });

  it('능력치 배율은 ±8% 안에 있다', () => {
    expect(statToMultiplier(3)).toBeCloseTo(1);
    expect(statToMultiplier(1)).toBeCloseTo(0.92);
    expect(statToMultiplier(5)).toBeCloseTo(1.08);
    expect(statToMultiplier(99)).toBeCloseTo(1.08);
  });

  it('getCharacter는 모르는 id에 예외를 던진다', () => {
    expect(getCharacter('kong').name).toBe('콩이');
    expect(() => getCharacter('nope' as never)).toThrow();
  });
});
