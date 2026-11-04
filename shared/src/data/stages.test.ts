import { describe, expect, it } from 'vitest';
import { STAGES, computeStars, getStage, isStageUnlocked, type RaceSummary } from './stages';
import { TUTORIAL_STEPS } from './tutorial';
import { TRACKS } from '../track';

const base: RaceSummary = { rank: 1, totalTime: 100, wallHits: 0, driftBoosts: 0, instantBoosts: 0, hitsTaken: 0, falls: 0, ledLastLap: false, pressHits: 0, shortcutTaken: false, gaugeBoosts: 0, boostPads: 0, bumperHits: 0, jumps: 0, cannons: 0 };

describe('stages', () => {
  it('22개(기본 10 + 보너스 2 + 월드 2 10개) 전부 플레이 가능하고 트랙이 등록되어 있다', () => {
    expect(STAGES.map((s) => s.id)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
    expect(STAGES.every((s) => s.available)).toBe(true);
    for (const s of STAGES) expect(TRACKS[s.trackId], s.trackId).toBeDefined();
  });

  it('스테이지 4·5·7·8·10 별3 조건', () => {
    expect(computeStars(getStage(4), { ...base, shortcutTaken: true })).toBe(3);
    expect(computeStars(getStage(4), { ...base })).toBe(2);
    expect(computeStars(getStage(5), { ...base, pressHits: 1 })).toBe(2);
    expect(computeStars(getStage(7), { ...base, falls: 0 })).toBe(3);
    expect(computeStars(getStage(8), { ...base, ledLastLap: true })).toBe(3);
    expect(computeStars(getStage(10), { ...base, totalTime: 171 })).toBe(2);
    expect(getStage(9).rules).toBe('speed');
    expect(computeStars(getStage(9), { ...base, gaugeBoosts: 2 })).toBe(3);
    expect(computeStars(getStage(9), { ...base, gaugeBoosts: 1 })).toBe(2);
  });

  it('별: 완주 1 / 3위 이내 2 / 1위+조건 3', () => {
    const s1 = getStage(1); // 벽 충돌 3회 이하
    expect(computeStars(s1, { ...base, rank: 5 })).toBe(1);
    expect(computeStars(s1, { ...base, rank: 3 })).toBe(2);
    expect(computeStars(s1, { ...base, rank: 1, wallHits: 4 })).toBe(2);
    expect(computeStars(s1, { ...base, rank: 1, wallHits: 3 })).toBe(3);
    expect(computeStars(s1, { ...base, rank: 0 })).toBe(0);
    const s2 = getStage(2); // 드리프트 부스트 10회
    expect(computeStars(s2, { ...base, driftBoosts: 9 })).toBe(2);
    expect(computeStars(s2, { ...base, driftBoosts: 10 })).toBe(3);
    const s3 = getStage(3); // 피격 0회
    expect(computeStars(s3, { ...base, hitsTaken: 1 })).toBe(2);
    expect(computeStars(s3, { ...base, hitsTaken: 0 })).toBe(3);
  });

  it('스테이지 해금은 이전 스테이지 클리어', () => {
    expect(isStageUnlocked(1, {})).toBe(true);
    expect(isStageUnlocked(2, {})).toBe(false);
    expect(isStageUnlocked(2, { 1: 1 })).toBe(true);
    expect(isStageUnlocked(3, { 1: 3 })).toBe(false);
    expect(isStageUnlocked(3, { 1: 3, 2: 2 })).toBe(true);
  });

  it('튜토리얼은 T1~T6', () => {
    expect(TUTORIAL_STEPS.map((t) => t.id)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6']);
  });
});
