import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshToonMaterial,
  NearestFilter,
  Object3D,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import type { TrackData, TrackPath } from '@shared/track';
import { Decor } from './Decor';
import { hashString, mulberry32 } from './random';

/** Rapier 트라이메시 콜라이더용 데이터 */
export interface ColliderMesh {
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface BuiltTrack {
  group: Group;
  road: ColliderMesh;
  walls: ColliderMesh | null;
  /** 지오메트리 샘플 간격 (m) */
  stride: number;
  /** 장식 (애니메이션은 update 로) */
  decor: Decor;
}

/**
 * 코너 뱅킹: 샘플마다 좌우 기울기(높이/옆거리). 오른쪽 코너(heading 감소)면 왼쪽(바깥, +lateral)이 올라간다.
 * y 오프셋 = slope[i] × lateral
 */
export class Banking {
  readonly slope: Float32Array;

  constructor(path: TrackPath, maxAngle: number) {
    const n = path.count;
    this.slope = new Float32Array(n);
    if (maxAngle <= 0) return;
    const maxSlope = Math.tan(maxAngle);
    // 반지름 35 m 코너에서 최대 경사
    const gain = maxSlope / (1 / 35);
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = path.samples[(i - 1 + n) % n]!;
      const b = path.samples[(i + 1) % n]!;
      let dh = Math.atan2(b.tx, b.tz) - Math.atan2(a.tx, a.tz);
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      const curvature = dh / (2 * path.spacing);
      raw[i] = Math.max(-maxSlope, Math.min(maxSlope, -curvature * gain));
    }
    // 두 번 박스 필터로 부드럽게 (약 12 m 창)
    const win = Math.max(1, Math.round(6 / path.spacing));
    let cur = raw;
    for (let pass = 0; pass < 2; pass++) {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let k = -win; k <= win; k++) sum += cur[(i + k + n) % n]!;
        out[i] = sum / (win * 2 + 1);
      }
      cur = out;
    }
    this.slope.set(cur);
  }

  at(sampleIndex: number, lateral: number): number {
    return this.slope[sampleIndex]! * lateral;
  }
}

/** 다리 구간인지 */
function onBridge(data: TrackData, path: TrackPath, sampleIndex: number): boolean {
  const f = path.samples[sampleIndex]!.dist / path.totalLength;
  return (data.bridges ?? []).some((b) => f >= b.from && f <= b.to);
}

/** 도로가 끊긴 구간인지 */
export function inRoadGap(data: TrackData, path: TrackPath, sampleIndex: number): boolean {
  const f = path.samples[sampleIndex]!.dist / path.totalLength;
  return (data.roadGaps ?? []).some((g) => f >= g.from && f <= g.to);
}

const CURB_WIDTH = 0.9;
const WALL_OFFSET = 1.0; // 도로 가장자리에서 벽 중심까지
const WALL_THICKNESS = 0.6;
const ROAD_LIFT = 0.02;
/** 점프대 쐐기 길이·높이 (m). 발사 판정은 쐐기 시작점 */
export const JUMP_RAMP_LENGTH = 5;
export const JUMP_RAMP_HEIGHT = 0.9;

/**
 * 트랙 데이터 + 경로 → Three.js 지오메트리와 콜라이더 메시.
 * 드로우콜: 바닥 1, 도로 1, 연석 1, 벽 1(Instanced), 출발선 1, 나무 2(Instanced), 꽃 1(Instanced) = 8
 */
export function buildTrack(data: TrackData, path: TrackPath, opts: { shadows: boolean; propDensity: number }): BuiltTrack {
  const group = new Group();
  group.name = `track:${data.id}`;
  const halfW = data.width / 2;
  const stride = Math.max(1, Math.round(2 / path.spacing)); // 약 2m 간격
  const idx: number[] = [];
  for (let i = 0; i < path.count; i += stride) idx.push(i);
  const n = idx.length;
  const bank = new Banking(path, data.banking ?? 0);
  const gapSeg = (i: number): boolean => inRoadGap(data, path, idx[i]!);

  // --- 바닥(잔디) ---
  const ground = new Mesh(new PlaneGeometry(700, 700), new MeshToonMaterial({ color: data.colors.ground }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = data.groundY;
  ground.receiveShadow = opts.shadows;
  group.add(ground);

  // --- 도로 리본 ---
  const road = buildRibbon(path, idx, -halfW, halfW, ROAD_LIFT, null, bank, gapSeg);
  const roadMesh = new Mesh(road.geometry, new MeshToonMaterial({ color: data.colors.road }));
  roadMesh.receiveShadow = opts.shadows;
  group.add(roadMesh);

  // --- 갓길(경사면): 도로가 바닥보다 높은 곳은 흙 비탈로 내려온다 ---
  const elevated = path.samples.some((s) => Math.abs(s.y - data.groundY) > 0.3);
  const bridgeAt = (i: number): boolean => onBridge(data, path, idx[i]!) || gapSeg(i);
  if (elevated) {
    const slopeColor = new Color(data.colors.ground).lerp(new Color(data.colors.road), 0.35);
    const shL = buildSlope(path, idx, halfW + WALL_OFFSET + 0.3, halfW + 9, data.groundY, slopeColor, bank, bridgeAt);
    const shR = buildSlope(path, idx, -(halfW + WALL_OFFSET + 0.3), -(halfW + 9), data.groundY, slopeColor, bank, bridgeAt);
    const shMesh = new Mesh(mergeGeometries([shL, shR]), new MeshToonMaterial({ vertexColors: true }));
    shMesh.receiveShadow = opts.shadows;
    group.add(shMesh);
  }
  // --- 다리: 기둥 + 바닥판 (흙 비탈 대신) ---
  if (data.bridges?.length) {
    const pillarGeom = new BoxGeometry(1.2, 1, 1.2);
    pillarGeom.translate(0, 0.5, 0);
    const spots: Array<{ x: number; z: number; y: number }> = [];
    for (const b of data.bridges) {
      const len = (b.to - b.from) * path.totalLength;
      const count = Math.max(2, Math.round(len / 7));
      for (let i = 0; i <= count; i++) {
        const si = path.indexAtDist((b.from + ((b.to - b.from) * i) / count) * path.totalLength);
        const sm = path.samples[si]!;
        for (const side of [1, -1]) spots.push({ x: sm.x + sm.nx * side * (halfW - 1.5), z: sm.z + sm.nz * side * (halfW - 1.5), y: sm.y + bank.at(si, side * (halfW - 1.5)) });
      }
    }
    const pillars = new InstancedMesh(pillarGeom, new MeshToonMaterial({ color: data.colors.wall }), spots.length);
    const d = new Object3D();
    spots.forEach((sp, i) => {
      d.position.set(sp.x, data.groundY - 0.5, sp.z);
      d.scale.set(1, Math.max(0.5, sp.y - data.groundY + 0.4), 1);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      pillars.setMatrixAt(i, d.matrix);
    });
    pillars.castShadow = opts.shadows;
    group.add(pillars);
    // 다리 아래 바닥판 (옆에서 봤을 때 두께)
    const deck = buildRibbon(path, idx, -halfW - 0.4, halfW + 0.4, -0.6, null, bank, gapSeg);
    const deckMesh = new Mesh(deck.geometry, new MeshToonMaterial({ color: new Color(data.colors.wall).lerp(new Color('#3b2f3f'), 0.25), side: 2 }));
    group.add(deckMesh);
  }

  // --- 연석 (양쪽, 번갈아 색) ---
  const curbColors = [new Color(data.colors.curbA), new Color(data.colors.curbB)];
  const curbL = buildRibbon(path, idx, halfW - CURB_WIDTH, halfW + 0.15, ROAD_LIFT + 0.03, curbColors, bank, gapSeg);
  const curbR = buildRibbon(path, idx, -halfW - 0.15, -halfW + CURB_WIDTH, ROAD_LIFT + 0.03, curbColors, bank, gapSeg);
  const curbGeom = mergeGeometries([curbL.geometry, curbR.geometry]);
  const curbMesh = new Mesh(curbGeom, new MeshToonMaterial({ vertexColors: true }));
  curbMesh.receiveShadow = opts.shadows;
  group.add(curbMesh);

  // --- 벽 (Instanced 상자 + 트라이메시 콜라이더) ---
  let walls: ColliderMesh | null = null;
  if (data.wallHeight > 0) {
    const wallGeom = new BoxGeometry(1, data.wallHeight, WALL_THICKNESS);
    wallGeom.translate(0, data.wallHeight / 2, 0);
    const wallMesh = new InstancedMesh(wallGeom, new MeshToonMaterial({ color: data.colors.wall }), n * 2);
    wallMesh.castShadow = opts.shadows;
    wallMesh.receiveShadow = opts.shadows;
    const m = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const scale = new Vector3();
    const up = new Vector3(0, 1, 0);
    let k = 0;
    const gapAt = (i: number, side: number): boolean => wallGapAt(data, path, path.samples[idx[i]!]!.dist, side) || gapSeg(i);
    for (const side of [1, -1]) {
      const off = side * (halfW + WALL_OFFSET);
      for (let i = 0; i < n; i++) {
        const a = path.samples[idx[i]!]!;
        const b = path.samples[idx[(i + 1) % n]!]!;
        if (gapAt(i, side)) {
          // 벽 없는 구간: 보이지 않게 0 크기
          m.makeScale(0, 0, 0);
          wallMesh.setMatrixAt(k++, m);
          continue;
        }
        const ax = a.x + a.nx * off;
        const az = a.z + a.nz * off;
        const bx = b.x + b.nx * off;
        const bz = b.z + b.nz * off;
        const len = Math.hypot(bx - ax, bz - az);
        pos.set((ax + bx) / 2, (a.y + b.y) / 2 + bank.at(idx[i]!, off), (az + bz) / 2);
        // 상자의 x축이 구간 방향(sin φ, cos φ)을 향하도록: θ = φ − π/2
        quat.setFromAxisAngle(up, Math.atan2(bx - ax, bz - az) - Math.PI / 2);
        scale.set(len * 1.04, 1, 1);
        m.compose(pos, quat, scale);
        wallMesh.setMatrixAt(k++, m);
      }
    }
    wallMesh.instanceMatrix.needsUpdate = true;
    group.add(wallMesh);
    walls = buildWallCollider(path, idx, halfW + WALL_OFFSET - WALL_THICKNESS / 2, data.wallHeight, (i, side) => gapAt(i, side), bank);
  }

  // --- 기믹 정적 표시: 지름길 흙길, 빙판, 컨베이어, 중력 반전 구간, 웅덩이, 지붕 ---
  addStaticHazards(group, data, path, idx, halfW, opts.shadows, bank);
  // --- 부스트 패드: 화살표 무늬 띠 (Instanced) ---
  const pads = data.boostPads ?? [];
  if (pads.length) {
    const chevron = new BoxGeometry(0.5, 0.06, 1.6);
    chevron.translate(0, 0.07, 0);
    const per = 3;
    const padMesh = new InstancedMesh(chevron, new MeshToonMaterial({ color: '#ffa94d', emissive: new Color('#ff7a1a'), emissiveIntensity: 0.6 }), pads.length * per * 4);
    const d = new Object3D();
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    let k = 0;
    for (const pad of pads) {
      const w = pad.width ?? halfW * 2 - 2;
      const c = pad.lateral ?? 0;
      const si = path.indexAtDist(pad.at * path.totalLength);
      path.poseAt(pad.at * path.totalLength, pose);
      const nx = Math.cos(pose.heading);
      const nz = -Math.sin(pose.heading);
      const fx = Math.sin(pose.heading);
      const fz = Math.cos(pose.heading);
      const cols = Math.max(1, Math.round(w / 2.2));
      for (let r = 0; r < per; r++) {
        for (let cidx = 0; cidx < cols && k < padMesh.count; cidx++) {
          const lat = c - w / 2 + (w * (cidx + 0.5)) / cols;
          const along = (r - 1) * 1.9;
          for (const half of [-1, 1]) {
            if (k >= padMesh.count) break;
            d.position.set(pose.x + nx * (lat + half * 0.35) + fx * along, pose.y + ROAD_LIFT + bank.at(si, lat), pose.z + nz * (lat + half * 0.35) + fz * along);
            d.rotation.set(0, pose.heading + half * 0.6, 0);
            d.updateMatrix();
            padMesh.setMatrixAt(k++, d.matrix);
          }
        }
      }
    }
    padMesh.count = k;
    group.add(padMesh);
  }

  // --- 점프대: 도로 폭 전체에 걸친 낮은 쐐기 (발사 판정은 Race 가 진행도로) ---
  for (const pad of data.jumpPads ?? []) {
    const geom = buildRamp(path, pad.at * path.totalLength, halfW - 0.6, JUMP_RAMP_LENGTH, JUMP_RAMP_HEIGHT);
    const ramp = new Mesh(geom, new MeshToonMaterial({ color: data.colors.curbA }));
    ramp.castShadow = opts.shadows;
    group.add(ramp);
  }

  // --- 출발선 ---
  const start = path.samples[0]!;
  const startMesh = new Mesh(new PlaneGeometry(data.width, 2.2), new MeshToonMaterial({ map: makeCheckerTexture() }));
  startMesh.rotation.x = -Math.PI / 2;
  startMesh.position.set(start.x, start.y + ROAD_LIFT + 0.05, start.z);
  startMesh.rotation.z = Math.atan2(start.tx, start.tz);
  group.add(startMesh);

  // --- 체크포인트 표식: 도로 양 끝의 작은 기둥 (출발선 제외) ---
  if (data.checkpointCount > 1) {
    const postGeom = new CylinderGeometry(0.22, 0.28, 1.6, 8);
    postGeom.translate(0, 0.8, 0);
    const posts = new InstancedMesh(postGeom, new MeshToonMaterial({ color: data.colors.curbA }), (data.checkpointCount - 1) * 2);
    const dummy = new Object3D();
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    let k = 0;
    for (let c = 1; c < data.checkpointCount; c++) {
      path.poseAt((c * path.totalLength) / data.checkpointCount, pose);
      const nx = Math.cos(pose.heading); // 좌측 법선 = (cos h, -sin h)
      const nz = -Math.sin(pose.heading);
      for (const side of [1, -1]) {
        dummy.position.set(pose.x + nx * side * (halfW + 0.5), pose.y, pose.z + nz * side * (halfW + 0.5));
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        posts.setMatrixAt(k++, dummy.matrix);
      }
    }
    posts.castShadow = opts.shadows;
    group.add(posts);
  }

  // --- 터널: 양쪽 벽 + 천장 (Instanced 세그먼트) + 등 ---
  const tunnels = data.tunnels ?? [];
  if (tunnels.length) {
    const segLen = 3;
    const wallH = 5.5;
    const sideL = new BoxGeometry(0.8, wallH, segLen);
    sideL.translate(halfW + 1.6, wallH / 2, 0);
    const sideR = new BoxGeometry(0.8, wallH, segLen);
    sideR.translate(-(halfW + 1.6), wallH / 2, 0);
    const top = new BoxGeometry(halfW * 2 + 4.0, 0.8, segLen);
    top.translate(0, wallH + 0.4, 0);
    const seg = mergeGeometries([sideL, sideR, top]);
    const spots: Array<{ d: number }> = [];
    for (const t of tunnels) {
      const len = (t.to - t.from) * path.totalLength;
      const count = Math.max(1, Math.round(len / segLen));
      for (let i = 0; i < count; i++) spots.push({ d: t.from * path.totalLength + (i + 0.5) * segLen });
    }
    const mesh = new InstancedMesh(seg, new MeshToonMaterial({ color: new Color(data.colors.wall).lerp(new Color('#3b2f3f'), 0.35) }), spots.length);
    const lampGeom = new BoxGeometry(1.2, 0.25, 0.6);
    lampGeom.translate(0, wallH - 0.2, 0);
    const lamps = new InstancedMesh(lampGeom, new MeshToonMaterial({ color: '#fff3a0', emissive: new Color('#ffe066'), emissiveIntensity: 0.9 }), Math.max(1, Math.ceil(spots.length / 3)));
    const d = new Object3D();
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    let li = 0;
    spots.forEach((sp, i) => {
      path.poseAt(sp.d, pose);
      d.position.set(pose.x, pose.y, pose.z);
      d.rotation.set(0, pose.heading, 0);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      if (i % 3 === 1 && li < lamps.count) lamps.setMatrixAt(li++, d.matrix);
    });
    lamps.count = li;
    mesh.castShadow = opts.shadows;
    group.add(mesh, lamps);
  }

  // --- 대포: 포신 + 착지 표시 ---
  const cannons = data.cannons ?? [];
  if (cannons.length) {
    const barrel = new CylinderGeometry(1.4, 1.9, 6, 12);
    barrel.rotateX(-Math.PI / 2 + 0.6); // 앞(+Z)으로, 위로 들린 포신
    barrel.translate(0, 2.2, 1.5);
    const base = new SphereGeometry(2.0, 12, 8);
    base.scale(1, 0.6, 1);
    const cannonGeom = mergeGeometries([barrel, base]);
    const cMesh = new InstancedMesh(cannonGeom, new MeshToonMaterial({ color: '#6b4e7a' }), cannons.length);
    const padGeom = new CylinderGeometry(halfW * 0.8, halfW * 0.8, 0.15, 20);
    const pMesh = new InstancedMesh(padGeom, new MeshToonMaterial({ color: '#ffd166', emissive: new Color('#ffb020'), emissiveIntensity: 0.5 }), cannons.length);
    const d = new Object3D();
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    cannons.forEach((c, i) => {
      path.poseAt(c.at * path.totalLength + 1, pose);
      d.position.set(pose.x, pose.y, pose.z);
      d.rotation.set(0, pose.heading, 0);
      d.updateMatrix();
      cMesh.setMatrixAt(i, d.matrix);
      path.poseAt(c.to * path.totalLength, pose);
      d.position.set(pose.x, pose.y + 0.1, pose.z);
      d.rotation.set(0, 0, 0);
      d.updateMatrix();
      pMesh.setMatrixAt(i, d.matrix);
    });
    cMesh.castShadow = opts.shadows;
    group.add(cMesh, pMesh);
  }

  // --- 소품: 나무·꽃 (Instanced) ---
  addProps(group, data, path, halfW, opts);

  // --- 장식: 출발 게이트·관중석·풍선·테마 랜드마크·앰비언트 ---
  const decor = new Decor(data, path, halfW, { shadows: opts.shadows, density: opts.propDensity * (data.decor?.density ?? 1) }, bank);
  group.add(decor.group);

  return { group, road: road.collider, walls, stride, decor };
}

interface Ribbon {
  geometry: BufferGeometry;
  collider: ColliderMesh;
}

/** 중심선 기준 [offA, offB] (왼쪽 +) 범위의 띠 지오메트리 */
function buildRibbon(path: TrackPath, idx: number[], offA: number, offB: number, lift: number, altColors: Color[] | null, bank: Banking, skip?: (i: number) => boolean): Ribbon {
  const n = idx.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const colors = altColors ? new Float32Array(n * 2 * 3) : null;
  for (let i = 0; i < n; i++) {
    const s = path.samples[idx[i]!]!;
    const base = i * 6;
    positions[base] = s.x + s.nx * offA;
    positions[base + 1] = s.y + lift + bank.at(idx[i]!, offA);
    positions[base + 2] = s.z + s.nz * offA;
    positions[base + 3] = s.x + s.nx * offB;
    positions[base + 4] = s.y + lift + bank.at(idx[i]!, offB);
    positions[base + 5] = s.z + s.nz * offB;
    normals[base + 1] = 1;
    normals[base + 4] = 1;
    uvs[i * 4] = i;
    uvs[i * 4 + 1] = 0;
    uvs[i * 4 + 2] = i;
    uvs[i * 4 + 3] = 1;
    if (colors && altColors) {
      const c = altColors[Math.floor(i / 2) % altColors.length]!;
      colors[base] = colors[base + 3] = c.r;
      colors[base + 1] = colors[base + 4] = c.g;
      colors[base + 2] = colors[base + 5] = c.b;
    }
  }
  const indices = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    const o = i * 6;
    if (skip?.(i)) {
      // 끊긴 도로: 퇴화 삼각형 (보이지도, 밟히지도 않음)
      indices[o] = indices[o + 1] = indices[o + 2] = indices[o + 3] = indices[o + 4] = indices[o + 5] = a;
      continue;
    }
    // 위에서 봤을 때 반시계(CCW) 가 위쪽을 향하도록
    indices[o] = a;
    indices[o + 1] = b;
    indices[o + 2] = a + 1;
    indices[o + 3] = a + 1;
    indices[o + 4] = b;
    indices[o + 5] = b + 1;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  if (colors) geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return { geometry, collider: { vertices: positions, indices } };
}

/** 도로 가장자리(offA, 도로 높이)에서 바깥(offB, 바닥 높이)으로 내려가는 비탈 띠 */
function buildSlope(path: TrackPath, idx: number[], offA: number, offB: number, groundY: number, color: Color, bank: Banking, skip: (i: number) => boolean): BufferGeometry {
  const n = idx.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const colors = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  for (let i = 0; i < n; i++) {
    const s = path.samples[idx[i]!]!;
    const base = i * 6;
    // 다리 구간은 비탈을 바닥 높이로 눌러 보이지 않게 한다
    const bridge = skip(i);
    positions[base] = s.x + s.nx * offA;
    positions[base + 1] = bridge ? groundY - 0.06 : s.y - 0.05 + bank.at(idx[i]!, offA);
    positions[base + 2] = s.z + s.nz * offA;
    positions[base + 3] = s.x + s.nx * offB;
    positions[base + 4] = groundY - 0.05;
    positions[base + 5] = s.z + s.nz * offB;
    normals[base + 1] = 1;
    normals[base + 4] = 1;
    for (let k = 0; k < 2; k++) {
      colors[base + k * 3] = color.r;
      colors[base + k * 3 + 1] = color.g;
      colors[base + k * 3 + 2] = color.b;
    }
  }
  const indices = new Uint32Array(n * 6);
  const outward = offA > 0; // 왼쪽 비탈이면 정점 순서를 뒤집어 위를 보게
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    const o = i * 6;
    if (outward) {
      indices[o] = a;
      indices[o + 1] = a + 1;
      indices[o + 2] = b;
      indices[o + 3] = a + 1;
      indices[o + 4] = b + 1;
      indices[o + 5] = b;
    } else {
      indices[o] = a;
      indices[o + 1] = b;
      indices[o + 2] = a + 1;
      indices[o + 3] = a + 1;
      indices[o + 4] = b;
      indices[o + 5] = b + 1;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(indices, 1));
  return geometry;
}

/** 점프대 쐐기: dist 에서 시작해 length 만큼 올라간다 */
function buildRamp(path: TrackPath, dist: number, halfW: number, length: number, height: number): BufferGeometry {
  const segs = 6;
  const pose = { x: 0, y: 0, z: 0, heading: 0 };
  const positions: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    path.poseAt(dist + t * length, pose);
    const nx = Math.cos(pose.heading);
    const nz = -Math.sin(pose.heading);
    const h = pose.y + ROAD_LIFT + 0.02 + height * t;
    positions.push(pose.x + nx * halfW, h, pose.z + nz * halfW, pose.x - nx * halfW, h, pose.z - nz * halfW);
  }
  // 뒷면(수직) 두 점
  const topL = positions.slice(-6, -3);
  const topR = positions.slice(-3);
  positions.push(topL[0]!, pose.y, topL[2]!, topR[0]!, pose.y, topR[2]!);
  const indices: number[] = [];
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 2;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const t = segs * 2;
  const bb = t + 2;
  indices.push(t, t + 1, bb, t + 1, bb + 1, bb);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** 양쪽 벽의 안쪽 면 수직 띠 (콜라이더 전용) */
/** 벽 없는 구간(절벽·지름길 입구)인지 */
export function wallGapAt(data: TrackData, path: TrackPath, dist: number, side: number): boolean {
  const f = dist / path.totalLength;
  for (const g of data.wallGaps ?? []) if ((g.side === 0 || g.side === side) && f >= g.from && f <= g.to) return true;
  for (const sc of data.shortcuts ?? []) if (sc.side === side && f >= sc.from - 0.01 && f <= sc.to + 0.01) return true;
  return false;
}

function buildWallCollider(path: TrackPath, idx: number[], off: number, height: number, gap: (i: number, side: number) => boolean, bank: Banking): ColliderMesh {
  const n = idx.length;
  const vertices = new Float32Array(2 * n * 2 * 3);
  const indices = new Uint32Array(2 * n * 6);
  for (let side = 0; side < 2; side++) {
    const sgn = side === 0 ? 1 : -1;
    const vBase = side * n * 2;
    for (let i = 0; i < n; i++) {
      const s = path.samples[idx[i]!]!;
      const v = (vBase + i * 2) * 3;
      const x = s.x + s.nx * off * sgn;
      const z = s.z + s.nz * off * sgn;
      const by = bank.at(idx[i]!, off * sgn);
      vertices[v] = x;
      vertices[v + 1] = s.y - 0.5 + by;
      vertices[v + 2] = z;
      vertices[v + 3] = x;
      vertices[v + 4] = s.y + height + by;
      vertices[v + 5] = z;
    }
    for (let i = 0; i < n; i++) {
      const a = vBase + i * 2;
      const b = vBase + ((i + 1) % n) * 2;
      const o = (side * n + i) * 6;
      if (gap(i, sgn)) {
        // 퇴화 삼각형 (충돌 없음)
        indices[o] = indices[o + 1] = indices[o + 2] = indices[o + 3] = indices[o + 4] = indices[o + 5] = a;
        continue;
      }
      indices[o] = a;
      indices[o + 1] = a + 1;
      indices[o + 2] = b;
      indices[o + 3] = b;
      indices[o + 4] = a + 1;
      indices[o + 5] = b + 1;
    }
  }
  return { vertices, indices };
}

/** 진행 비율 범위에 해당하는 지오메트리 샘플 인덱스 */
function rangeIdx(path: TrackPath, idx: number[], from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < idx.length; i++) {
    const f = path.samples[idx[i]!]!.dist / path.totalLength;
    if (f >= from && f <= to) out.push(idx[i]!);
  }
  return out;
}

/** 열린(닫히지 않은) 띠: 구간 오버레이용 */
function buildOpenStrip(path: TrackPath, sub: number[], offA: number, offB: number, lift: number, color: Color, bank: Banking, stripes = false): BufferGeometry | null {
  const n = sub.length;
  if (n < 2) return null;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const colors = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const alt = color.clone().lerp(new Color('#ffffff'), 0.35);
  for (let i = 0; i < n; i++) {
    const s = path.samples[sub[i]!]!;
    const base = i * 6;
    positions[base] = s.x + s.nx * offA;
    positions[base + 1] = s.y + lift + bank.at(sub[i]!, offA);
    positions[base + 2] = s.z + s.nz * offA;
    positions[base + 3] = s.x + s.nx * offB;
    positions[base + 4] = s.y + lift + bank.at(sub[i]!, offB);
    positions[base + 5] = s.z + s.nz * offB;
    normals[base + 1] = 1;
    normals[base + 4] = 1;
    const c = stripes && i % 2 === 1 ? alt : color;
    colors[base] = colors[base + 3] = c.r;
    colors[base + 1] = colors[base + 4] = c.g;
    colors[base + 2] = colors[base + 5] = c.b;
  }
  const indices = new Uint32Array((n - 1) * 6);
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = (i + 1) * 2;
    const o = i * 6;
    indices[o] = a;
    indices[o + 1] = b;
    indices[o + 2] = a + 1;
    indices[o + 3] = a + 1;
    indices[o + 4] = b;
    indices[o + 5] = b + 1;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(positions, 3));
  g.setAttribute('normal', new BufferAttribute(normals, 3));
  g.setAttribute('color', new BufferAttribute(colors, 3));
  g.setAttribute('uv', new BufferAttribute(uvs, 2));
  g.setIndex(new BufferAttribute(indices, 1));
  return g;
}

function addStaticHazards(group: Group, data: TrackData, path: TrackPath, idx: number[], halfW: number, shadows: boolean, bank: Banking): void {
  const overlays: BufferGeometry[] = [];
  const push = (g: BufferGeometry | null): void => {
    if (g) overlays.push(g);
  };
  // 지름길 흙길 (도로 옆 바깥)
  for (const sc of data.shortcuts ?? []) {
    const sub = rangeIdx(path, idx, sc.from, sc.to);
    const a = sc.side * (sc.offset - sc.width / 2);
    const b = sc.side * (sc.offset + sc.width / 2);
    push(buildOpenStrip(path, sub, Math.min(a, b), Math.max(a, b), ROAD_LIFT + 0.01, new Color('#c9a87a'), bank));
    // 도로와 이어지는 연결부
    push(buildOpenStrip(path, sub, sc.side > 0 ? halfW : Math.min(a, b), sc.side > 0 ? Math.max(a, b) : -halfW, ROAD_LIFT + 0.005, new Color('#d4b48c'), bank));
  }
  for (const ice of data.ice ?? []) push(buildOpenStrip(path, rangeIdx(path, idx, ice.from, ice.to), -halfW, halfW, ROAD_LIFT + 0.04, new Color('#cfeeff'), bank));
  for (const cv of data.conveyors ?? []) {
    const side = cv.side ?? 0;
    const a = side === 0 ? -halfW : side > 0 ? 0.5 : -halfW;
    const b = side === 0 ? halfW : side > 0 ? halfW : -0.5;
    push(buildOpenStrip(path, rangeIdx(path, idx, cv.from, cv.to), a, b, ROAD_LIFT + 0.04, new Color(cv.speed >= 0 ? '#8fd6a9' : '#f09a9a'), bank, true));
  }
  for (const gf of data.gravityFlip ?? []) push(buildOpenStrip(path, rangeIdx(path, idx, gf.from, gf.to), -halfW, halfW, ROAD_LIFT + 0.04, new Color('#d9b8ff'), bank, true));
  if (overlays.length) {
    const mesh = new Mesh(mergeGeometries(overlays), new MeshToonMaterial({ vertexColors: true }));
    mesh.receiveShadow = shadows;
    group.add(mesh);
  }
  // 웅덩이: 납작한 원판 (Instanced)
  const puddles = data.puddles ?? [];
  if (puddles.length) {
    const geom = new CylinderGeometry(1, 1, 0.08, 18);
    const puddleColor = data.colors.puddle ?? '#6b3f2a';
    const mesh = new InstancedMesh(geom, new MeshToonMaterial({ color: puddleColor, ...(data.colors.puddle ? { emissive: new Color(puddleColor), emissiveIntensity: 0.5 } : {}) }), puddles.length);
    const d = new Object3D();
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    puddles.forEach((pd, i) => {
      path.poseAt(pd.at * path.totalLength, pose);
      const nx = Math.cos(pose.heading);
      const nz = -Math.sin(pose.heading);
      d.position.set(pose.x + nx * pd.lateral, pose.y + ROAD_LIFT + 0.05, pose.z + nz * pd.lateral);
      d.scale.set(pd.radius, 1, pd.radius);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
    });
    group.add(mesh);
  }
  // 지붕: 구간마다 아치(기둥 2 + 상판) 몇 개
  const roofs = data.roofs ?? [];
  if (roofs.length) {
    const arches: Array<{ x: number; y: number; z: number; heading: number }> = [];
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    for (const r of roofs) {
      const len = (r.to - r.from) * path.totalLength;
      const count = Math.max(2, Math.round(len / 10));
      for (let i = 0; i <= count; i++) {
        path.poseAt((r.from + ((r.to - r.from) * i) / count) * path.totalLength, pose);
        arches.push({ ...pose });
      }
    }
    const postGeom = new BoxGeometry(0.6, 5, 0.6);
    postGeom.translate(0, 2.5, 0);
    const topGeom = new BoxGeometry(halfW * 2 + 3, 0.5, 2.2);
    topGeom.translate(0, 5.2, 0);
    const posts = new InstancedMesh(postGeom, new MeshToonMaterial({ color: data.colors.wall }), arches.length * 2);
    const tops = new InstancedMesh(topGeom, new MeshToonMaterial({ color: data.colors.curbA }), arches.length);
    const d = new Object3D();
    arches.forEach((a, i) => {
      const nx = Math.cos(a.heading);
      const nz = -Math.sin(a.heading);
      for (const side of [1, -1]) {
        d.position.set(a.x + nx * side * (halfW + 1.2), a.y, a.z + nz * side * (halfW + 1.2));
        d.rotation.set(0, a.heading, 0);
        d.updateMatrix();
        posts.setMatrixAt(i * 2 + (side > 0 ? 0 : 1), d.matrix);
      }
      d.position.set(a.x, a.y, a.z);
      d.rotation.set(0, a.heading, 0);
      d.updateMatrix();
      tops.setMatrixAt(i, d.matrix);
    });
    posts.castShadow = tops.castShadow = shadows;
    group.add(posts, tops);
  }
}

function mergeGeometries(geoms: BufferGeometry[]): BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const g of geoms) {
    vCount += g.getAttribute('position').count;
    iCount += g.getIndex()!.count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const col = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const ind = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const g of geoms) {
    const p = g.getAttribute('position');
    const c = g.getAttribute('color');
    const nn = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    const ix = g.getIndex()!;
    pos.set(p.array as Float32Array, vo * 3);
    nor.set(nn.array as Float32Array, vo * 3);
    uv.set(u.array as Float32Array, vo * 2);
    if (c) col.set(c.array as Float32Array, vo * 3);
    for (let i = 0; i < ix.count; i++) ind[io + i] = ix.getX(i) + vo;
    vo += p.count;
    io += ix.count;
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(pos, 3));
  out.setAttribute('normal', new BufferAttribute(nor, 3));
  out.setAttribute('color', new BufferAttribute(col, 3));
  out.setAttribute('uv', new BufferAttribute(uv, 2));
  out.setIndex(new BufferAttribute(ind, 1));
  return out;
}

function makeCheckerTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 4;
  const ctx = c.getContext('2d')!;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#3b2f3f' : '#fff6ea';
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const tex = new CanvasTexture(c);
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestFilter;
  return tex;
}


function addProps(group: Group, data: TrackData, path: TrackPath, halfW: number, opts: { shadows: boolean; propDensity: number }): void {
  const rand = mulberry32(hashString(data.id));
  const treeCount = Math.round(70 * opts.propDensity);
  const flowerCount = Math.round(160 * opts.propDensity);

  // 트랙 경계 상자
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of path.samples) {
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z);
    maxZ = Math.max(maxZ, s.z);
  }
  const pad = 60;

  const place = (count: number, minClear: number, maxTries: number): Array<{ x: number; z: number; r: number }> => {
    const out: Array<{ x: number; z: number; r: number }> = [];
    let tries = 0;
    while (out.length < count && tries < maxTries) {
      tries++;
      const x = minX - pad + rand() * (maxX - minX + pad * 2);
      const z = minZ - pad + rand() * (maxZ - minZ + pad * 2);
      const i = path.nearestIndex(x, z);
      const s = path.samples[i]!;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < halfW + minClear) continue;
      out.push({ x, z, r: rand() });
    }
    return out;
  };

  const dummy = new Object3D();

  // 나무: 줄기 + 둥근 잎
  const trees = place(treeCount, 5, treeCount * 20);
  const trunkGeom = new CylinderGeometry(0.35, 0.45, 2.2, 7);
  trunkGeom.translate(0, 1.1, 0);
  const canopyGeom = new SphereGeometry(2.2, 10, 8);
  canopyGeom.scale(1, 0.85, 1);
  canopyGeom.translate(0, 3.4, 0);
  const trunks = new InstancedMesh(trunkGeom, new MeshToonMaterial({ color: data.props?.trunk ?? '#b07a4f' }), Math.max(1, trees.length));
  const canopies = new InstancedMesh(canopyGeom, new MeshToonMaterial({ color: data.props?.canopy ?? '#79c46f' }), Math.max(1, trees.length));
  trees.forEach((t, i) => {
    const sc = 0.8 + t.r * 0.7;
    dummy.position.set(t.x, data.groundY, t.z);
    dummy.rotation.set(0, t.r * Math.PI * 2, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    canopies.setMatrixAt(i, dummy.matrix);
  });
  trunks.count = trees.length;
  canopies.count = trees.length;
  trunks.castShadow = canopies.castShadow = opts.shadows;
  group.add(trunks, canopies);

  // 꽃·돌: 작은 파스텔 구
  const flowers = place(flowerCount, 1.5, flowerCount * 10);
  const flowerGeom = new ConeGeometry(0.35, 0.5, 6);
  flowerGeom.translate(0, 0.25, 0);
  const flowerMesh = new InstancedMesh(flowerGeom, new MeshToonMaterial({ vertexColors: false, color: '#ffffff' }), Math.max(1, flowers.length));
  const palette = (data.props?.flowers ?? ['#ff8aa6', '#ffd166', '#a9dcf5', '#fff6ea']).map((c) => new Color(c));
  flowers.forEach((f, i) => {
    dummy.position.set(f.x, data.groundY, f.z);
    dummy.rotation.set(0, f.r * 6, 0);
    dummy.scale.setScalar(0.7 + f.r * 0.8);
    dummy.updateMatrix();
    flowerMesh.setMatrixAt(i, dummy.matrix);
    flowerMesh.setColorAt(i, palette[Math.floor(f.r * palette.length) % palette.length]!);
  });
  flowerMesh.count = flowers.length;
  group.add(flowerMesh);
}

