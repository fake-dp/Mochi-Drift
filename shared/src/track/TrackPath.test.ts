import { describe, expect, it } from 'vitest';
import { TRACKS, getTrack } from './index';
import { TrackPath, sampleCatmullRomClosed } from './TrackPath';

const circle = (r: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({ x: Math.cos((i / n) * Math.PI * 2) * r, y: 0, z: Math.sin((i / n) * Math.PI * 2) * r }));

describe('sampleCatmullRomClosed', () => {
  it('제어점을 지나며 닫힌 곡선을 만든다', () => {
    const pts = circle(50, 8);
    const dense = sampleCatmullRomClosed(pts, 10);
    expect(dense).toHaveLength(80);
    expect(dense[0]).toEqual(pts[0]);
    expect(dense[10]!.x).toBeCloseTo(pts[1]!.x);
  });
  it('제어점이 3개 미만이면 예외', () => {
    expect(() => sampleCatmullRomClosed([{ x: 0, y: 0, z: 0 }], 4)).toThrow();
  });
});

describe('TrackPath', () => {
  const path = TrackPath.fromData({ ...getTrack('practice'), points: circle(50, 12) }, 1);

  it('원형 트랙 길이는 2πr 에 가깝다', () => {
    expect(path.totalLength).toBeGreaterThan(2 * Math.PI * 50 * 0.98);
    expect(path.totalLength).toBeLessThan(2 * Math.PI * 50 * 1.02);
    expect(path.spacing).toBeCloseTo(1, 1);
  });

  it('접선·법선은 단위 벡터이고 서로 직교한다', () => {
    for (const s of path.samples) {
      expect(Math.hypot(s.tx, s.tz)).toBeCloseTo(1, 5);
      expect(s.tx * s.nx + s.tz * s.nz).toBeCloseTo(0, 5);
    }
  });

  it('nearestIndex 는 전체/힌트 탐색 모두 같은 답을 준다', () => {
    const s = path.samples[Math.floor(path.count * 0.4)]!;
    const x = s.x + s.nx * 3;
    const z = s.z + s.nz * 3;
    const global = path.nearestIndex(x, z);
    const hinted = path.nearestIndex(x, z, global - 7);
    expect(hinted).toBe(global);
    expect(Math.abs(global - Math.floor(path.count * 0.4))).toBeLessThanOrEqual(1);
  });

  it('lateralOffset 은 왼쪽이 양수', () => {
    const i = 10;
    const s = path.samples[i]!;
    expect(path.lateralOffset(s.x + s.nx * 4, s.z + s.nz * 4, i)).toBeCloseTo(4, 3);
    expect(path.lateralOffset(s.x - s.nx * 4, s.z - s.nz * 4, i)).toBeCloseTo(-4, 3);
  });

  it('progressAt 은 샘플 사이를 보간하고 길이를 감는다', () => {
    const i = 20;
    const s = path.samples[i]!;
    expect(path.progressAt(s.x + s.tx * 0.4, s.z + s.tz * 0.4, i)).toBeCloseTo(s.dist + 0.4, 2);
    const last = path.samples[path.count - 1]!;
    const ahead = path.spacing * 1.5;
    const p = path.progressAt(last.x + last.tx * ahead, last.z + last.tz * ahead, path.count - 1);
    expect(p).toBeLessThan(1); // 출발선을 지나 0 근처로 감김
    expect(p).toBeCloseTo(ahead - path.spacing, 1);
  });

  it('poseAt 은 거리 지점의 위치와 진행 방향을 준다', () => {
    const out = { x: 0, y: 0, z: 0, heading: 0 };
    path.poseAt(0, out);
    expect(out.x).toBeCloseTo(50, 0);
    // 원 위 (50,0) 에서 진행 방향은 +z 쪽 (heading≈0)
    expect(Math.abs(out.heading)).toBeLessThan(0.2);
    path.poseAt(-1, out);
    expect(out.x).toBeCloseTo(50, 0);
  });
});

describe('TRACKS', () => {
  it('등록된 트랙 데이터가 유효하다', () => {
    for (const t of Object.values(TRACKS)) {
      expect(t.points.length).toBeGreaterThanOrEqual(3);
      expect(t.width).toBeGreaterThan(0);
      expect(t.checkpointCount).toBeGreaterThanOrEqual(3);
      const p = TrackPath.fromData(t);
      // 한 랩 40~60초 목표(기획서 §8): 대략 길이로만 상한 체크
      expect(p.totalLength).toBeGreaterThan(200);
      expect(p.totalLength).toBeLessThan(2000);
    }
    expect(() => getTrack('nope')).toThrow();
  });
});
