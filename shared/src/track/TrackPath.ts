import type { TrackData, TrackPoint } from './types';

/**
 * 트랙 중심선을 일정 간격(spacing)으로 샘플링한 경로.
 * - 닫힌 Catmull-Rom 스플라인 → 호 길이 기준 균등 샘플
 * - 진행도(거리), 가장 가까운 샘플, 중심선에서의 좌우 거리 계산
 * - 지오메트리 생성·체크포인트·순위·봇 레이싱 라인이 모두 이 클래스를 쓴다 (Three.js 비의존)
 */
export interface TrackSample {
  x: number;
  y: number;
  z: number;
  /** 단위 접선 (XZ) */
  tx: number;
  tz: number;
  /** 단위 좌측 법선 (XZ) */
  nx: number;
  nz: number;
  /** 출발선으로부터의 거리 (m) */
  dist: number;
}

export class TrackPath {
  readonly samples: TrackSample[];
  readonly totalLength: number;
  readonly spacing: number;

  private constructor(samples: TrackSample[], totalLength: number, spacing: number) {
    this.samples = samples;
    this.totalLength = totalLength;
    this.spacing = spacing;
  }

  static fromData(data: TrackData, spacing = 1): TrackPath {
    const dense = sampleCatmullRomClosed(data.points, 32);
    // 누적 길이
    const cum: number[] = [0];
    for (let i = 1; i < dense.length; i++) {
      const a = dense[i - 1]!;
      const b = dense[i]!;
      cum.push(cum[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
    }
    const closingA = dense[dense.length - 1]!;
    const closingB = dense[0]!;
    const total = cum[cum.length - 1]! + Math.hypot(closingB.x - closingA.x, closingB.y - closingA.y, closingB.z - closingA.z);

    const count = Math.max(8, Math.round(total / spacing));
    const actualSpacing = total / count;
    const samples: TrackSample[] = [];
    let seg = 0;
    for (let i = 0; i < count; i++) {
      const d = i * actualSpacing;
      while (seg < dense.length - 1 && cum[seg + 1]! < d) seg++;
      const a = dense[seg]!;
      const b = dense[(seg + 1) % dense.length]!;
      const segLen = seg < dense.length - 1 ? cum[seg + 1]! - cum[seg]! : total - cum[seg]!;
      const t = segLen > 0 ? (d - cum[seg]!) / segLen : 0;
      samples.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
        tx: 0,
        tz: 0,
        nx: 0,
        nz: 0,
        dist: d,
      });
    }
    // 접선·법선은 이웃 샘플로 계산 (부드럽게)
    for (let i = 0; i < count; i++) {
      const prev = samples[(i - 1 + count) % count]!;
      const next = samples[(i + 1) % count]!;
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      const s = samples[i]!;
      s.tx = tx;
      s.tz = tz;
      // 좌측 법선: 접선을 +90° 회전 (y축 기준, 위에서 봤을 때 왼쪽)
      s.nx = tz;
      s.nz = -tx;
    }
    return new TrackPath(samples, total, actualSpacing);
  }

  get count(): number {
    return this.samples.length;
  }

  wrapIndex(i: number): number {
    const n = this.samples.length;
    return ((i % n) + n) % n;
  }

  /** 거리(m)를 0~totalLength 로 감는다 */
  wrapDist(d: number): number {
    const L = this.totalLength;
    return ((d % L) + L) % L;
  }

  /** 거리 → 샘플 인덱스 (가장 가까운) */
  indexAtDist(d: number): number {
    return this.wrapIndex(Math.round(this.wrapDist(d) / this.spacing));
  }

  /**
   * 가장 가까운 샘플 인덱스.
   * hint 가 있으면 그 주변(window)만 보고, 없으면 전체 탐색.
   */
  nearestIndex(x: number, z: number, hint?: number, window = 40, y?: number): number {
    const n = this.samples.length;
    let best = -1;
    let bestD = Infinity;
    // y 를 주면 높이 차도 거리에 넣는다 (나선·교차 다리처럼 도로가 겹치는 곳에서 층을 구분)
    const useY = y !== undefined;
    if (hint === undefined) {
      for (let i = 0; i < n; i++) {
        const s = samples_(this, i);
        const dy = useY ? s.y - y : 0;
        const d = (s.x - x) ** 2 + (s.z - z) ** 2 + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    }
    for (let k = -window; k <= window; k++) {
      const i = this.wrapIndex(hint + k);
      const s = samples_(this, i);
      const dy = useY ? s.y - y : 0;
      const d = (s.x - x) ** 2 + (s.z - z) ** 2 + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** 중심선 기준 좌우 거리 (왼쪽 +). 트랙 이탈 판정에 사용 */
  lateralOffset(x: number, z: number, index: number): number {
    const s = this.samples[index]!;
    return (x - s.x) * s.nx + (z - s.z) * s.nz;
  }

  /** 중심선 기준 진행 방향 거리 (샘플 앞이면 +). 세밀한 진행도 계산용 */
  longitudinalOffset(x: number, z: number, index: number): number {
    const s = this.samples[index]!;
    return (x - s.x) * s.tx + (z - s.z) * s.tz;
  }

  /** 위치의 정밀 진행 거리 (m) */
  progressAt(x: number, z: number, index: number): number {
    const s = this.samples[index]!;
    return this.wrapDist(s.dist + this.longitudinalOffset(x, z, index));
  }

  /** 거리 d 지점의 위치·방향 (보간). out 객체를 재사용한다 */
  poseAt(d: number, out: { x: number; y: number; z: number; heading: number }): void {
    const w = this.wrapDist(d);
    const i0 = Math.floor(w / this.spacing) % this.samples.length;
    const i1 = (i0 + 1) % this.samples.length;
    const t = (w - i0 * this.spacing) / this.spacing;
    const a = this.samples[i0]!;
    const b = this.samples[i1]!;
    out.x = a.x + (b.x - a.x) * t;
    out.y = a.y + (b.y - a.y) * t;
    out.z = a.z + (b.z - a.z) * t;
    const tx = a.tx + (b.tx - a.tx) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    out.heading = Math.atan2(tx, tz);
  }
}

function samples_(p: TrackPath, i: number): TrackSample {
  return p.samples[i]!;
}

/** 닫힌 Catmull-Rom 스플라인을 제어점당 segments 개로 샘플링 */
export function sampleCatmullRomClosed(points: readonly TrackPoint[], segments: number): TrackPoint[] {
  const n = points.length;
  if (n < 3) throw new Error('트랙 제어점은 3개 이상이어야 합니다.');
  const out: TrackPoint[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    for (let s = 0; s < segments; s++) {
      const t = s / segments;
      out.push({
        x: catmull(p0.x, p1.x, p2.x, p3.x, t),
        y: catmull(p0.y, p1.y, p2.y, p3.y, t),
        z: catmull(p0.z, p1.z, p2.z, p3.z, t),
      });
    }
  }
  return out;
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
