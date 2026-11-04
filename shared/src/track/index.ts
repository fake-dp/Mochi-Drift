import practice from './data/practice.json';
import picnic from './data/picnic.json';
import flowerHill from './data/flower-hill.json';
import factory from './data/factory.json';
import factoryB from './data/factory-b.json';
import snow from './data/snow.json';
import snowPeak from './data/snow-peak.json';
import toyroom from './data/toyroom.json';
import storm from './data/storm.json';
import rainbow from './data/rainbow.json';
import honeyFarm from './data/honey-farm.json';
import harbor from './data/harbor.json';
import skyIslands from './data/sky-islands.json';
import volcanoRun from './data/volcano-run.json';
import crystalCave from './data/crystal-cave.json';
import spiralTower from './data/spiral-tower.json';
import lavaCanyon from './data/lava-canyon.json';
import toyCoaster from './data/toy-coaster.json';
import snowSlide from './data/snow-slide.json';
import factoryExpress from './data/factory-express.json';
import stormEight from './data/storm-eight.json';
import rainbowSky from './data/rainbow-sky.json';
import type { TrackData } from './types';

export * from './types';
export * from './TrackPath';

/** 트랙을 역방향으로: 제어점 순서를 뒤집고(첫 점은 유지) 비율 위치들을 1−at 로 */
export function reverseTrack(src: TrackData, overrides: Partial<TrackData> & { id: string; name: string }): TrackData {
  const pts = src.points;
  const reversed = [pts[0]!, ...pts.slice(1).reverse()];
  const flip = (at: number) => (1 - at) % 1;
  return {
    ...src,
    ...overrides,
    points: reversed,
    itemRows: (overrides.itemRows ?? src.itemRows).map((r) => ({ ...r, at: overrides.itemRows ? r.at : flip(r.at) })),
  };
}

/** 트랙 레지스트리. 새 트랙은 JSON을 만들고 여기 한 줄 추가하면 된다 */
export const TRACKS: Record<string, TrackData> = {
  practice: practice as TrackData,
  picnic: picnic as TrackData,
  'picnic-r': reverseTrack(picnic as TrackData, {
    id: 'picnic-r',
    name: '들판 피크닉 R',
    laps: 3,
    jumpPads: [
      { at: 0.3, strength: 9 },
      { at: 0.78, strength: 10 },
    ],
  }),
  'flower-hill': flowerHill as TrackData,
  factory: factory as TrackData,
  'factory-b': factoryB as TrackData,
  snow: snow as TrackData,
  'snow-peak': snowPeak as TrackData,
  toyroom: toyroom as TrackData,
  storm: storm as TrackData,
  rainbow: rainbow as TrackData,
  'honey-farm': honeyFarm as TrackData,
  harbor: harbor as TrackData,
  // M10: 다이내믹 트랙 10개 (scripts/gen-tracks.ts 로 생성)
  'sky-islands': skyIslands as TrackData,
  'volcano-run': volcanoRun as TrackData,
  'crystal-cave': crystalCave as TrackData,
  'spiral-tower': spiralTower as TrackData,
  'lava-canyon': lavaCanyon as TrackData,
  'toy-coaster': toyCoaster as TrackData,
  'snow-slide': snowSlide as TrackData,
  'factory-express': factoryExpress as TrackData,
  'storm-eight': stormEight as TrackData,
  'rainbow-sky': rainbowSky as TrackData,
};

export function getTrack(id: string): TrackData {
  const t = TRACKS[id];
  if (!t) throw new Error(`알 수 없는 트랙: ${id}`);
  return t;
}
