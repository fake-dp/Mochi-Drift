import { RACE_RULES } from '../data/race';
import type { TrackPath } from '../track/TrackPath';

/**
 * 체크포인트 순서 통과로 랩을 판정한다 (기획서 §5.3).
 * - 체크포인트 k 는 출발선으로부터 k·L/n 지점의 게이트. 0번이 출발/결승선.
 * - 다음에 통과해야 할 체크포인트만 인정하므로 역주행·지름길로는 랩이 오르지 않는다.
 * - 순위 계산에 필요한 (랩, 통과한 체크포인트 수, 다음 체크포인트까지 거리)를 제공한다.
 */
export interface LapEvent {
  type: 'checkpoint' | 'lap' | 'finish';
  checkpoint: number;
  /** 랩 완료 시 그 랩의 시간 */
  lapTime?: number;
}

export class LapTracker {
  /** 진행 중인 랩 (1부터). 완주하면 totalLaps 로 고정 */
  lap = 1;
  /** 다음에 통과해야 할 체크포인트 */
  nextCheckpoint = 1;
  /** 이번 랩에서 통과한 체크포인트 수 */
  checkpointsPassed = 0;
  /** 마지막으로 통과한 체크포인트 (복귀 지점) */
  lastCheckpoint = 0;
  readonly lapTimes: number[] = [];
  finished = false;
  finishTime = -1;
  /** 역주행 누적 시간 */
  wrongWayTime = 0;

  private prevProgress: number | null = null;
  private lapStartTime = 0;
  readonly checkpointDists: number[];

  constructor(
    private readonly path: TrackPath,
    readonly checkpointCount: number,
    readonly totalLaps: number,
  ) {
    if (checkpointCount < 2) throw new Error('체크포인트는 2개 이상이어야 합니다.');
    this.checkpointDists = Array.from({ length: checkpointCount }, (_, k) => (k * path.totalLength) / checkpointCount);
  }

  /** 레이스 시작(GO) 시각으로 타이머를 맞춘다 */
  start(raceTime: number): void {
    this.lapStartTime = raceTime;
    this.prevProgress = null;
  }

  /** 리스폰 등 순간이동 후 호출 — 다음 스텝의 진행도 점프를 통과로 치지 않는다 */
  resetProgress(): void {
    this.prevProgress = null;
  }

  /** 다음 체크포인트까지 거리 (m) */
  distToNext(progress: number): number {
    const d = this.checkpointDists[this.nextCheckpoint] ?? 0;
    return this.path.wrapDist(d - progress);
  }

  /** 체크포인트 k 의 트랙 거리 */
  checkpointDist(k: number): number {
    return this.checkpointDists[((k % this.checkpointCount) + this.checkpointCount) % this.checkpointCount] ?? 0;
  }

  /** 현재 랩 경과 시간 */
  currentLapTime(raceTime: number): number {
    return this.finished ? 0 : raceTime - this.lapStartTime;
  }

  get bestLap(): number | null {
    return this.lapTimes.length ? Math.min(...this.lapTimes) : null;
  }

  /**
   * 매 스텝 호출. 통과 이벤트가 있으면 돌려준다 (최대 1개).
   * @param progress 중심선 기준 진행 거리
   * @param lateral 중심선 기준 좌우 거리
   * @param halfWidth 도로 반폭
   * @param raceTime GO 이후 경과 시간
   */
  update(progress: number, lateral: number, halfWidth: number, raceTime: number, dt: number): LapEvent | null {
    if (this.finished) return null;
    const prev = this.prevProgress;
    this.prevProgress = progress;
    if (prev === null) return null;

    const L = this.path.totalLength;
    let delta = progress - prev;
    if (delta > L / 2) delta -= L;
    if (delta < -L / 2) delta += L;

    // 역주행 누적
    if (delta < -0.05) this.wrongWayTime += dt;
    else if (delta > 0.05) this.wrongWayTime = 0;

    if (delta <= 0 || delta > RACE_RULES.checkpointMaxStep) return null;
    if (Math.abs(lateral) > halfWidth * RACE_RULES.checkpointLateralTolerance) return null;

    const target = this.checkpointDists[this.nextCheckpoint] ?? 0;
    // prev → progress 구간(앞으로 delta 만큼)에 target 이 들어있는가
    const ahead = this.path.wrapDist(target - prev);
    if (ahead > delta) return null;

    const cp = this.nextCheckpoint;
    this.lastCheckpoint = cp;
    this.nextCheckpoint = (cp + 1) % this.checkpointCount;
    this.checkpointsPassed += 1;

    if (cp === 0) {
      // 결승선 통과 = 랩 완료
      const lapTime = raceTime - this.lapStartTime;
      this.lapTimes.push(lapTime);
      this.lapStartTime = raceTime;
      this.checkpointsPassed = 0;
      if (this.lap >= this.totalLaps) {
        this.finished = true;
        this.finishTime = raceTime;
        return { type: 'finish', checkpoint: cp, lapTime };
      }
      this.lap += 1;
      return { type: 'lap', checkpoint: cp, lapTime };
    }
    return { type: 'checkpoint', checkpoint: cp };
  }

  get wrongWay(): boolean {
    return this.wrongWayTime >= RACE_RULES.wrongWayWarnSec;
  }
}
