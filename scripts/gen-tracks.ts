/**
 * 다이내믹 신규 트랙 생성기 (M10).
 *   npx tsx scripts/gen-tracks.ts
 * 제어점은 매개변수 곡선으로 만들고, 기믹 위치는 "제어점 번호 + 거리(m)" 로 적어 실제 경로 길이(TrackPath)로 환산한다.
 * 결과는 shared/src/track/data/*.json. 손으로 고쳐도 되지만 다시 생성하면 덮어쓴다.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TrackPath } from '../shared/src/track/TrackPath';
import type { TrackData, TrackPoint } from '../shared/src/track/types';

const OUT = fileURLToPath(new URL('../shared/src/track/data/', import.meta.url));
const TAU = Math.PI * 2;
const r1 = (v: number): number => Math.round(v * 10) / 10;

/** 매개변수 루프: t∈[0,1) → (x, z, y) */
function loop(n: number, fn: (t: number) => [number, number, number]): TrackPoint[] {
  const pts: TrackPoint[] = [];
  for (let i = 0; i < n; i++) {
    const [x, z, y] = fn(i / n);
    pts.push({ x: r1(x), y: r1(Math.max(-5, y)), z: r1(z) });
  }
  return pts;
}

interface Resolver {
  /** 제어점 cp 에서 off m 지난 지점의 진행 비율 */
  f: (cp: number, off?: number) => number;
  L: number;
}

interface Spec {
  base: Omit<TrackData, 'points' | 'itemRows' | 'checkpointCount' | 'gridStartOffset'> & Partial<Pick<TrackData, 'itemRows' | 'checkpointCount' | 'gridStartOffset'>>;
  points: TrackPoint[];
  features: (r: Resolver) => Partial<TrackData>;
}

/** 점프대 + 끊긴 도로 한 세트: 점프대 발사선(패드-5 m)에서 gapLen 을 넘는다 */
function gapJump(r: Resolver, cp: number, off: number, gapLen: number, strength = 11): { pad: { at: number; strength: number }; gap: { from: number; to: number } } {
  const padAt = r.f(cp, off);
  return { pad: { at: padAt, strength }, gap: { from: r.f(cp, off + 9), to: r.f(cp, off + 9 + gapLen) } };
}

const SPECS: Spec[] = [
  // 13. 하늘 섬 점프 — 구름 위 섬들을 점프·대포로 건넌다
  {
    base: {
      id: 'sky-islands',
      name: '하늘 섬 점프',
      theme: 'sky',
      laps: 3,
      width: 14,
      groundY: -40,
      wallHeight: 1.0,
      banking: 0.2,
      colors: { road: '#dfe9f5', curbA: '#ff8aa6', curbB: '#fff6ea', wall: '#c9d6e8', ground: '#9fc9ef', sky: '#bfe3ff' },
      props: { canopy: '#9fd39a', trunk: '#b8845a', flowers: ['#ffffff', '#ffd166'] },
      decor: { crowd: true },
    },
    points: loop(16, (t) => {
      const a = t * TAU;
      const r = 110 + 22 * Math.sin(3 * a);
      return [r * Math.cos(a), r * 0.75 * Math.sin(a), 6 + 6 * Math.sin(2 * a + 1)];
    }),
    features: (r) => {
      const j1 = gapJump(r, 2, 6, 13);
      const j2 = gapJump(r, 7, 4, 14);
      const j3 = gapJump(r, 12, 6, 12);
      return {
        jumpPads: [j1.pad, j2.pad, j3.pad],
        roadGaps: [j1.gap, j2.gap, j3.gap],
        cannons: [{ at: r.f(9, 8), to: r.f(10, 24), height: 16 }],
        boostPads: [{ at: r.f(1, 10) }, { at: r.f(6, 10) }, { at: r.f(14, 6) }],
        itemRows: [
          { at: r.f(1, 2), count: 4 },
          { at: r.f(5, 2), count: 4 },
          { at: r.f(11, 0), count: 4 },
          { at: r.f(14, 14), count: 4 },
        ],
      };
    },
  },
  // 14. 용암 화산길 — 산을 오르내리는 급경사, 용암 웅덩이, 회전 바, 터널
  {
    base: {
      id: 'volcano-run',
      name: '용암 화산길',
      theme: 'volcano',
      laps: 3,
      width: 14,
      groundY: 0,
      wallHeight: 1.3,
      banking: 0.35,
      colors: { road: '#5a4a4a', curbA: '#ff7a1a', curbB: '#3b2f3f', wall: '#7a5a52', ground: '#4a3a3a', sky: '#5a3a44', puddle: '#ff5a1a' },
      props: { canopy: '#6b5a4a', trunk: '#3b2f2f', flowers: ['#ff7a1a', '#ffd166'] },
    },
    points: loop(14, (t) => {
      const a = t * TAU;
      const r = 100 + 18 * Math.cos(2 * a);
      const climb = t < 0.5 ? Math.sin(t * Math.PI) : 0;
      return [r * Math.cos(a), r * 0.8 * Math.sin(a), 22 * climb + 3 * Math.sin(5 * a)];
    }),
    features: (r) => ({
      puddles: [
        { at: r.f(2, 4), lateral: -3, radius: 2.4 },
        { at: r.f(5, 0), lateral: 3, radius: 2.4 },
        { at: r.f(9, 6), lateral: 0, radius: 2.6 },
        { at: r.f(12, 2), lateral: -2.5, radius: 2.2 },
      ],
      spinners: [
        { at: r.f(3, 10), lateral: 0, length: 9, period: 3.2 },
        { at: r.f(8, 4), lateral: 2, length: 8, period: 2.8, phase: 1 },
        { at: r.f(11, 8), lateral: -2, length: 8, period: 3.6 },
      ],
      bumpers: [
        { at: r.f(6, 6), lateral: 4 },
        { at: r.f(6, 12), lateral: -4 },
      ],
      tunnels: [{ from: r.f(9, 14), to: r.f(10, 18) }],
      boostPads: [{ at: r.f(1, 4) }, { at: r.f(7, 2) }, { at: r.f(13, 0) }],
      itemRows: [
        { at: r.f(1, 12), count: 4 },
        { at: r.f(4, 8), count: 4 },
        { at: r.f(8, 14), count: 4 },
        { at: r.f(12, 10), count: 4 },
      ],
    }),
  },
  // 15. 크리스탈 동굴 — 좁은 길, 긴 터널, 빙판 같은 수정 바닥
  {
    base: {
      id: 'crystal-cave',
      name: '크리스탈 동굴',
      theme: 'cave',
      laps: 3,
      width: 12,
      groundY: 0,
      wallHeight: 1.4,
      banking: 0.25,
      colors: { road: '#4a3f5e', curbA: '#9fe8ff', curbB: '#2d2340', wall: '#5c4f6e', ground: '#2e2740', sky: '#1d1830' },
      props: { canopy: '#6b5a8a', trunk: '#3b2f4f', flowers: ['#9fe8ff', '#c9a7ff'] },
      decor: { lamps: true, balloons: false },
    },
    points: loop(14, (t) => {
      const a = t * TAU;
      const r = 92 + 20 * Math.sin(2 * a) + 8 * Math.sin(5 * a);
      return [r * Math.cos(a), r * 0.85 * Math.sin(a), 4 + 4 * Math.sin(3 * a)];
    }),
    features: (r) => ({
      tunnels: [
        { from: r.f(2, 0), to: r.f(4, 0) },
        { from: r.f(9, 0), to: r.f(10, 10) },
      ],
      ice: [
        { from: r.f(5, 0), to: r.f(6, 10), grip: 0.45 },
        { from: r.f(11, 4), to: r.f(12, 6), grip: 0.5 },
      ],
      bumpers: [
        { at: r.f(3, 2), lateral: 3 },
        { at: r.f(3, 8), lateral: -3 },
        { at: r.f(7, 4), lateral: 0, radius: 1.6 },
        { at: r.f(12, 12), lateral: 2.5 },
      ],
      spinners: [{ at: r.f(8, 6), lateral: 0, length: 7, period: 3.0 }],
      boostPads: [{ at: r.f(1, 6) }, { at: r.f(6, 14) }, { at: r.f(10, 14) }],
      itemRows: [
        { at: r.f(1, 0), count: 3 },
        { at: r.f(4, 10), count: 3 },
        { at: r.f(8, 0), count: 3 },
        { at: r.f(11, 0), count: 3 },
      ],
    }),
  },
  // 16. 나선 타워 — 두 바퀴 나선을 올라 꼭대기에서 바깥 루프로 급하강
  {
    base: {
      id: 'spiral-tower',
      name: '나선 타워',
      theme: 'sky',
      laps: 2,
      width: 13,
      groundY: 0,
      wallHeight: 1.2,
      banking: 0.4,
      colors: { road: '#f0e3ff', curbA: '#c9a7ff', curbB: '#fff6ea', wall: '#d9c7f0', ground: '#bfe3c9', sky: '#cfe8ff' },
      props: { canopy: '#9fd39a', trunk: '#b8845a', flowers: ['#c9a7ff', '#ffd166', '#ffffff'] },
    },
    points: (() => {
      const pts: TrackPoint[] = [];
      const n = 24;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        let x: number;
        let z: number;
        let y: number;
        if (t < 0.6) {
          // 나선 2바퀴 (반지름 58), 0 → 24 m
          const a = (t / 0.6) * TAU * 2;
          x = 58 * Math.cos(a);
          z = 58 * Math.sin(a);
          y = (t / 0.6) * 24;
        } else {
          // 바깥 루프로 내려온다: 각도 0 → 2π, 반지름 58 → 118 → 58
          const u = (t - 0.6) / 0.4;
          const a = u * TAU;
          const rad = 58 + 60 * Math.sin(u * Math.PI);
          x = rad * Math.cos(a);
          z = rad * Math.sin(a);
          y = 24 * (1 - u) * (1 - u);
        }
        pts.push({ x: r1(x), y: r1(y), z: r1(z) });
      }
      return pts;
    })(),
    features: (r) => ({
      bridges: [{ from: r.f(1, 10), to: r.f(14, 10) }],
      boostPads: [{ at: r.f(3, 0) }, { at: r.f(8, 0) }, { at: r.f(16, 4) }, { at: r.f(21, 0) }],
      bumpers: [
        { at: r.f(18, 6), lateral: 3 },
        { at: r.f(18, 14), lateral: -3 },
      ],
      itemRows: [
        { at: r.f(2, 0), count: 4 },
        { at: r.f(7, 0), count: 4 },
        { at: r.f(12, 0), count: 4 },
        { at: r.f(19, 0), count: 4 },
      ],
    }),
  },
  // 17. 용암 협곡 — 협곡 세 곳을 점프, 대포 두 번, 부스트 체인
  {
    base: {
      id: 'lava-canyon',
      name: '용암 협곡',
      theme: 'volcano',
      laps: 3,
      width: 13,
      groundY: -12,
      wallHeight: 1.1,
      banking: 0.3,
      colors: { road: '#6e5a52', curbA: '#ffb020', curbB: '#3b2f3f', wall: '#8a6a5a', ground: '#ff6a1a', sky: '#7a3a3a', puddle: '#ff5a1a' },
      props: { canopy: '#7a5a4a', trunk: '#3b2f2f', flowers: ['#ff7a1a', '#ffd166'] },
    },
    points: loop(16, (t) => {
      const a = t * TAU;
      const r = 115 + 15 * Math.sin(4 * a);
      return [r * Math.cos(a), r * 0.7 * Math.sin(a), 2 + 5 * Math.sin(2 * a)];
    }),
    features: (r) => {
      const j1 = gapJump(r, 2, 8, 12);
      const j2 = gapJump(r, 6, 8, 13);
      const j3 = gapJump(r, 13, 4, 12);
      return {
        jumpPads: [j1.pad, j2.pad, j3.pad],
        roadGaps: [j1.gap, j2.gap, j3.gap],
        cannons: [
          { at: r.f(4, 4), to: r.f(5, 16), height: 14 },
          { at: r.f(10, 2), to: r.f(11, 14), height: 12 },
        ],
        boostPads: [{ at: r.f(0, 14) }, { at: r.f(1, 4) }, { at: r.f(8, 0) }, { at: r.f(8, 10) }, { at: r.f(15, 2) }],
        spinners: [{ at: r.f(9, 4), lateral: 0, length: 8, period: 3.0 }],
        itemRows: [
          { at: r.f(1, 12), count: 4 },
          { at: r.f(5, 2), count: 4 },
          { at: r.f(9, 12), count: 4 },
          { at: r.f(14, 10), count: 4 },
        ],
      };
    },
  },
  // 18. 장난감 롤러코스터 — 언덕 연속, 센 뱅킹, 프로펠러 회전 바
  {
    base: {
      id: 'toy-coaster',
      name: '장난감 롤러코스터',
      theme: 'toyroom',
      laps: 3,
      width: 13,
      groundY: 0,
      wallHeight: 1.3,
      banking: 0.45,
      colors: { road: '#7a5f9c', curbA: '#ffd166', curbB: '#fff6ea', wall: '#a88fc9', ground: '#4a3a66', sky: '#2e2246' },
      props: { canopy: '#ff8aa6', trunk: '#c9a7ff', flowers: ['#ffd166', '#ff8aa6', '#a9dcf5'] },
      decor: { lamps: true },
    },
    points: loop(16, (t) => {
      const a = t * TAU;
      const r = 96 + 24 * Math.cos(2 * a);
      return [r * Math.cos(a), r * 0.8 * Math.sin(a), 7 + 7 * Math.sin(4 * a)];
    }),
    features: (r) => ({
      spinners: [
        { at: r.f(3, 0), lateral: 0, length: 9, period: 2.6 },
        { at: r.f(11, 6), lateral: 0, length: 9, period: 2.6, phase: 1.3 },
      ],
      movingBlocks: [
        { at: r.f(6, 6), amplitude: 4, period: 3.5, size: 2.2 },
        { at: r.f(14, 2), amplitude: 4, period: 4.2, size: 2.0, kind: 'minicar' },
      ],
      bumpers: [
        { at: r.f(8, 4), lateral: 3.5 },
        { at: r.f(8, 10), lateral: -3.5 },
      ],
      boostPads: [{ at: r.f(1, 8) }, { at: r.f(5, 4) }, { at: r.f(9, 10) }, { at: r.f(13, 4) }],
      itemRows: [
        { at: r.f(2, 0), count: 4 },
        { at: r.f(7, 0), count: 4 },
        { at: r.f(10, 6), count: 4 },
        { at: r.f(15, 0), count: 4 },
      ],
    }),
  },
  // 19. 눈썰매 활강 — 꼭대기에서 긴 활강, 바닥에서 대포로 다시 꼭대기
  {
    base: {
      id: 'snow-slide',
      name: '눈썰매 활강',
      theme: 'snow',
      laps: 3,
      width: 14,
      groundY: 0,
      wallHeight: 1.2,
      banking: 0.3,
      colors: { road: '#9fb0c9', curbA: '#4fc3f7', curbB: '#ffffff', wall: '#dfe9f5', ground: '#f4f8ff', sky: '#cfe3f7' },
      props: { canopy: '#dfe9f5', trunk: '#8b5e3c', flowers: ['#ffffff', '#a9dcf5'] },
    },
    points: loop(16, (t) => {
      const a = t * TAU;
      const r = 105 + 12 * Math.sin(3 * a);
      // 0~0.65: 28 m 에서 0 으로 활강, 0.65~0.9 바닥, 0.9~1 대포로 올라간 뒤 꼭대기 유지
      const y = t < 0.65 ? 28 * (1 - t / 0.65) : t < 0.88 ? 0 : 28 * ((t - 0.88) / 0.12);
      return [r * Math.cos(a), r * 0.8 * Math.sin(a), y];
    }),
    features: (r) => {
      const j = gapJump(r, 5, 6, 12, 10);
      return {
        ice: [
          { from: r.f(1, 10), to: r.f(3, 10), grip: 0.5 },
          { from: r.f(7, 0), to: r.f(8, 10), grip: 0.45 },
        ],
        snowballs: [
          { at: r.f(4, 0), period: 7, speed: 16, lateral: 2 },
          { at: r.f(9, 0), period: 8, speed: 14, lateral: -2 },
        ],
        jumpPads: [j.pad],
        roadGaps: [j.gap],
        cannons: [{ at: r.f(14, 2), to: r.f(15, 10), height: 10 }],
        boostPads: [{ at: r.f(0, 10) }, { at: r.f(11, 4) }],
        itemRows: [
          { at: r.f(1, 0), count: 4 },
          { at: r.f(6, 6), count: 4 },
          { at: r.f(10, 0), count: 4 },
          { at: r.f(13, 0), count: 4 },
        ],
      };
    },
  },
  // 20. 공장 급행 — 고속 컨베이어, 프레스, 터널, 대포
  {
    base: {
      id: 'factory-express',
      name: '공장 급행',
      theme: 'factory',
      laps: 3,
      width: 14,
      groundY: 0,
      wallHeight: 1.4,
      banking: 0.2,
      colors: { road: '#6f6a7a', curbA: '#ffd166', curbB: '#3b2f3f', wall: '#8c8a9c', ground: '#9a8f8a', sky: '#d9c9b8' },
      props: { canopy: '#7a8a6a', trunk: '#5a4a3f', flowers: ['#ffd166', '#ff7a1a'] },
    },
    points: loop(14, (t) => {
      const a = t * TAU;
      const r = 98 + 16 * Math.cos(3 * a);
      return [r * Math.cos(a), r * 0.82 * Math.sin(a), 2 + 3 * Math.sin(2 * a)];
    }),
    features: (r) => ({
      conveyors: [
        { from: r.f(1, 0), to: r.f(2, 10), speed: 9 },
        { from: r.f(6, 0), to: r.f(7, 0), speed: -6, side: 1 },
        { from: r.f(10, 6), to: r.f(11, 10), speed: 9 },
      ],
      presses: [
        { at: r.f(3, 6), period: 3.2, downSec: 0.7 },
        { at: r.f(3, 14), period: 3.2, downSec: 0.7, phase: 1.6 },
        { at: r.f(12, 4), period: 2.8, downSec: 0.6 },
      ],
      tunnels: [{ from: r.f(8, 0), to: r.f(9, 6) }],
      cannons: [{ at: r.f(4, 10), to: r.f(5, 14), height: 11 }],
      spinners: [{ at: r.f(13, 0), lateral: 0, length: 8, period: 3.0 }],
      boostPads: [{ at: r.f(0, 12) }, { at: r.f(9, 12) }],
      itemRows: [
        { at: r.f(1, 6), count: 4 },
        { at: r.f(5, 6), count: 4 },
        { at: r.f(9, 0), count: 4 },
        { at: r.f(12, 12), count: 4 },
      ],
    }),
  },
  // 21. 폭풍 8자 스피드웨이 — 8자 교차 다리 + 바람·번개 + 센 뱅킹
  {
    base: {
      id: 'storm-eight',
      name: '폭풍 8자 스피드웨이',
      theme: 'storm',
      laps: 3,
      width: 14,
      groundY: -6,
      wallHeight: 1.0,
      banking: 0.4,
      colors: { road: '#8f9bb0', curbA: '#ffe066', curbB: '#dfe6f2', wall: '#6f7d96', ground: '#9fb3c9', sky: '#6a7a92' },
      props: { canopy: '#c9d6e8', trunk: '#6f7d96', flowers: ['#ffe066', '#dfe6f2'] },
    },
    points: loop(18, (t) => {
      const a = t * TAU;
      const c = Math.cos(a - 1.5 * Math.PI);
      return [130 * Math.cos(a), 95 * Math.sin(a) * Math.cos(a), 9 * Math.pow(Math.max(0, c), 1.2)];
    }),
    features: (r) => ({
      bridges: [{ from: r.f(11, 10), to: r.f(15, 4) }],
      wind: [
        { from: r.f(1, 0), to: r.f(3, 0), lateral: 7 },
        { from: r.f(6, 0), to: r.f(8, 0), lateral: -7 },
      ],
      lightning: [
        { at: r.f(4, 8), period: 5, radius: 5 },
        { at: r.f(9, 4), period: 6, radius: 5, phase: 2 },
        { at: r.f(16, 6), period: 5.5, radius: 5, phase: 1 },
      ],
      boostPads: [{ at: r.f(0, 10) }, { at: r.f(5, 0) }, { at: r.f(10, 0) }, { at: r.f(14, 0) }],
      itemRows: [
        { at: r.f(1, 10), count: 4 },
        { at: r.f(6, 10), count: 4 },
        { at: r.f(10, 10), count: 4 },
        { at: r.f(15, 10), count: 4 },
      ],
    }),
  },
  // 22. 레인보우 스카이 로드 — 하늘 길: 점프·대포·중력 반전·컨베이어 총집합
  {
    base: {
      id: 'rainbow-sky',
      name: '레인보우 스카이 로드',
      theme: 'rainbow',
      laps: 3,
      width: 14,
      groundY: -40,
      wallHeight: 1.1,
      banking: 0.35,
      colors: { road: '#f3e9ff', curbA: '#ff8aa6', curbB: '#a9dcf5', wall: '#d9c7f0', ground: '#2b2550', sky: '#2e2a5e' },
      props: { canopy: '#c9a7ff', trunk: '#8e6bff', flowers: ['#ffd166', '#ff8aa6', '#a9dcf5', '#9fd39a'] },
      decor: { lamps: true },
    },
    points: loop(18, (t) => {
      const a = t * TAU;
      const r = 112 + 20 * Math.sin(3 * a + 0.5);
      return [r * Math.cos(a), r * 0.78 * Math.sin(a), 8 + 8 * Math.sin(2 * a)];
    }),
    features: (r) => {
      const j1 = gapJump(r, 3, 6, 13);
      const j2 = gapJump(r, 12, 6, 13);
      return {
        jumpPads: [j1.pad, j2.pad],
        roadGaps: [j1.gap, j2.gap],
        cannons: [{ at: r.f(7, 6), to: r.f(8, 20), height: 15 }],
        gravityFlip: [{ from: r.f(15, 0), to: r.f(16, 10) }],
        conveyors: [{ from: r.f(9, 6), to: r.f(10, 10), speed: 8 }],
        spinners: [{ at: r.f(5, 8), lateral: 0, length: 8, period: 3.0 }],
        bumpers: [
          { at: r.f(14, 2), lateral: 3.5 },
          { at: r.f(14, 8), lateral: -3.5 },
        ],
        boostPads: [{ at: r.f(1, 4) }, { at: r.f(6, 6) }, { at: r.f(11, 0) }, { at: r.f(17, 0) }],
        itemRows: [
          { at: r.f(1, 12), count: 4 },
          { at: r.f(6, 14), count: 4 },
          { at: r.f(10, 14), count: 4 },
          { at: r.f(16, 14), count: 4 },
        ],
      };
    },
  },
];

for (const spec of SPECS) {
  const draft: TrackData = { ...spec.base, points: spec.points, itemRows: [], checkpointCount: 12, gridStartOffset: 8 } as TrackData;
  const path = TrackPath.fromData(draft, 1);
  const L = path.totalLength;
  const cpDist = spec.points.map((p) => path.samples[path.nearestIndex(p.x, p.z)]!.dist);
  const resolver: Resolver = {
    f: (cp, off = 0) => {
      const d = (cpDist[cp % spec.points.length]! + off + L) % L;
      return Math.round((d / L) * 1000) / 1000;
    },
    L,
  };
  const data: TrackData = { ...draft, checkpointCount: spec.base.checkpointCount ?? 12, gridStartOffset: spec.base.gridStartOffset ?? 8, ...spec.features(resolver) };
  writeFileSync(`${OUT}${data.id}.json`, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`${data.id}: ${Math.round(L)} m, ${spec.points.length} cps, gaps ${data.roadGaps?.length ?? 0}, cannons ${data.cannons?.length ?? 0}`);
}
