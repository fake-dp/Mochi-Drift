/**
 * 실시간 순위 계산 — 기획서 §5.3.
 * 순위 = (완주 여부·완주 시각) → (랩) → (통과한 체크포인트 수) → (다음 체크포인트까지 거리)
 */
export interface RankEntry {
  id: string;
  finished: boolean;
  /** 완주했을 때 레이스 시간 */
  finishTime: number;
  lap: number;
  checkpointsPassed: number;
  distToNext: number;
}

export function compareRank(a: RankEntry, b: RankEntry): number {
  if (a.finished !== b.finished) return a.finished ? -1 : 1;
  if (a.finished && b.finished) return a.finishTime - b.finishTime;
  if (a.lap !== b.lap) return b.lap - a.lap;
  if (a.checkpointsPassed !== b.checkpointsPassed) return b.checkpointsPassed - a.checkpointsPassed;
  return a.distToNext - b.distToNext;
}

/** 순위 순서대로 id 배열을 돌려준다 (안정 정렬: 동률이면 입력 순서) */
export function computeRanking(entries: readonly RankEntry[]): string[] {
  return entries
    .map((e, i) => ({ e, i }))
    .sort((x, y) => compareRank(x.e, y.e) || x.i - y.i)
    .map((x) => x.e.id);
}

/** id → 1부터 시작하는 순위 */
export function rankOf(entries: readonly RankEntry[], id: string): number {
  return computeRanking(entries).indexOf(id) + 1;
}
