import { describe, expect, it } from 'vitest';
import { KART_TUNING } from '../data/kart';
import { RACE_RULES } from '../data/race';
import { TrackPath } from '../track/TrackPath';
import { getTrack } from '../track';
import { Countdown } from './Countdown';
import { LapTracker } from './LapTracker';
import { computeRanking, rankOf, type RankEntry } from './ranking';

const path = TrackPath.fromData(getTrack('practice'), 1);
const L = path.totalLength;
const HALF = 7;

/** progress 를 from → to 로 step 씩 전진시키며 이벤트를 모은다 */
function drive(t: LapTracker, from: number, to: number, time: { v: number }, step = 3, lateral = 0) {
  const events = [];
  let p = from;
  while (p < to) {
    p = Math.min(to, p + step);
    time.v += 0.05;
    const ev = t.update(path.wrapDist(p), lateral, HALF, time.v, 0.05);
    if (ev) events.push(ev);
  }
  return events;
}

describe('LapTracker', () => {
  it('체크포인트를 순서대로 지나 3랩을 완주한다', () => {
    const t = new LapTracker(path, 10, 3);
    const time = { v: 0 };
    t.start(0);
    t.update(path.wrapDist(-6), 0, HALF, 0, 0.05); // 그리드에서 시작 (출발선 뒤)
    const all = [];
    for (let lap = 0; lap < 3; lap++) all.push(...drive(t, -6 + lap * L, -6 + (lap + 1) * L, time));
    all.push(...drive(t, -6 + 3 * L, 3 * L + 12, time)); // 결승선 통과
    const laps = all.filter((e) => e.type === 'lap');
    const finish = all.filter((e) => e.type === 'finish');
    expect(all.filter((e) => e.type === 'checkpoint')).toHaveLength(27); // 9개 × 3랩
    expect(laps).toHaveLength(2);
    expect(finish).toHaveLength(1);
    expect(t.finished).toBe(true);
    expect(t.lap).toBe(3);
    expect(t.lapTimes).toHaveLength(3);
    expect(t.finishTime).toBeGreaterThan(0);
    expect(t.finishTime).toBeLessThanOrEqual(time.v);
    expect(t.lapTimes.reduce((a, b) => a + b, 0)).toBeCloseTo(t.finishTime, 5);
    // 완주 후에는 더 이상 이벤트 없음
    expect(drive(t, 3 * L + 12, 3 * L + 100, time)).toHaveLength(0);
  });

  it('역주행으로는 체크포인트가 오르지 않고 경고가 뜬다', () => {
    const t = new LapTracker(path, 10, 3);
    t.start(0);
    let time = 0;
    t.update(path.wrapDist(5), 0, HALF, time, 0.05);
    // 뒤로 150m
    for (let p = 5; p > -150; p -= 3) {
      time += 0.05;
      expect(t.update(path.wrapDist(p), 0, HALF, time, 0.05)).toBeNull();
    }
    expect(t.wrongWay).toBe(true);
    expect(t.checkpointsPassed).toBe(0);
    expect(t.nextCheckpoint).toBe(1);
    // 다시 앞으로 가면 경고가 풀린다
    time += 0.05;
    t.update(path.wrapDist(-147), 0, HALF, time, 0.05);
    expect(t.wrongWay).toBe(false);
  });

  it('도로 밖(지름길)으로 지나가면 통과로 치지 않는다', () => {
    const t = new LapTracker(path, 10, 3);
    t.start(0);
    const time = { v: 0 };
    t.update(0, 0, HALF, 0, 0.05);
    const far = HALF * RACE_RULES.checkpointLateralTolerance + 1;
    expect(drive(t, 0, L / 10 + 5, time, 3, far)).toHaveLength(0);
    expect(t.nextCheckpoint).toBe(1);
    // 도로 안으로 돌아와 다음 체크포인트는 통과
    expect(drive(t, L / 10 + 5, (2 * L) / 10 + 5, time, 3, 0)).toHaveLength(0); // 1번을 지나쳤으므로 2번은 인정 안 됨
    expect(t.nextCheckpoint).toBe(1);
  });

  it('순간이동(리스폰) 직후 큰 점프는 통과로 치지 않는다', () => {
    const t = new LapTracker(path, 10, 3);
    t.start(0);
    t.update(0, 0, HALF, 0, 0.05);
    expect(t.update(L / 10 + 40, 0, HALF, 1, 0.05)).toBeNull(); // 한 번에 100m 이상 점프
    expect(t.nextCheckpoint).toBe(1);
    t.resetProgress();
    expect(t.update(L / 10 + 41, 0, HALF, 1.05, 0.05)).toBeNull();
  });

  it('distToNext 는 다음 체크포인트까지의 거리', () => {
    const t = new LapTracker(path, 10, 3);
    expect(t.distToNext(0)).toBeCloseTo(L / 10, 5);
    expect(t.distToNext(L - 6)).toBeCloseTo(L / 10 + 6, 5);
  });
});

describe('computeRanking', () => {
  const e = (id: string, p: Partial<RankEntry>): RankEntry => ({ id, finished: false, finishTime: 0, lap: 1, checkpointsPassed: 0, distToNext: 50, ...p });

  it('완주 > 랩 > 체크포인트 > 거리 순으로 정렬한다', () => {
    const entries = [
      e('a', { lap: 2, checkpointsPassed: 3, distToNext: 10 }),
      e('b', { lap: 3, checkpointsPassed: 0, distToNext: 60 }),
      e('c', { lap: 2, checkpointsPassed: 3, distToNext: 5 }),
      e('d', { lap: 2, checkpointsPassed: 5, distToNext: 70 }),
      e('f1', { finished: true, finishTime: 120 }),
      e('f2', { finished: true, finishTime: 110 }),
    ];
    expect(computeRanking(entries)).toEqual(['f2', 'f1', 'b', 'd', 'c', 'a']);
    expect(rankOf(entries, 'c')).toBe(5);
  });

  it('동률이면 입력 순서를 유지한다', () => {
    expect(computeRanking([e('x', {}), e('y', {})])).toEqual(['x', 'y']);
  });
});

describe('Countdown', () => {
  it('3·2·1·GO 순서로 진행되고 GO 는 한 번만 울린다', () => {
    const c = new Countdown();
    const dt = 1 / 60;
    const seen: number[] = [];
    let goCount = 0;
    for (let t = 0; t < 6; t += dt) {
      if (c.update(dt, false)) goCount++;
      const n = c.number;
      if (n !== null && seen[seen.length - 1] !== n) seen.push(n);
    }
    expect(seen).toEqual([3, 2, 1]);
    expect(goCount).toBe(1);
    expect(c.phase).toBe('done');
    expect(c.raceTime).toBeGreaterThan(0);
  });

  it('GO 직전 창 안에서 가속을 누르기 시작하면 출발 부스터', () => {
    const c = new Countdown();
    const dt = 1 / 60;
    const pressAt = c.goTime - KART_TUNING.startBoostWindow * 0.5;
    let t = 0;
    while (!c.started) {
      c.update(dt, t >= pressAt);
      t += dt;
    }
    expect(c.startBoost).toBe(true);
  });

  it('너무 일찍부터 누르고 있으면 출발 부스터가 없다', () => {
    const c = new Countdown();
    const dt = 1 / 60;
    while (!c.started) c.update(dt, true);
    expect(c.startBoost).toBe(false);
  });

  it('누르지 않으면 출발 부스터가 없다', () => {
    const c = new Countdown();
    while (!c.started) c.update(1 / 60, false);
    expect(c.startBoost).toBe(false);
  });
});
