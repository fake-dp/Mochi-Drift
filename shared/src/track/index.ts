import practice from './data/practice.json';
import type { TrackData } from './types';

export * from './types';
export * from './TrackPath';

/** 트랙 레지스트리. 새 트랙은 JSON을 만들고 여기 한 줄 추가하면 된다 */
export const TRACKS: Record<string, TrackData> = {
  practice: practice as TrackData,
};

export function getTrack(id: string): TrackData {
  const t = TRACKS[id];
  if (!t) throw new Error(`알 수 없는 트랙: ${id}`);
  return t;
}
