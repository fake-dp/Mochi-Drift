import { describe, expect, it } from 'vitest';
import { makeRoomCode, normalizeRoomCode, slotsFromString, slotsToString } from './messages';
import { isFiniteState, isPlausibleMove, maxTravel } from './validate';

describe('방 코드', () => {
  it('4글자, 혼동 글자 없음', () => {
    for (let i = 0; i < 200; i++) {
      const c = makeRoomCode();
      expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    }
    expect(makeRoomCode(() => 0)).toBe('AAAA');
  });
  it('입력 정규화: 소문자·공백·O/I 치환', () => {
    expect(normalizeRoomCode(' ab-cd ')).toBe('ABCD');
    expect(normalizeRoomCode('o1oi')).toBe('0101');
    expect(normalizeRoomCode('ABCDEFG')).toBe('ABCD');
  });
});

describe('슬롯 직렬화', () => {
  it('왕복', () => {
    expect(slotsFromString(slotsToString(['cry-bomb', null]))).toEqual(['cry-bomb', null]);
    expect(slotsFromString('')).toEqual([null, null]);
  });
});

describe('위치 검증', () => {
  const base = { x: 0, y: 0, z: 0, heading: 0, speed: 20, slip: 0, drifting: false, driftLevel: 0, boosting: false };
  it('정상 속도 이동은 허용, 순간이동은 거부, teleport 플래그면 허용', () => {
    expect(isPlausibleMove({ x: 0, z: 0 }, { ...base, x: 1.5, z: 0 }, 0.05)).toBe(true);
    expect(isPlausibleMove({ x: 0, z: 0 }, { ...base, x: 40, z: 0 }, 0.05)).toBe(false);
    expect(isPlausibleMove({ x: 0, z: 0 }, { ...base, x: 40, z: 0, teleport: true }, 0.05)).toBe(true);
    expect(maxTravel(0.05)).toBeGreaterThan(2);
    expect(maxTravel(0.05)).toBeLessThan(12);
  });
  it('NaN·터무니없는 값은 거부', () => {
    expect(isFiniteState({ ...base, x: NaN })).toBe(false);
    expect(isFiniteState({ ...base, speed: 999 })).toBe(false);
    expect(isFiniteState(base)).toBe(true);
  });
});
