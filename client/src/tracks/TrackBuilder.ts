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

  // --- 바닥(잔디) ---
  const ground = new Mesh(new PlaneGeometry(700, 700), new MeshToonMaterial({ color: data.colors.ground }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = data.groundY;
  ground.receiveShadow = opts.shadows;
  group.add(ground);

  // --- 도로 리본 ---
  const road = buildRibbon(path, idx, -halfW, halfW, ROAD_LIFT, null);
  const roadMesh = new Mesh(road.geometry, new MeshToonMaterial({ color: data.colors.road }));
  roadMesh.receiveShadow = opts.shadows;
  group.add(roadMesh);

  // --- 갓길(경사면): 도로가 바닥보다 높은 곳은 흙 비탈로 내려온다 ---
  const elevated = path.samples.some((s) => Math.abs(s.y - data.groundY) > 0.3);
  if (elevated) {
    const slopeColor = new Color(data.colors.ground).lerp(new Color(data.colors.road), 0.35);
    const shL = buildSlope(path, idx, halfW + WALL_OFFSET + 0.3, halfW + 9, data.groundY, slopeColor);
    const shR = buildSlope(path, idx, -(halfW + WALL_OFFSET + 0.3), -(halfW + 9), data.groundY, slopeColor);
    const shMesh = new Mesh(mergeGeometries([shL, shR]), new MeshToonMaterial({ vertexColors: true }));
    shMesh.receiveShadow = opts.shadows;
    group.add(shMesh);
  }

  // --- 연석 (양쪽, 번갈아 색) ---
  const curbColors = [new Color(data.colors.curbA), new Color(data.colors.curbB)];
  const curbL = buildRibbon(path, idx, halfW - CURB_WIDTH, halfW + 0.15, ROAD_LIFT + 0.03, curbColors);
  const curbR = buildRibbon(path, idx, -halfW - 0.15, -halfW + CURB_WIDTH, ROAD_LIFT + 0.03, curbColors);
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
    for (const side of [1, -1]) {
      const off = side * (halfW + WALL_OFFSET);
      for (let i = 0; i < n; i++) {
        const a = path.samples[idx[i]!]!;
        const b = path.samples[idx[(i + 1) % n]!]!;
        const ax = a.x + a.nx * off;
        const az = a.z + a.nz * off;
        const bx = b.x + b.nx * off;
        const bz = b.z + b.nz * off;
        const len = Math.hypot(bx - ax, bz - az);
        pos.set((ax + bx) / 2, (a.y + b.y) / 2, (az + bz) / 2);
        // 상자의 x축이 구간 방향(sin φ, cos φ)을 향하도록: θ = φ − π/2
        quat.setFromAxisAngle(up, Math.atan2(bx - ax, bz - az) - Math.PI / 2);
        scale.set(len * 1.04, 1, 1);
        m.compose(pos, quat, scale);
        wallMesh.setMatrixAt(k++, m);
      }
    }
    wallMesh.instanceMatrix.needsUpdate = true;
    group.add(wallMesh);
    walls = buildWallCollider(path, idx, halfW + WALL_OFFSET - WALL_THICKNESS / 2, data.wallHeight);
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

  // --- 소품: 나무·꽃 (Instanced) ---
  addProps(group, data, path, halfW, opts);

  return { group, road: road.collider, walls, stride };
}

interface Ribbon {
  geometry: BufferGeometry;
  collider: ColliderMesh;
}

/** 중심선 기준 [offA, offB] (왼쪽 +) 범위의 띠 지오메트리 */
function buildRibbon(path: TrackPath, idx: number[], offA: number, offB: number, lift: number, altColors: Color[] | null): Ribbon {
  const n = idx.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const colors = altColors ? new Float32Array(n * 2 * 3) : null;
  for (let i = 0; i < n; i++) {
    const s = path.samples[idx[i]!]!;
    const base = i * 6;
    positions[base] = s.x + s.nx * offA;
    positions[base + 1] = s.y + lift;
    positions[base + 2] = s.z + s.nz * offA;
    positions[base + 3] = s.x + s.nx * offB;
    positions[base + 4] = s.y + lift;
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
function buildSlope(path: TrackPath, idx: number[], offA: number, offB: number, groundY: number, color: Color): BufferGeometry {
  const n = idx.length;
  const positions = new Float32Array(n * 2 * 3);
  const normals = new Float32Array(n * 2 * 3);
  const colors = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  for (let i = 0; i < n; i++) {
    const s = path.samples[idx[i]!]!;
    const base = i * 6;
    positions[base] = s.x + s.nx * offA;
    positions[base + 1] = s.y - 0.05;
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
function buildWallCollider(path: TrackPath, idx: number[], off: number, height: number): ColliderMesh {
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
      vertices[v] = x;
      vertices[v + 1] = s.y - 0.5;
      vertices[v + 2] = z;
      vertices[v + 3] = x;
      vertices[v + 4] = s.y + height;
      vertices[v + 5] = z;
    }
    for (let i = 0; i < n; i++) {
      const a = vBase + i * 2;
      const b = vBase + ((i + 1) % n) * 2;
      const o = (side * n + i) * 6;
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

/** 결정적 난수 (트랙마다 같은 배치) */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
