import { CHARACTERS, type CharacterId } from '@shared/data/characters';

/**
 * 1인 모드 진행도 저장 (localStorage, 항상 try/catch) — 기획서 §10.1.
 */
export interface StageRecord {
  stars: number;
  bestRank: number;
  bestTime: number | null;
  bestLap: number | null;
  plays: number;
}

export interface SaveState {
  version: number;
  tutorialDone: boolean;
  unlockedCharacters: CharacterId[];
  stages: Record<number, StageRecord>;
  lastCharacter: CharacterId;
  /** 터치 기기 기본값(자동 가속)을 한 번 적용했는지 */
  touchInit?: boolean;
  /** 멀티플레이 닉네임 */
  nickname?: string;
  /** 스테이지 10 클리어 보상: 별빛 스킨 해금 */
  specialSkin?: boolean;
  /** 선택한 카트 스킨 */
  selectedSkin?: string;
  settings: {
    autoAccelerate: boolean;
    screenShake: boolean;
    steerAssist: boolean;
    mirrorTouch: boolean;
    sound: boolean;
    music: boolean;
  };
  /** 타임어택 기록 (스테이지별 베스트 + 고스트) */
  timeAttack?: Record<number, { bestTime: number; ghost: { characterId: string; skinId: string; interval: number; samples: number[]; time: number } }>;
}

const KEY = 'mochi-drift.save';
const VERSION = 1;

function defaultState(): SaveState {
  return {
    version: VERSION,
    tutorialDone: false,
    unlockedCharacters: CHARACTERS.filter((c) => c.unlockedByDefault).map((c) => c.id),
    stages: {},
    lastCharacter: 'kong',
    settings: { autoAccelerate: false, screenShake: true, steerAssist: false, mirrorTouch: false, sound: true, music: true },
  };
}

export class SaveData {
  state: SaveState;
  /** 저장소를 쓸 수 없으면 true (세션 동안 메모리에만 유지) */
  readonly unavailable: boolean;

  constructor(storage: Storage | null = safeStorage()) {
    this.storage = storage;
    this.unavailable = storage === null;
    this.state = this.load();
  }

  private readonly storage: Storage | null;

  private load(): SaveState {
    const def = defaultState();
    if (!this.storage) return def;
    try {
      const raw = this.storage.getItem(KEY);
      if (!raw) return def;
      const parsed = JSON.parse(raw) as Partial<SaveState>;
      if (typeof parsed !== 'object' || parsed === null) return def;
      return {
        ...def,
        ...parsed,
        unlockedCharacters: Array.from(new Set([...def.unlockedCharacters, ...(parsed.unlockedCharacters ?? [])])),
        stages: parsed.stages ?? {},
        settings: { ...def.settings, ...(parsed.settings ?? {}) },
        version: VERSION,
      };
    } catch {
      return def;
    }
  }

  save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      /* 용량 초과·프라이빗 모드 등: 조용히 무시 */
    }
  }

  reset(): void {
    this.state = defaultState();
    if (!this.storage) return;
    try {
      this.storage.removeItem(KEY);
    } catch {
      /* 무시 */
    }
  }

  isUnlocked(id: CharacterId): boolean {
    return this.state.unlockedCharacters.includes(id);
  }

  /** @returns 새로 해금됐으면 true */
  unlockCharacter(id: CharacterId): boolean {
    if (this.isUnlocked(id)) return false;
    this.state.unlockedCharacters.push(id);
    this.save();
    return true;
  }

  starsByStage(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(this.state.stages)) out[Number(k)] = v.stars;
    return out;
  }

  totalStars(): number {
    return Object.values(this.state.stages).reduce((a, s) => a + s.stars, 0);
  }

  /** 스테이지 기록 갱신 (최고 기록만 남긴다). @returns 갱신된 기록 */
  recordStage(stageId: number, result: { stars: number; rank: number; time: number; bestLap: number | null }): StageRecord {
    const prev = this.state.stages[stageId] ?? { stars: 0, bestRank: 99, bestTime: null, bestLap: null, plays: 0 };
    const rec: StageRecord = {
      stars: Math.max(prev.stars, result.stars),
      bestRank: Math.min(prev.bestRank, result.rank),
      bestTime: prev.bestTime === null ? result.time : Math.min(prev.bestTime, result.time),
      bestLap: result.bestLap === null ? prev.bestLap : prev.bestLap === null ? result.bestLap : Math.min(prev.bestLap, result.bestLap),
      plays: prev.plays + 1,
    };
    this.state.stages[stageId] = rec;
    this.save();
    return rec;
  }

  /** 타임어택 기록 갱신. @returns 신기록이면 true */
  recordTimeAttack(stageId: number, time: number, ghost: { characterId: string; skinId: string; interval: number; samples: number[]; time: number }): boolean {
    const prev = this.state.timeAttack?.[stageId];
    if (prev && prev.bestTime <= time) return false;
    this.state.timeAttack = { ...(this.state.timeAttack ?? {}), [stageId]: { bestTime: time, ghost } };
    this.save();
    return true;
  }

  setTutorialDone(): void {
    this.state.tutorialDone = true;
    this.save();
  }

  setSettings(settings: SaveState['settings']): void {
    this.state.settings = { ...settings };
    this.save();
  }

  setLastCharacter(id: CharacterId): void {
    this.state.lastCharacter = id;
    this.save();
  }
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__mochi_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}
