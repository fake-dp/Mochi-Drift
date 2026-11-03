/**
 * 품질 단계(저/중/고) 자동 선택.
 * `?quality=low|mid|high` 쿼리로 강제할 수 있다.
 */
export type QualityLevel = 'low' | 'mid' | 'high';

export interface QualitySettings {
  level: QualityLevel;
  /** renderer.setPixelRatio 상한 */
  maxPixelRatio: number;
  shadows: boolean;
  shadowMapSize: number;
  /** 파티클 상한 (드리프트 불꽃 등) */
  maxParticles: number;
  /** 카메라 far */
  viewDistance: number;
  antialias: boolean;
}

const PRESETS: Record<QualityLevel, Omit<QualitySettings, 'level'>> = {
  low: { maxPixelRatio: 1, shadows: false, shadowMapSize: 512, maxParticles: 60, viewDistance: 260, antialias: false },
  mid: { maxPixelRatio: 1.5, shadows: true, shadowMapSize: 1024, maxParticles: 160, viewDistance: 400, antialias: true },
  high: { maxPixelRatio: 2, shadows: true, shadowMapSize: 2048, maxParticles: 320, viewDistance: 600, antialias: true },
};

function isMobileLike(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || coarse === true;
}

export function detectQualityLevel(search: string = typeof location !== 'undefined' ? location.search : ''): QualityLevel {
  const forced = new URLSearchParams(search).get('quality');
  if (forced === 'low' || forced === 'mid' || forced === 'high') return forced;

  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 4 : 4;
  const memory = (typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }).deviceMemory : undefined) ?? 4;
  const mobile = isMobileLike();

  if (mobile) {
    return cores >= 8 && memory >= 6 ? 'mid' : 'low';
  }
  if (cores >= 8 && memory >= 8) return 'high';
  if (cores >= 4) return 'mid';
  return 'low';
}

export function getQualitySettings(level: QualityLevel = detectQualityLevel()): QualitySettings {
  return { level, ...PRESETS[level] };
}
