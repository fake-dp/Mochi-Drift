import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshToonMaterial,
  OctahedronGeometry,
  Object3D,
  Points,
  PointsMaterial,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrackData, TrackPath, TrackTheme } from '@shared/track';
import type { Banking } from './TrackBuilder';
import { hashString, mulberry32 } from './random';

interface Placed {
  x: number;
  y: number;
  z: number;
  r: number;
  rot: number;
  scale: number;
}

type Anim = 'bob' | 'spin' | 'blade' | 'rise' | 'drift' | 'beam';

interface Animated {
  mesh: InstancedMesh;
  kind: Anim;
  base: Placed[];
  speed: number;
  amp: number;
}

interface AmbientSpec {
  color: string;
  size: number;
  /** 낙하 속도 (음수면 떠오름) */
  fall: number;
  wind: number;
  count: number;
}

const AMBIENT: Partial<Record<TrackTheme, AmbientSpec>> = {
  field: { color: '#ffb3c6', size: 0.35, fall: 1.2, wind: 1.5, count: 120 },
  farm: { color: '#fff1b8', size: 0.3, fall: 0.8, wind: 1.2, count: 100 },
  'flower-hill': { color: '#ff8aa6', size: 0.4, fall: 1.0, wind: 2.0, count: 140 },
  snow: { color: '#ffffff', size: 0.45, fall: 2.2, wind: 1.0, count: 220 },
  toyroom: { color: '#ffd166', size: 0.35, fall: 1.5, wind: 0.6, count: 110 },
  storm: { color: '#cfe3ff', size: 0.25, fall: 14, wind: 6, count: 260 },
  rainbow: { color: '#fff6ea', size: 0.4, fall: 0.4, wind: 0.3, count: 160 },
  harbor: { color: '#d6f4ff', size: 0.3, fall: -0.8, wind: 0.8, count: 90 },
  volcano: { color: '#ffa94d', size: 0.3, fall: -2.0, wind: 1.5, count: 160 },
  sky: { color: '#ffffff', size: 0.5, fall: 0.3, wind: 2.5, count: 120 },
  cave: { color: '#9fe8ff', size: 0.35, fall: 0.5, wind: 0.2, count: 140 },
};

/**
 * 트랙 장식 (기획서 §9 "소품"): 출발 게이트·관중석·풍선·가로등 + 테마별 랜드마크 + 앰비언트 파티클.
 * - 종류마다 InstancedMesh 1개 (드로우콜 테마당 8~12)
 * - 움직이는 것(관중·풍선·풍차 날개·구름·별·연기·배)은 update 에서 행렬만 갱신
 */
export class Decor {
  readonly group = new Group();
  private readonly animated: Animated[] = [];
  private readonly dummy = new Object3D();
  private readonly rand: () => number;
  private points: Points | null = null;
  private pointPos: Float32Array | null = null;
  private ambient: AmbientSpec | null = null;
  private readonly pose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };

  constructor(
    private readonly data: TrackData,
    private readonly path: TrackPath,
    private readonly halfW: number,
    private readonly opts: { shadows: boolean; density: number },
    private readonly bank: Banking,
  ) {
    this.group.name = 'decor';
    this.rand = mulberry32(hashString(`${data.id}:decor`));
    for (const s of path.samples) {
      this.bounds.minX = Math.min(this.bounds.minX, s.x);
      this.bounds.maxX = Math.max(this.bounds.maxX, s.x);
      this.bounds.minZ = Math.min(this.bounds.minZ, s.z);
      this.bounds.maxZ = Math.max(this.bounds.maxZ, s.z);
    }
    const d = data.decor ?? {};
    this.addStartGate();
    if (d.crowd !== false) this.addStands();
    if (d.balloons !== false) this.addBalloons();
    const night = data.theme === 'toyroom' || data.theme === 'harbor';
    if (d.lamps ?? night) this.addLamps();
    this.addLandmarks(data.theme);
    this.addAmbient(data.theme);
  }

  // ---------------------------------------------------------------- 배치 도우미

  /** 트랙에서 [minClear, maxClear] m 떨어진 임의 지점들 (결정적) */
  private place(count: number, minClear: number, maxClear: number): Placed[] {
    const out: Placed[] = [];
    const b = this.bounds;
    const pad = maxClear + 5;
    let tries = 0;
    const n = Math.round(count * this.opts.density);
    while (out.length < n && tries < n * 40) {
      tries++;
      const x = b.minX - pad + this.rand() * (b.maxX - b.minX + pad * 2);
      const z = b.minZ - pad + this.rand() * (b.maxZ - b.minZ + pad * 2);
      const i = this.path.nearestIndex(x, z);
      const s = this.path.samples[i]!;
      const dist = Math.hypot(s.x - x, s.z - z) - this.halfW;
      if (dist < minClear || dist > maxClear) continue;
      if (out.some((o) => Math.hypot(o.x - x, o.z - z) < 6)) continue;
      out.push({ x, y: this.data.groundY, z, r: this.rand(), rot: this.rand() * Math.PI * 2, scale: 1 });
    }
    return out;
  }

  private instanced(geom: BufferGeometry, color: string, items: Placed[], extra?: { emissive?: string; opacity?: number; colors?: string[] }): InstancedMesh | null {
    if (items.length === 0) return null;
    const mat = new MeshToonMaterial({
      color,
      ...(extra?.emissive ? { emissive: new Color(extra.emissive), emissiveIntensity: 0.7 } : {}),
      ...(extra?.opacity !== undefined ? { transparent: true, opacity: extra.opacity, depthWrite: false } : {}),
    });
    const mesh = new InstancedMesh(geom, mat, items.length);
    const palette = extra?.colors?.map((c) => new Color(c));
    items.forEach((p, i) => {
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(0, p.rot, 0);
      this.dummy.scale.setScalar(p.scale);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      if (palette) mesh.setColorAt(i, palette[Math.floor(p.r * palette.length) % palette.length]!);
    });
    mesh.castShadow = this.opts.shadows;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  private animate(mesh: InstancedMesh | null, kind: Anim, base: Placed[], speed: number, amp: number): void {
    if (mesh) this.animated.push({ mesh, kind, base, speed, amp });
  }

  /** 트랙 진행 거리·좌우 거리 → 월드 좌표 (뱅킹 반영) */
  private at(dist: number, lateral: number): Placed {
    this.path.poseAt(dist, this.pose);
    const nx = Math.cos(this.pose.heading);
    const nz = -Math.sin(this.pose.heading);
    const si = this.path.indexAtDist(dist);
    return { x: this.pose.x + nx * lateral, y: this.pose.y + this.bank.at(si, lateral), z: this.pose.z + nz * lateral, r: this.rand(), rot: this.pose.heading, scale: 1 };
  }

  // ---------------------------------------------------------------- 공통 장식

  /** 출발 게이트: 기둥 둘 + 현수막 */
  private addStartGate(): void {
    const w = this.halfW * 2 + 4;
    const post = new BoxGeometry(0.7, 7, 0.7);
    post.translate(0, 3.5, 0);
    const l = post.clone().translate(w / 2, 0, 0);
    const r = post.clone().translate(-w / 2, 0, 0);
    const banner = new BoxGeometry(w + 0.7, 1.6, 0.4);
    banner.translate(0, 6.4, 0);
    const flagsGeom: BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const f = new ConeGeometry(0.35, 0.9, 3);
      f.rotateX(Math.PI);
      f.translate(-w / 2 + (w * (i + 0.5)) / 7, 5.1, 0.3);
      flagsGeom.push(f);
    }
    const posts = new Mesh(mergeGeometries([l, r], false), new MeshToonMaterial({ color: this.data.colors.wall }));
    const sign = new Mesh(banner, new MeshToonMaterial({ color: this.data.colors.curbA }));
    const flags = new Mesh(mergeGeometries(flagsGeom, false), new MeshToonMaterial({ color: this.data.colors.curbB }));
    const gate = new Group();
    gate.add(posts, sign, flags);
    const p = this.at(0, 0);
    gate.position.set(p.x, p.y, p.z);
    gate.rotation.y = p.rot;
    posts.castShadow = sign.castShadow = this.opts.shadows;
    this.group.add(gate);
  }

  /** 관중석: 출발선 앞 양쪽에 계단 + 응원하는 동글이들 (까딱까딱) */
  private addStands(): void {
    const L = this.path.totalLength;
    const spots = [L * 0.03, L * 0.52];
    const standGeom: BufferGeometry[] = [];
    const crowd: Placed[] = [];
    for (const dist of spots) {
      for (const side of [1, -1]) {
        for (let row = 0; row < 3; row++) {
          const lat = side * (this.halfW + 3.2 + row * 1.6);
          for (let k = -3; k <= 3; k++) {
            const p = this.at(dist + k * 2.4, lat);
            const step = new BoxGeometry(2.3, 0.9 + row * 0.8, 1.5);
            step.translate(0, (0.9 + row * 0.8) / 2, 0);
            step.rotateY(p.rot);
            step.translate(p.x, this.data.groundY, p.z);
            standGeom.push(step);
            if (this.rand() < 0.85) crowd.push({ x: p.x, y: this.data.groundY + 0.9 + row * 0.8 + 0.45, z: p.z, r: this.rand(), rot: p.rot, scale: 0.8 + this.rand() * 0.3 });
          }
        }
      }
    }
    const stands = new Mesh(mergeGeometries(standGeom, false), new MeshToonMaterial({ color: new Color(this.data.colors.wall).lerp(new Color('#ffffff'), 0.2) }));
    stands.castShadow = stands.receiveShadow = this.opts.shadows;
    this.group.add(stands);
    const fan = new SphereGeometry(0.45, 10, 8);
    fan.scale(1, 0.9, 1);
    const mesh = this.instanced(fan, '#ffffff', crowd, { colors: ['#fff1d6', '#ffd1dc', '#cfe8ff', '#d9f3c9', '#f3d9ff', '#ffe4b3'] });
    this.animate(mesh, 'bob', crowd, 6, 0.25);
  }

  /** 풍선: 출발선 근처 하늘에 둥실 */
  private addBalloons(): void {
    const L = this.path.totalLength;
    const items: Placed[] = [];
    for (let i = 0; i < 14; i++) {
      const p = this.at(L * (i < 7 ? 0.02 + i * 0.012 : 0.5 + (i - 7) * 0.012), (i % 2 ? 1 : -1) * (this.halfW + 2 + this.rand() * 6));
      items.push({ ...p, y: p.y + 5 + this.rand() * 3, scale: 0.9 + this.rand() * 0.5 });
    }
    const balloon = new SphereGeometry(0.7, 12, 10);
    balloon.scale(1, 1.2, 1);
    const knot = new ConeGeometry(0.12, 0.3, 6);
    knot.rotateX(Math.PI);
    knot.translate(0, -0.9, 0);
    const string = new CylinderGeometry(0.02, 0.02, 3, 4);
    string.translate(0, -2.5, 0);
    const geom = mergeGeometries([balloon, knot, string], false);
    const mesh = this.instanced(geom, '#ffffff', items, { colors: ['#ff8aa6', '#ffd166', '#a9dcf5', '#c9a7ff', '#9fd39a'] });
    this.animate(mesh, 'bob', items, 1.2, 0.5);
  }

  /** 가로등 (밤 테마): 기둥 + 빛나는 등 */
  private addLamps(): void {
    const L = this.path.totalLength;
    const n = Math.max(4, Math.round(L / 28));
    const items: Placed[] = [];
    for (let i = 0; i < n; i++) items.push(this.at((L * i) / n, (i % 2 ? 1 : -1) * (this.halfW + 1.9)));
    const pole = new CylinderGeometry(0.12, 0.16, 4.6, 6);
    pole.translate(0, 2.3, 0);
    const arm = new BoxGeometry(0.16, 0.16, 1.4);
    arm.translate(0, 4.6, 0.6);
    const base = mergeGeometries([pole, arm], false);
    this.instanced(base, this.data.colors.wall, items);
    const lamp = new SphereGeometry(0.38, 10, 8);
    lamp.translate(0, 4.5, 1.2);
    const lamps = items.map((p) => ({ ...p, rot: p.rot + (p.x !== undefined ? 0 : 0) }));
    // 등은 도로 쪽(안쪽)을 향한다: 왼쪽 기둥은 -X(법선 반대), 오른쪽은 +X 방향으로 팔을 돌린다
    lamps.forEach((p, i) => (p.rot = items[i]!.rot + (i % 2 ? -Math.PI / 2 : Math.PI / 2)));
    items.forEach((p, i) => (p.rot = lamps[i]!.rot));
    this.instanced(lamp, '#fff3a0', items, { emissive: '#ffe066' });
  }

  // ---------------------------------------------------------------- 테마 랜드마크

  private addLandmarks(theme: TrackTheme): void {
    switch (theme) {
      case 'field':
      case 'farm':
        this.windmills(theme === 'farm' ? 4 : 2);
        this.hayBales(theme === 'farm' ? 18 : 8);
        if (theme === 'farm') this.beehives(10);
        break;
      case 'flower-hill':
        this.giantTulips(18);
        this.butterflies(12);
        break;
      case 'factory':
        this.chimneys(6);
        this.gears(6);
        break;
      case 'snow':
        this.snowmen(10);
        this.pines(32);
        break;
      case 'toyroom':
        this.toyBlocks(16);
        this.toyBalls(8);
        this.rings(5);
        break;
      case 'storm':
        this.clouds(18);
        break;
      case 'rainbow':
        this.stars(26);
        this.planets(5);
        this.rainbowArch();
        break;
      case 'harbor':
        this.lighthouse();
        this.boats(7);
        this.crates(14);
        break;
      case 'volcano':
        this.volcanoes(2);
        this.rocks(22);
        this.lavaPools(8);
        break;
      case 'sky':
        this.islands(14);
        this.clouds(20);
        this.balloonsFar(10);
        break;
      case 'cave':
        this.crystals(26);
        this.stalagmites(18);
        this.glowShrooms(16);
        break;
      default:
        break;
    }
  }

  private volcanoes(n: number): void {
    const items = this.place(n, 30, 80).map((p) => ({ ...p, scale: 2.5 + p.r * 1.5 }));
    const cone = new ConeGeometry(9, 14, 10);
    cone.translate(0, 7, 0);
    const crater = new CylinderGeometry(2.6, 2.6, 1.2, 10);
    crater.translate(0, 13.6, 0);
    this.instanced(cone, '#6b4a4a', items);
    this.instanced(crater, '#ff7a1a', items, { emissive: '#ff4d1a' });
    const puffs: Placed[] = [];
    for (const c of items) for (let k = 0; k < 4; k++) puffs.push({ ...c, y: c.y + 14 * c.scale + k * 2, r: this.rand(), scale: c.scale * (0.8 + k * 0.3) });
    const puff = new SphereGeometry(1.0, 8, 6);
    const mesh = this.instanced(puff, '#5a4a52', puffs, { opacity: 0.75 });
    this.animate(mesh, 'rise', puffs, 0.9, 9);
  }

  private rocks(n: number): void {
    const items = this.place(n, 2.5, 30).map((p) => ({ ...p, scale: 0.8 + p.r * 1.6 }));
    const rock = new OctahedronGeometry(1, 1);
    rock.scale(1.2, 0.8, 1);
    rock.translate(0, 0.6, 0);
    this.instanced(rock, '#5f4b4b', items);
  }

  private lavaPools(n: number): void {
    const items = this.place(n, 3, 26).map((p) => ({ ...p, y: this.data.groundY + 0.05, scale: 1.5 + p.r * 2 }));
    const pool = new CylinderGeometry(1, 1.1, 0.1, 14);
    this.instanced(pool, '#ff7a1a', items, { emissive: '#ff3d00' });
  }

  private islands(n: number): void {
    const items = this.place(n, 6, 70).map((p) => ({ ...p, y: this.data.groundY + 10 + p.r * 24, scale: 2 + p.r * 3 }));
    const top = new CylinderGeometry(1.0, 0.8, 0.5, 10);
    top.translate(0, -0.25, 0);
    const rockPart = new ConeGeometry(0.85, 2.2, 8);
    rockPart.rotateX(Math.PI);
    rockPart.translate(0, -1.6, 0);
    this.instanced(top, '#9fd39a', items);
    this.instanced(rockPart, '#8a7a6a', items);
    const trees: Placed[] = items.filter((p) => p.r > 0.4).map((p) => ({ ...p, y: p.y + 0.1 }));
    const tree = mergeGeometries([new CylinderGeometry(0.12, 0.14, 0.9, 5).translate(0, 0.45, 0), new SphereGeometry(0.7, 8, 6).translate(0, 1.3, 0)], false);
    const mesh = this.instanced(tree, '#79c46f', trees);
    this.animate(mesh, 'bob', trees, 0.6, 0.2);
  }

  private balloonsFar(n: number): void {
    const items = this.place(n, 10, 80).map((p) => ({ ...p, y: this.data.groundY + 20 + p.r * 20, scale: 2.5 + p.r * 2 }));
    const env = new SphereGeometry(1, 12, 10);
    env.scale(1, 1.15, 1);
    const basket = new BoxGeometry(0.6, 0.4, 0.6);
    basket.translate(0, -1.8, 0);
    const mesh = this.instanced(mergeGeometries([env, basket], false), '#ffffff', items, { colors: ['#ff8aa6', '#ffd166', '#a9dcf5', '#c9a7ff'] });
    this.animate(mesh, 'drift', items, 0.3, 4);
  }

  private crystals(n: number): void {
    const items = this.place(n, 2, 30).map((p) => ({ ...p, scale: 1 + p.r * 2.4 }));
    const cluster = mergeGeometries(
      [
        [0, 0, 0, 1.0, 3.0],
        [0.6, 0, 0.2, 0.6, 1.8],
        [-0.5, 0, -0.3, 0.5, 1.4],
      ].map(([x, , z, r, h]) => {
        const g = new OctahedronGeometry(r!, 0);
        g.scale(1, h! / r!, 1);
        g.translate(x!, h! * 0.5, z!);
        return g;
      }),
      false,
    );
    this.instanced(cluster, '#9fe8ff', items, { emissive: '#4fc3f7', opacity: 0.85 });
  }

  private stalagmites(n: number): void {
    const items = this.place(n, 3, 40).map((p) => ({ ...p, scale: 1 + p.r * 2 }));
    const spike = new ConeGeometry(1.2, 5, 7);
    spike.translate(0, 2.5, 0);
    this.instanced(spike, '#5c4f6e', items);
  }

  private glowShrooms(n: number): void {
    const items = this.place(n, 1.5, 18).map((p) => ({ ...p, scale: 0.6 + p.r * 0.8 }));
    const stem = new CylinderGeometry(0.18, 0.22, 1.0, 6);
    stem.translate(0, 0.5, 0);
    const cap = new SphereGeometry(0.6, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    cap.translate(0, 1.0, 0);
    this.instanced(stem, '#e6dcf0', items);
    this.instanced(cap, '#c9a7ff', items, { emissive: '#8e6bff' });
  }

  private windmills(n: number): void {
    const towers = this.place(n, 14, 50);
    const tower = new CylinderGeometry(0.9, 1.6, 9, 8);
    tower.translate(0, 4.5, 0);
    const cap = new ConeGeometry(1.3, 1.6, 8);
    cap.translate(0, 9.6, 0);
    this.instanced(mergeGeometries([tower, cap], false), '#f3e3c8', towers);
    const bladeA = new BoxGeometry(0.5, 7.5, 0.12);
    const bladeB = new BoxGeometry(7.5, 0.5, 0.12);
    const blades = mergeGeometries([bladeA, bladeB], false);
    const hubs = towers.map((t) => ({ ...t, y: t.y + 8.6, x: t.x + Math.sin(t.rot) * 1.5, z: t.z + Math.cos(t.rot) * 1.5 }));
    const mesh = this.instanced(blades, '#c98a2b', hubs);
    this.animate(mesh, 'blade', hubs, 0.9, 0);
  }

  private hayBales(n: number): void {
    const items = this.place(n, 3, 30);
    const bale = new CylinderGeometry(1.0, 1.0, 1.6, 12);
    bale.rotateZ(Math.PI / 2);
    bale.translate(0, 1.0, 0);
    this.instanced(bale, '#e9c46a', items);
  }

  private beehives(n: number): void {
    const items = this.place(n, 2.5, 20);
    const hive = mergeGeometries(
      [1.0, 0.85, 0.65].map((r, i) => {
        const g = new CylinderGeometry(r, r + 0.1, 0.5, 12);
        g.translate(0, 0.25 + i * 0.5, 0);
        return g;
      }),
      false,
    );
    this.instanced(hive, '#ffc14d', items);
  }

  private giantTulips(n: number): void {
    const items = this.place(n, 2, 28).map((p) => ({ ...p, scale: 1.2 + p.r * 1.3 }));
    const stem = new CylinderGeometry(0.12, 0.16, 3.2, 6);
    stem.translate(0, 1.6, 0);
    const head = new SphereGeometry(0.75, 10, 8);
    head.scale(1, 1.25, 1);
    head.translate(0, 3.6, 0);
    this.instanced(stem, '#7cc26e', items);
    this.instanced(head, '#ffffff', items, { colors: ['#ff8aa6', '#ffd166', '#c9a7ff', '#ff6b6b', '#ffffff'] });
  }

  private butterflies(n: number): void {
    const items = this.place(n, 1, 20).map((p) => ({ ...p, y: p.y + 1.5 + p.r * 2, scale: 0.8 }));
    const wing = new BoxGeometry(0.9, 0.05, 0.5);
    const mesh = this.instanced(wing, '#ffffff', items, { colors: ['#ffd166', '#ff8aa6', '#a9dcf5'] });
    this.animate(mesh, 'drift', items, 2.5, 1.2);
  }

  private chimneys(n: number): void {
    const items = this.place(n, 10, 40);
    const body = new CylinderGeometry(1.1, 1.4, 11, 8);
    body.translate(0, 5.5, 0);
    const band = new CylinderGeometry(1.3, 1.3, 0.6, 8);
    band.translate(0, 10.7, 0);
    this.instanced(mergeGeometries([body, band], false), '#b36b5e', items);
    const puffs: Placed[] = [];
    for (const c of items) for (let k = 0; k < 3; k++) puffs.push({ ...c, y: c.y + 11.5 + k * 1.6, r: this.rand(), scale: 0.8 + k * 0.35 });
    const puff = new SphereGeometry(0.9, 8, 6);
    const mesh = this.instanced(puff, '#e9e4ef', puffs, { opacity: 0.8 });
    this.animate(mesh, 'rise', puffs, 1.1, 5);
  }

  private gears(n: number): void {
    const items = this.place(n, 2.5, 18).map((p) => ({ ...p, y: p.y + 1.6, scale: 0.8 + p.r * 0.8 }));
    const disc = new CylinderGeometry(1.4, 1.4, 0.4, 8);
    disc.rotateX(Math.PI / 2);
    const teeth = mergeGeometries(
      Array.from({ length: 8 }, (_, i) => {
        const t = new BoxGeometry(0.5, 0.5, 0.4);
        t.translate(1.55, 0, 0);
        t.rotateZ((i * Math.PI) / 4);
        return t;
      }),
      false,
    );
    const mesh = this.instanced(mergeGeometries([disc, teeth], false), '#8c6a9c', items);
    this.animate(mesh, 'spin', items, 0.8, 0);
  }

  private snowmen(n: number): void {
    const items = this.place(n, 2.5, 24).map((p) => ({ ...p, scale: 0.9 + p.r * 0.5 }));
    const parts = [
      [1.1, 1.0],
      [0.8, 2.5],
      [0.6, 3.6],
    ].map(([r, y]) => {
      const g = new SphereGeometry(r!, 10, 8);
      g.translate(0, y!, 0);
      return g;
    });
    const nose = new ConeGeometry(0.1, 0.5, 6);
    nose.rotateX(Math.PI / 2);
    nose.translate(0, 3.6, 0.65);
    this.instanced(mergeGeometries(parts, false), '#ffffff', items);
    this.instanced(nose, '#ffa94d', items);
  }

  private pines(n: number): void {
    const items = this.place(n, 4, 45).map((p) => ({ ...p, scale: 0.9 + p.r * 0.9 }));
    const trunk = new CylinderGeometry(0.25, 0.35, 1.4, 6);
    trunk.translate(0, 0.7, 0);
    const tiers = [
      [2.0, 2.4, 1.2],
      [1.5, 2.0, 2.8],
      [1.0, 1.6, 4.2],
    ].map(([r, h, y]) => {
      const g = new ConeGeometry(r!, h!, 8);
      g.translate(0, y! + h! / 2 - 0.6, 0);
      return g;
    });
    this.instanced(trunk, '#8b5e3c', items);
    this.instanced(mergeGeometries(tiers, false), '#7fb77e', items);
  }

  private toyBlocks(n: number): void {
    const items = this.place(n, 2.5, 26).map((p) => ({ ...p, scale: 1.4 + p.r * 1.6 }));
    const block = new BoxGeometry(1, 1, 1);
    block.translate(0, 0.5, 0);
    this.instanced(block, '#ffffff', items, { colors: ['#ff8aa6', '#ffd166', '#a9dcf5', '#9fd39a', '#c9a7ff'] });
  }

  private toyBalls(n: number): void {
    const items = this.place(n, 3, 22).map((p) => ({ ...p, scale: 1.2 + p.r * 1.0 }));
    const ball = new SphereGeometry(1, 14, 10);
    ball.translate(0, 1, 0);
    this.instanced(ball, '#ffffff', items, { colors: ['#ff6b6b', '#4fc3f7', '#ffd166'] });
  }

  private rings(n: number): void {
    const items = this.place(n, 3, 20);
    const stack = mergeGeometries(
      [1.6, 1.3, 1.0, 0.7].map((r, i) => {
        const g = new TorusGeometry(r, 0.35, 8, 16);
        g.rotateX(Math.PI / 2);
        g.translate(0, 0.4 + i * 0.7, 0);
        return g;
      }),
      false,
    );
    this.instanced(stack, '#ffffff', items, { colors: ['#ff8aa6', '#ffd166', '#a9dcf5', '#9fd39a'] });
  }

  private clouds(n: number): void {
    const items = this.place(n, 0, 60).map((p) => ({ ...p, y: p.y + 10 + p.r * 8, scale: 1.2 + p.r * 1.5 }));
    const c1 = new SphereGeometry(1.2, 10, 8);
    const c2 = new SphereGeometry(0.9, 10, 8);
    c2.translate(1.2, -0.2, 0.2);
    const c3 = new SphereGeometry(0.8, 10, 8);
    c3.translate(-1.1, -0.2, -0.2);
    const mesh = this.instanced(mergeGeometries([c1, c2, c3], false), '#e6edf7', items, { opacity: 0.92 });
    this.animate(mesh, 'drift', items, 0.4, 6);
  }

  private stars(n: number): void {
    const items = this.place(n, 0, 55).map((p) => ({ ...p, y: p.y + 6 + p.r * 12, scale: 0.6 + p.r * 0.8 }));
    const star = new OctahedronGeometry(0.8, 0);
    star.scale(1, 1.6, 1);
    const mesh = this.instanced(star, '#fff6b3', items, { emissive: '#ffe066' });
    this.animate(mesh, 'spin', items, 1.3, 0);
  }

  private planets(n: number): void {
    const items = this.place(n, 20, 70).map((p) => ({ ...p, y: p.y + 14 + p.r * 10, scale: 2 + p.r * 2 }));
    const body = new SphereGeometry(1, 14, 10);
    const ring = new TorusGeometry(1.6, 0.12, 6, 24);
    ring.rotateX(Math.PI / 2.6);
    const mesh = this.instanced(mergeGeometries([body, ring], false), '#ffffff', items, { colors: ['#c9a7ff', '#a9dcf5', '#ffd1dc', '#9fd39a'] });
    this.animate(mesh, 'spin', items, 0.25, 0);
  }

  /** 무지개 아치: 출발선 뒤 하늘에 큰 반원 띠 5겹 */
  private rainbowArch(): void {
    const colors = ['#ff6b6b', '#ffa94d', '#ffd166', '#9fd39a', '#a9dcf5', '#c9a7ff'];
    const geoms: BufferGeometry[] = [];
    colors.forEach((c, i) => {
      const g = new TorusGeometry(26 - i * 1.6, 0.8, 6, 40, Math.PI);
      const col = new Color(c);
      const n = g.getAttribute('position').count;
      const arr = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        arr[k * 3] = col.r;
        arr[k * 3 + 1] = col.g;
        arr[k * 3 + 2] = col.b;
      }
      g.setAttribute('color', new BufferAttribute(arr, 3));
      geoms.push(g);
    });
    const mesh = new Mesh(mergeGeometries(geoms, false), new MeshToonMaterial({ vertexColors: true }));
    const p = this.at(this.path.totalLength * 0.25, 0);
    mesh.position.set(p.x, this.data.groundY + 2, p.z);
    mesh.rotation.y = p.rot;
    this.group.add(mesh);
  }

  private lighthouse(): void {
    const p = this.at(this.path.totalLength * 0.3, (this.rand() < 0.5 ? 1 : -1) * (this.halfW + 14));
    const tower = new CylinderGeometry(1.6, 2.4, 14, 10);
    tower.translate(0, 7, 0);
    const top = new CylinderGeometry(2.0, 2.0, 1.2, 10);
    top.translate(0, 14.6, 0);
    const roof = new ConeGeometry(2.2, 2.2, 10);
    roof.translate(0, 16.3, 0);
    const mesh = new Mesh(mergeGeometries([tower, roof], false), new MeshToonMaterial({ color: '#fff6ea' }));
    const band = new Mesh(top, new MeshToonMaterial({ color: '#ff6b6b' }));
    mesh.position.set(p.x, this.data.groundY, p.z);
    band.position.copy(mesh.position);
    mesh.castShadow = this.opts.shadows;
    this.group.add(mesh, band);
    // 회전하는 빛줄기
    const beamGeom = new BoxGeometry(30, 0.7, 2.2);
    beamGeom.translate(15, 0, 0);
    const beams = [{ x: p.x, y: this.data.groundY + 14.6, z: p.z, r: 0, rot: 0, scale: 1 }];
    const beam = this.instanced(beamGeom, '#fff3a0', beams, { emissive: '#ffe066', opacity: 0.35 });
    this.animate(beam, 'beam', beams, 0.9, 0);
  }

  private boats(n: number): void {
    const items = this.place(n, 8, 45).map((p) => ({ ...p, y: this.data.groundY + 0.3, scale: 1 + p.r * 0.6 }));
    const hull = new BoxGeometry(3.2, 0.9, 1.5);
    hull.translate(0, 0.45, 0);
    const mast = new CylinderGeometry(0.08, 0.08, 3.2, 5);
    mast.translate(0, 2.4, 0);
    const sail = new ConeGeometry(1.1, 2.4, 3);
    sail.translate(0.2, 2.5, 0);
    const mesh = this.instanced(mergeGeometries([hull, mast, sail], false), '#ffffff', items, { colors: ['#ff8aa6', '#a9dcf5', '#ffd166', '#fff6ea'] });
    this.animate(mesh, 'bob', items, 1.4, 0.18);
  }

  private crates(n: number): void {
    const items = this.place(n, 2, 14).map((p) => ({ ...p, scale: 1.1 + p.r * 0.8 }));
    const crate = new BoxGeometry(1, 1, 1);
    crate.translate(0, 0.5, 0);
    this.instanced(crate, '#c98a2b', items);
  }

  // ---------------------------------------------------------------- 앰비언트 파티클

  private addAmbient(theme: TrackTheme): void {
    const spec = AMBIENT[theme];
    if (!spec) return;
    const count = Math.round(spec.count * this.opts.density);
    if (count <= 0) return;
    this.ambient = spec;
    this.pointPos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) this.respawnPoint(i, 0, 0, 0, true);
    const geom = new BufferGeometry();
    geom.setAttribute('position', new BufferAttribute(this.pointPos, 3));
    this.points = new Points(geom, new PointsMaterial({ color: spec.color, size: spec.size, transparent: true, opacity: 0.85, depthWrite: false }));
    this.points.frustumCulled = false;
    this.group.add(this.points);
  }

  private respawnPoint(i: number, fx: number, fy: number, fz: number, anywhere: boolean): void {
    const p = this.pointPos!;
    const r = 34;
    p[i * 3] = fx + (Math.random() * 2 - 1) * r;
    p[i * 3 + 1] = fy + (anywhere ? Math.random() * 18 : 12 + Math.random() * 8);
    p[i * 3 + 2] = fz + (Math.random() * 2 - 1) * r;
    if (this.ambient && this.ambient.fall < 0) p[i * 3 + 1] = fy + (anywhere ? Math.random() * 10 : -1 + Math.random() * 2);
  }

  // ---------------------------------------------------------------- 애니메이션

  /** @param fx,fy,fz 파티클 중심 (플레이어 위치) */
  update(dt: number, time: number, fx: number, fy: number, fz: number): void {
    const d = this.dummy;
    for (const a of this.animated) {
      const base = a.base;
      for (let i = 0; i < base.length; i++) {
        const p = base[i]!;
        const ph = p.r * Math.PI * 2;
        d.scale.setScalar(p.scale);
        switch (a.kind) {
          case 'bob':
            d.position.set(p.x, p.y + Math.abs(Math.sin(time * a.speed + ph)) * a.amp, p.z);
            d.rotation.set(0, p.rot, 0);
            break;
          case 'spin':
            d.position.set(p.x, p.y, p.z);
            d.rotation.set(0, p.rot + time * a.speed * (0.6 + p.r), 0);
            break;
          case 'blade':
            d.position.set(p.x, p.y, p.z);
            d.rotation.set(0, p.rot, time * a.speed * (0.8 + p.r * 0.4));
            break;
          case 'rise': {
            const t = (time * a.speed + ph) % 4;
            d.position.set(p.x + Math.sin(t * 1.5) * 0.6, p.y + t * (a.amp / 4), p.z);
            d.rotation.set(0, p.rot, 0);
            d.scale.setScalar(p.scale * (0.6 + t * 0.25));
            break;
          }
          case 'drift':
            d.position.set(p.x + Math.sin(time * a.speed * 0.5 + ph) * a.amp, p.y + Math.sin(time * a.speed + ph) * a.amp * 0.3, p.z + Math.cos(time * a.speed * 0.4 + ph) * a.amp);
            d.rotation.set(0, p.rot + Math.sin(time * 2 + ph) * 0.3, Math.sin(time * 8 + ph) * 0.5);
            break;
          case 'beam':
            d.position.set(p.x, p.y, p.z);
            d.rotation.set(0, time * a.speed, 0);
            break;
          default:
            break;
        }
        d.updateMatrix();
        a.mesh.setMatrixAt(i, d.matrix);
      }
      a.mesh.instanceMatrix.needsUpdate = true;
    }
    // 앰비언트: 플레이어 주변으로 떨어지고(또는 떠오르고) 멀어지면 다시 뿌린다
    if (this.points && this.pointPos && this.ambient) {
      const p = this.pointPos;
      const n = p.length / 3;
      const s = this.ambient;
      const windX = Math.sin(time * 0.3) * s.wind;
      for (let i = 0; i < n; i++) {
        p[i * 3] = p[i * 3]! + (windX + Math.sin(time * 2 + i) * 0.4) * dt;
        p[i * 3 + 1] = p[i * 3 + 1]! - s.fall * dt;
        const dy = p[i * 3 + 1]! - fy;
        const far = Math.abs(p[i * 3]! - fx) > 40 || Math.abs(p[i * 3 + 2]! - fz) > 40;
        if ((s.fall > 0 && dy < -2) || (s.fall < 0 && dy > 14) || far) this.respawnPoint(i, fx, fy, fz, far);
      }
      (this.points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    }
  }
}
