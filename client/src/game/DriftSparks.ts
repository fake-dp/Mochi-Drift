import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DynamicDrawUsage, NormalBlending, Points, PointsMaterial } from 'three';
import { DRIFT_LEVEL_COLORS } from '@shared/data/kart';
import type { KartSim } from '@shared/sim/KartSim';

/** 둥근 소프트 파티클 스프라이트 */
function makeSparkTexture(): CanvasTexture {
  const size = 32;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.7)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new CanvasTexture(c);
}

/**
 * 드리프트 불꽃 파티클 (단계별 색). 모든 카트가 하나의 버퍼를 공유한다 → 드로우콜 1.
 * 파티클 수는 품질 설정으로 제한하고 버퍼를 재사용한다.
 */
export class DriftSparks {
  readonly points: Points;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly max: number;
  private next = 0;
  private readonly emitAccum = new Map<KartSim, number>();
  private readonly levelColors: Color[] = [new Color(DRIFT_LEVEL_COLORS[1]), new Color(DRIFT_LEVEL_COLORS[2]), new Color(DRIFT_LEVEL_COLORS[3])];
  private readonly chargingColor = new Color('#ffd27a');

  constructor(maxParticles: number) {
    this.max = maxParticles;
    this.positions = new Float32Array(maxParticles * 3);
    this.colors = new Float32Array(maxParticles * 3);
    this.vel = new Float32Array(maxParticles * 3);
    this.life = new Float32Array(maxParticles);
    for (let i = 0; i < maxParticles; i++) this.positions[i * 3 + 1] = -1000;
    const geom = new BufferGeometry();
    geom.setAttribute('position', new BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage));
    geom.setAttribute('color', new BufferAttribute(this.colors, 3).setUsage(DynamicDrawUsage));
    const mat = new PointsMaterial({
      size: 0.3,
      map: makeSparkTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: NormalBlending,
    });
    this.points = new Points(geom, mat);
    this.points.frustumCulled = false;
  }

  /** 카트 하나에서 방출. 멀리 있는 카트는 rate 를 줄여 호출해도 된다 */
  emit(sim: KartSim, dt: number, rateScale = 1): void {
    if (!(sim.drifting && Math.abs(sim.speed) > 5)) {
      this.emitAccum.set(sim, 0);
      return;
    }
    const rate = (60 + sim.driftLevel * 30) * rateScale;
    let acc = (this.emitAccum.get(sim) ?? 0) + rate * dt;
    const color = sim.driftLevel > 0 ? this.levelColors[sim.driftLevel - 1]! : this.chargingColor;
    const fx = Math.sin(sim.heading);
    const fz = Math.cos(sim.heading);
    const rx = -fz; // 오른쪽 = forward × up
    const rz = fx;
    while (acc >= 1) {
      acc -= 1;
      for (const side of [-1, 1]) {
        const i = this.next;
        this.next = (this.next + 1) % this.max;
        const p = i * 3;
        this.positions[p] = sim.x - fx * 0.8 + rx * side * 0.85;
        this.positions[p + 1] = sim.y + 0.15;
        this.positions[p + 2] = sim.z - fz * 0.8 + rz * side * 0.85;
        this.vel[p] = -fx * 4 + rx * side * (2 + Math.random() * 3) + (Math.random() - 0.5) * 2;
        this.vel[p + 1] = 2 + Math.random() * 3;
        this.vel[p + 2] = -fz * 4 + rz * side * (2 + Math.random() * 3) + (Math.random() - 0.5) * 2;
        this.life[i] = 0.25 + Math.random() * 0.25;
        this.colors[p] = color.r;
        this.colors[p + 1] = color.g;
        this.colors[p + 2] = color.b;
      }
    }
    this.emitAccum.set(sim, acc);
  }

  /** 모든 파티클 이동·소멸 (스텝마다 한 번) */
  update(dt: number): void {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i]! <= 0) continue;
      const p = i * 3;
      this.life[i]! -= dt;
      this.vel[p + 1]! -= 14 * dt;
      this.positions[p]! += this.vel[p]! * dt;
      this.positions[p + 1]! += this.vel[p + 1]! * dt;
      this.positions[p + 2]! += this.vel[p + 2]! * dt;
      if (this.life[i]! <= 0) {
        this.life[i] = 0;
        this.positions[p + 1] = -1000;
      }
    }
    const geom = this.points.geometry;
    (geom.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (geom.getAttribute('color') as BufferAttribute).needsUpdate = true;
  }
}
