import { describe, expect, it } from 'vitest';
import { SaveData } from './SaveData';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
}

class BrokenStorage extends MemoryStorage {
  override setItem(): void {
    throw new Error('quota');
  }
  override getItem(): string | null {
    throw new Error('blocked');
  }
}

describe('SaveData', () => {
  it('기본 상태: 튜토리얼 미완, 콩이·보리·몽실 해금', () => {
    const s = new SaveData(new MemoryStorage());
    expect(s.state.tutorialDone).toBe(false);
    expect(s.state.unlockedCharacters).toEqual(['kong', 'bori', 'mongsil']);
    expect(s.isUnlocked('todo')).toBe(false);
  });

  it('저장·복원이 되고 최고 기록만 남는다', () => {
    const storage = new MemoryStorage();
    const a = new SaveData(storage);
    a.recordStage(1, { stars: 2, rank: 3, time: 100, bestLap: 40 });
    a.recordStage(1, { stars: 1, rank: 5, time: 90, bestLap: 45 });
    a.unlockCharacter('bangul');
    a.setTutorialDone();
    const b = new SaveData(storage);
    expect(b.state.stages[1]).toEqual({ stars: 2, bestRank: 3, bestTime: 90, bestLap: 40, plays: 2 });
    expect(b.isUnlocked('bangul')).toBe(true);
    expect(b.state.tutorialDone).toBe(true);
    expect(b.totalStars()).toBe(2);
    expect(b.starsByStage()).toEqual({ 1: 2 });
  });

  it('깨진 데이터·저장 불가 환경에서도 예외 없이 동작한다', () => {
    const storage = new MemoryStorage();
    storage.setItem('mochi-drift.save', '{not json');
    const s = new SaveData(storage);
    expect(s.state.tutorialDone).toBe(false);
    const broken = new SaveData(new BrokenStorage());
    expect(() => broken.recordStage(1, { stars: 1, rank: 1, time: 1, bestLap: null })).not.toThrow();
    const none = new SaveData(null);
    expect(none.unavailable).toBe(true);
    expect(none.unlockCharacter('todo')).toBe(true);
    expect(none.isUnlocked('todo')).toBe(true);
  });

  it('unlockCharacter 는 이미 해금이면 false', () => {
    const s = new SaveData(new MemoryStorage());
    expect(s.unlockCharacter('kong')).toBe(false);
    expect(s.unlockCharacter('todo')).toBe(true);
    expect(s.unlockCharacter('todo')).toBe(false);
  });
});
