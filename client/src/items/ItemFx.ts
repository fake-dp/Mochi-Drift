import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshToonMaterial, Points, PointsMaterial, TorusGeometry } from 'three';

/**
 * 아이템 연출: 사용·적중 때 터지는 알갱이(Points 풀)와 퍼지는 링.
 * 매 프레임 객체를 만들지 않도록 풀을 미리 잡아 둔다.
 */
const MAX_PARTICLES = 400;
const MAX_RINGS = 8;

export class ItemFx {
  readonly group = new Group();
  private readonly pos = new Float32Array(MAX_PARTICLES * 3);
  private readonly col = new Float32Array(MAX_PARTICLES * 3);
  private readonly vel = new Float32Array(MAX_PARTICLES * 3);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly points: Points;
  private readonly rings: Array<{ mesh: Mesh; mat: MeshToonMaterial; t: number; dur: number; size: number }> = [];
  private head = 0;
  private readonly tmp = new Color();

  constructor() {
    const geom = new BufferGeometry();
    geom.setAttribute('position', new BufferAttribute(this.pos, 3));
    geom.setAttribute('color', new BufferAttribute(this.col, 3));
    this.points = new Points(geom, new PointsMaterial({ size: 0.55, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
    this.points.frustumCulled = false;
    // 쓰지 않는 알갱이는 땅 밑에
    for (let i = 0; i < MAX_PARTICLES; i++) this.pos[i * 3 + 1] = -100;
    this.group.add(this.points);
    const ringGeom = new TorusGeometry(1, 0.12, 6, 28);
    ringGeom.rotateX(Math.PI / 2);
    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new MeshToonMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
      const mesh = new Mesh(ringGeom, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, t: 0, dur: 0.5, size: 3 });
    }
  }

  /** 알갱이 터뜨리기 */
  burst(x: number, y: number, z: number, color: string, count = 18, speed = 7, up = 4, lifeSec = 0.7): void {
    this.tmp.set(color);
    for (let k = 0; k < count; k++) {
      const i = this.head;
      this.head = (this.head + 1) % MAX_PARTICLES;
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.4 + Math.random() * 0.6);
      this.pos[i * 3] = x;
      this.pos[i * 3 + 1] = y;
      this.pos[i * 3 + 2] = z;
      this.vel[i * 3] = Math.cos(a) * s;
      this.vel[i * 3 + 1] = up * (0.5 + Math.random());
      this.vel[i * 3 + 2] = Math.sin(a) * s;
      const shade = 0.75 + Math.random() * 0.35;
      this.col[i * 3] = Math.min(1, this.tmp.r * shade);
      this.col[i * 3 + 1] = Math.min(1, this.tmp.g * shade);
      this.col[i * 3 + 2] = Math.min(1, this.tmp.b * shade);
      this.life[i] = this.maxLife[i] = lifeSec * (0.7 + Math.random() * 0.5);
    }
  }

  /** 알갱이 하나 (투사체 꼬리용) */
  trail(x: number, y: number, z: number, color: string): void {
    this.burst(x, y, z, color, 1, 0.6, 0.6, 0.45);
  }

  /** 퍼지는 링 */
  ring(x: number, y: number, z: number, color: string, size = 3, dur = 0.5): void {
    const r = this.rings.find((q) => !q.mesh.visible) ?? this.rings[0]!;
    r.mesh.position.set(x, y + 0.3, z);
    r.mat.color.set(color);
    r.t = 0;
    r.dur = dur;
    r.size = size;
    r.mesh.visible = true;
  }

  update(dt: number): void {
    const p = this.pos;
    const v = this.vel;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i] = this.life[i]! - dt;
      if (this.life[i]! <= 0) {
        p[i * 3 + 1] = -100;
        continue;
      }
      v[i * 3 + 1] = v[i * 3 + 1]! - 12 * dt;
      p[i * 3] = p[i * 3]! + v[i * 3]! * dt;
      p[i * 3 + 1] = p[i * 3 + 1]! + v[i * 3 + 1]! * dt;
      p[i * 3 + 2] = p[i * 3 + 2]! + v[i * 3 + 2]! * dt;
    }
    (this.points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute('color') as BufferAttribute).needsUpdate = true;
    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.t += dt;
      const k = r.t / r.dur;
      if (k >= 1) {
        r.mesh.visible = false;
        continue;
      }
      const sc = 0.4 + k * r.size;
      r.mesh.scale.set(sc, 1, sc);
      r.mat.opacity = (1 - k) * 0.9;
    }
  }
}
