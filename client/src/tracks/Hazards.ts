import { BoxGeometry, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshToonMaterial, Object3D, SphereGeometry } from 'three';
import { HAZARD_RULES } from '@shared/data/hazards';
import type { TrackData, TrackPath } from '@shared/track';
import type { PlayerKart } from '../game/PlayerKart';

interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/**
 * 트랙 기믹 (기획서 §6.2): 컨베이어·웅덩이·프레스·빙판·눈덩이·움직이는 블록·바람·번개·중력 반전·지름길·지붕.
 * - 정적 표시는 TrackBuilder, 여기서는 동적 물체(프레스·눈덩이·블록·번개)의 움직임과 카트에 주는 영향.
 * - 판정은 전부 트랙 좌표(진행 거리·좌우 거리) 기반이라 서버·봇에도 같은 수식을 쓸 수 있다.
 * - 멀티에서는 각 클라이언트가 자기 카트에 로컬로 적용한다 (레이스 시간으로 동기화).
 */
export class Hazards {
  readonly group = new Group();
  private readonly L: number;
  private readonly presses: Array<{ dist: number; period: number; downSec: number; phase: number; mesh: Mesh }> = [];
  private readonly snowballs: Array<{ start: number; period: number; speed: number; lateral: number; dist: number; mesh: Mesh }> = [];
  private readonly blocks: Array<{ dist: number; amplitude: number; period: number; size: number; lateral: number; mesh: Mesh }> = [];
  private readonly bolts: Array<{ dist: number; period: number; radius: number; phase: number; pose: Pose; mesh: Mesh; flash: number }> = [];
  private readonly windArrows: InstancedMesh | null = null;
  /** 부스트 패드: 진행 거리·좌우 범위, 카트별 재사용 대기 */
  private readonly pads: Array<{ dist: number; a: number; b: number }> = [];
  private readonly padCooldown = new Map<PlayerKart, Float32Array>();
  /** 회전 바 */
  private readonly spinners: Array<{ dist: number; lateral: number; length: number; period: number; phase: number; angle: number; mesh: Mesh; pose: Pose }> = [];
  /** 대포: 발사선·착지점 */
  private readonly cannons: Array<{ dist: number; to: Pose; height: number }> = [];
  /** 젤리 범퍼: 위치·반지름·출렁임 */
  private readonly bumpers: Array<{ dist: number; lateral: number; radius: number; x: number; z: number; mesh: Mesh; wobble: number }> = [];
  private readonly pose: Pose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly matrix = new Matrix4();
  private readonly dummy = new Object3D();
  private time = 0;

  constructor(
    private readonly data: TrackData,
    private readonly path: TrackPath,
    private readonly halfW: number,
    shadows: boolean,
  ) {
    this.L = path.totalLength;
    // 프레스: 도로 폭 전체를 덮는 상자, 위에서 내려온다
    const pressGeom = new BoxGeometry(halfW * 2 + 1, 1.2, 3.5);
    const pressMat = new MeshToonMaterial({ color: '#8c6a9c' });
    for (const p of data.presses ?? []) {
      const mesh = new Mesh(pressGeom, pressMat);
      mesh.castShadow = shadows;
      path.poseAt(p.at * this.L, this.pose);
      mesh.rotation.y = this.pose.heading;
      this.group.add(mesh);
      this.presses.push({ dist: p.at * this.L, period: p.period, downSec: p.downSec, phase: p.phase ?? 0, mesh });
    }
    // 눈덩이
    const ballGeom = new SphereGeometry(HAZARD_RULES.snowballRadius, 14, 10);
    const ballMat = new MeshToonMaterial({ color: '#f4f8ff' });
    for (const sb of data.snowballs ?? []) {
      const mesh = new Mesh(ballGeom, ballMat);
      mesh.castShadow = shadows;
      this.group.add(mesh);
      this.snowballs.push({ start: sb.at * this.L, period: sb.period, speed: sb.speed, lateral: sb.lateral, dist: sb.at * this.L, mesh });
    }
    // 움직이는 블록 / 미니카
    for (const b of data.movingBlocks ?? []) {
      const kind = b.kind ?? 'block';
      const geom = kind === 'minicar' ? new BoxGeometry(b.size * 1.4, b.size * 0.6, b.size) : new BoxGeometry(b.size, b.size, b.size);
      geom.translate(0, (kind === 'minicar' ? b.size * 0.6 : b.size) / 2, 0);
      const mesh = new Mesh(geom, new MeshToonMaterial({ color: kind === 'minicar' ? '#ff8aa6' : '#ffd166' }));
      mesh.castShadow = shadows;
      this.group.add(mesh);
      this.blocks.push({ dist: b.at * this.L, amplitude: b.amplitude, period: b.period, size: b.size, lateral: 0, mesh });
    }
    // 번개: 내리칠 때만 보이는 기둥
    const boltGeom = new CylinderGeometry(0.4, 1.4, 40, 6);
    boltGeom.translate(0, 20, 0);
    const boltMat = new MeshToonMaterial({ color: '#fff3a0', emissive: new Color('#ffe066'), emissiveIntensity: 1.5 });
    for (const lt of data.lightning ?? []) {
      const mesh = new Mesh(boltGeom, boltMat);
      mesh.visible = false;
      path.poseAt(lt.at * this.L, this.pose);
      mesh.position.set(this.pose.x, this.pose.y, this.pose.z);
      this.group.add(mesh);
      this.bolts.push({ dist: lt.at * this.L, period: lt.period, radius: lt.radius, phase: lt.phase ?? 0, pose: { ...this.pose }, mesh, flash: 0 });
    }
    // 부스트 패드 (표시는 TrackBuilder, 여기서는 판정)
    for (const pad of data.boostPads ?? []) {
      const w = pad.width ?? halfW * 2 - 2;
      const c = pad.lateral ?? 0;
      this.pads.push({ dist: pad.at * this.L, a: c - w / 2, b: c + w / 2 });
    }
    // 젤리 범퍼: 통통한 반투명 원기둥
    const bumperMat = new MeshToonMaterial({ color: '#ff9fb6', transparent: true, opacity: 0.85 });
    for (const bp of data.bumpers ?? []) {
      const r = bp.radius ?? HAZARD_RULES.bumperRadius;
      const geom = new CylinderGeometry(r * 0.9, r, 1.3, 16);
      geom.translate(0, 0.65, 0);
      const mesh = new Mesh(geom, bumperMat);
      mesh.castShadow = shadows;
      path.poseAt(bp.at * this.L, this.pose);
      const nx = Math.cos(this.pose.heading);
      const nz = -Math.sin(this.pose.heading);
      const x = this.pose.x + nx * bp.lateral;
      const z = this.pose.z + nz * bp.lateral;
      mesh.position.set(x, this.pose.y, z);
      this.group.add(mesh);
      this.bumpers.push({ dist: bp.at * this.L, lateral: bp.lateral, radius: r, x, z, mesh, wobble: 0 });
    }
    // 회전 바: 기둥 + 막대
    const spinMat = new MeshToonMaterial({ color: '#ff6b6b' });
    for (const sp of data.spinners ?? []) {
      const bar = new BoxGeometry(sp.length, 0.6, HAZARD_RULES.spinnerThickness);
      bar.translate(0, 1.0, 0);
      const post = new CylinderGeometry(0.25, 0.3, 1.0, 8);
      post.translate(0, 0.5, 0);
      const mesh = new Mesh(bar, spinMat);
      const postMesh = new Mesh(post, new MeshToonMaterial({ color: '#8c6a9c' }));
      mesh.castShadow = shadows;
      path.poseAt(sp.at * this.L, this.pose);
      const nx = Math.cos(this.pose.heading);
      const nz = -Math.sin(this.pose.heading);
      const pose: Pose = { x: this.pose.x + nx * sp.lateral, y: this.pose.y, z: this.pose.z + nz * sp.lateral, heading: this.pose.heading };
      mesh.position.set(pose.x, pose.y, pose.z);
      postMesh.position.copy(mesh.position);
      this.group.add(mesh, postMesh);
      this.spinners.push({ dist: sp.at * this.L, lateral: sp.lateral, length: sp.length, period: sp.period, phase: sp.phase ?? 0, angle: 0, mesh, pose });
    }
    // 대포 (표시는 TrackBuilder)
    for (const c of data.cannons ?? []) {
      const to: Pose = { x: 0, y: 0, z: 0, heading: 0 };
      path.poseAt(c.to * this.L, to);
      this.cannons.push({ dist: c.at * this.L, to, height: c.height ?? HAZARD_RULES.cannonHeight });
    }
    // 바람: 구간에 화살표 표식 (Instanced)
    const winds = data.wind ?? [];
    if (winds.length) {
      const arrowGeom = new BoxGeometry(2.2, 0.1, 0.5);
      arrowGeom.translate(0, 0.08, 0);
      const count = winds.reduce((a, w) => a + Math.max(2, Math.round(((w.to - w.from) * this.L) / 8)), 0);
      const arrows = new InstancedMesh(arrowGeom, new MeshToonMaterial({ color: '#cfe3ff' }), count);
      let k = 0;
      for (const w of winds) {
        const n = Math.max(2, Math.round(((w.to - w.from) * this.L) / 8));
        for (let i = 0; i < n; i++) {
          path.poseAt((w.from + ((w.to - w.from) * i) / n) * this.L, this.pose);
          const nx = Math.cos(this.pose.heading);
          const nz = -Math.sin(this.pose.heading);
          const lat = ((i % 3) - 1) * (halfW * 0.5);
          this.dummy.position.set(this.pose.x + nx * lat, this.pose.y + 0.05, this.pose.z + nz * lat);
          // 화살표는 바람 방향(좌측 법선 × 부호)을 향한다
          this.dummy.rotation.set(0, this.pose.heading + (w.lateral >= 0 ? Math.PI / 2 : -Math.PI / 2), 0);
          this.dummy.updateMatrix();
          arrows.setMatrixAt(k++, this.dummy.matrix);
        }
      }
      arrows.count = k;
      this.windArrows = arrows;
      this.group.add(arrows);
    }
  }

  /** 동적 물체 이동 (고정 스텝) */
  update(dt: number, raceTime: number): void {
    this.time = raceTime;
    for (const p of this.presses) {
      const t = ((raceTime + p.phase) % p.period) / p.period;
      // 내려오기(빠름) → 눌림 유지 → 올라가기
      const downFrac = p.downSec / p.period;
      let h: number;
      if (t < 0.08) h = 1 - t / 0.08;
      else if (t < 0.08 + downFrac) h = 0;
      else h = Math.min(1, (t - 0.08 - downFrac) / 0.25);
      this.path.poseAt(p.dist, this.pose);
      p.mesh.position.set(this.pose.x, this.pose.y + 0.6 + h * HAZARD_RULES.pressLift, this.pose.z);
    }
    for (const sb of this.snowballs) {
      // start 에서 역방향으로 굴러 내려오고, 주기마다 다시 시작
      const t = raceTime % sb.period;
      sb.dist = this.path.wrapDist(sb.start - t * sb.speed);
      this.path.poseAt(sb.dist, this.pose);
      const nx = Math.cos(this.pose.heading);
      const nz = -Math.sin(this.pose.heading);
      sb.mesh.position.set(this.pose.x + nx * sb.lateral, this.pose.y + HAZARD_RULES.snowballRadius, this.pose.z + nz * sb.lateral);
      sb.mesh.rotation.x -= (sb.speed / HAZARD_RULES.snowballRadius) * dt;
      sb.mesh.visible = t < sb.period * 0.8; // 사라졌다가 다시 나타난다
    }
    for (const b of this.blocks) {
      b.lateral = Math.sin((raceTime / b.period) * Math.PI * 2) * b.amplitude;
      this.path.poseAt(b.dist, this.pose);
      const nx = Math.cos(this.pose.heading);
      const nz = -Math.sin(this.pose.heading);
      b.mesh.position.set(this.pose.x + nx * b.lateral, this.pose.y, this.pose.z + nz * b.lateral);
      b.mesh.rotation.y = this.pose.heading;
    }
    for (const bolt of this.bolts) {
      const t = (raceTime + bolt.phase) % bolt.period;
      bolt.flash = t < HAZARD_RULES.lightningFlashSec ? 1 - t / HAZARD_RULES.lightningFlashSec : 0;
      bolt.mesh.visible = bolt.flash > 0;
      if (bolt.flash > 0) bolt.mesh.scale.set(0.6 + bolt.flash, 1, 0.6 + bolt.flash);
    }
    for (const sp of this.spinners) {
      sp.angle = ((raceTime + sp.phase) / sp.period) * Math.PI * 2;
      sp.mesh.rotation.y = sp.pose.heading + sp.angle;
    }
    for (const b of this.bumpers) {
      // 평소엔 살짝 숨 쉬고, 맞으면 크게 출렁인다
      const breath = 1 + Math.sin(raceTime * 2.5 + b.dist) * 0.03;
      const w = b.wobble > 0 ? Math.sin(b.wobble * 22) * b.wobble * 0.35 : 0;
      b.mesh.scale.set(breath + w, breath - w * 0.6, breath + w);
      b.wobble = Math.max(0, b.wobble - dt);
    }
    for (const cd of this.padCooldown.values()) for (let i = 0; i < cd.length; i++) if (cd[i]! > 0) cd[i] = Math.max(0, cd[i]! - dt);
  }

  private frac(progress: number): number {
    return progress / this.L;
  }

  /** 지름길 안에 있는지 */
  private inShortcut(frac: number, lateral: number): boolean {
    for (const sc of this.data.shortcuts ?? []) {
      if (frac < sc.from || frac > sc.to) continue;
      const a = sc.side * (sc.offset - sc.width / 2);
      const b = sc.side * (sc.offset + sc.width / 2);
      if (lateral >= Math.min(a, b) - 0.5 && lateral <= Math.max(a, b) + 0.5) return true;
    }
    return false;
  }

  /** 지붕(또는 터널) 아래인지 */
  underRoof(progress: number): boolean {
    const f = this.frac(progress);
    return (this.data.roofs ?? []).some((r) => f >= r.from && f <= r.to) || (this.data.tunnels ?? []).some((r) => f >= r.from && f <= r.to);
  }

  /**
   * 카트 한 대에 기믹 적용 (sim.step 직전). 그립·속도 배율·흐름을 설정하고 피격을 처리한다.
   */
  apply(kart: PlayerKart, _dt: number): void {
    const sim = kart.sim;
    const f = this.frac(kart.progress);
    const lateral = kart.lateral;
    const d = this.data;
    const sample = this.path.samples[kart.pathIndex]!;
    kart.underRoof = this.underRoof(kart.progress);
    kart.flipped = (d.gravityFlip ?? []).some((g) => f >= g.from && f <= g.to);

    // 지름길: 트랙 밖이어도 감속 없음, 지나가면 통계
    if (sim.offTrack && this.inShortcut(f, lateral)) {
      sim.offTrack = false;
      kart.stats.shortcutTaken = true;
    }
    // 빙판 (뽀짝: 미끄러짐 감소)
    for (const ice of d.ice ?? []) {
      if (f >= ice.from && f <= ice.to && !sim.offTrack) {
        const grip = kart.character.trait === 'ice-grip' ? ice.grip + (1 - ice.grip) * HAZARD_RULES.iceGripTraitBonus : ice.grip;
        sim.gripMult = Math.min(sim.gripMult, grip);
      }
    }
    // 컨베이어: 트랙 방향 흐름
    for (const cv of d.conveyors ?? []) {
      if (f < cv.from || f > cv.to || sim.offTrack) continue;
      const side = cv.side ?? 0;
      if (side !== 0 && Math.sign(lateral) !== side) continue;
      sim.flowX += sample.tx * cv.speed;
      sim.flowZ += sample.tz * cv.speed;
    }
    // 바람: 측면 흐름
    for (const w of d.wind ?? []) {
      if (f < w.from || f > w.to) continue;
      sim.flowX += sample.nx * w.lateral;
      sim.flowZ += sample.nz * w.lateral;
    }
    // 웅덩이
    for (const pd of d.puddles ?? []) {
      let dd = kart.progress - pd.at * this.L;
      if (dd > this.L / 2) dd -= this.L;
      if (dd < -this.L / 2) dd += this.L;
      if (Math.abs(dd) < pd.radius && Math.abs(lateral - pd.lateral) < pd.radius) sim.surfaceSpeedMult = Math.min(sim.surfaceSpeedMult, HAZARD_RULES.puddleSpeedMult);
    }
    if (kart.respawnTimer > 0 || !sim.controlEnabled) return;
    // 대포: 발사선을 지나면 착지점까지 비행
    if (this.cannons.length && !kart.flight) {
      let moved = kart.progress - kart.prevProgress;
      if (moved > this.L / 2) moved -= this.L;
      if (moved < -this.L / 2) moved += this.L;
      if (moved > 0 && moved < 25) {
        for (const c of this.cannons) {
          const ahead = this.path.wrapDist(c.dist - kart.prevProgress);
          if (ahead > moved) continue;
          kart.startFlight(c.to.x, c.to.y, c.to.z, c.height);
          kart.onCannon?.();
          break;
        }
      }
    }
    // 회전 바: 막대 좌표계로 바꿔 사각형 판정
    for (const sp of this.spinners) {
      let dd = kart.progress - sp.dist;
      if (dd > this.L / 2) dd -= this.L;
      if (dd < -this.L / 2) dd += this.L;
      const half = sp.length / 2 + 0.6;
      if (Math.abs(dd) > half || Math.abs(lateral - sp.lateral) > half) continue;
      // 막대는 각도 angle 로 돈다: 트랙 방향(dd)·좌우(lat) 평면에서 회전
      const lx = lateral - sp.lateral;
      const ca = Math.cos(sp.angle);
      const sa = Math.sin(sp.angle);
      const along = lx * ca + dd * sa;
      const across = -lx * sa + dd * ca;
      if (Math.abs(along) < half && Math.abs(across) < HAZARD_RULES.spinnerThickness / 2 + 0.8 && !sim.invulnerable) {
        if (sim.applyHit('eat', HAZARD_RULES.spinnerStunSec)) {
          kart.stats.hazardHits++;
          const side = across >= 0 ? 1 : -1;
          // 막대 진행 방향으로 밀어낸다 (법선·접선 조합)
          const px = (sample.nx * -sa + sample.tx * ca) * side;
          const pz = (sample.nz * -sa + sample.tz * ca) * side;
          sim.push(px * HAZARD_RULES.spinnerPush, pz * HAZARD_RULES.spinnerPush);
        }
      }
    }
    // 부스트 패드: 패드 선을 지나는 스텝에 부스트 (카트별 재사용 대기)
    if (this.pads.length) {
      let cd = this.padCooldown.get(kart);
      if (!cd) {
        cd = new Float32Array(this.pads.length);
        this.padCooldown.set(kart, cd);
      }
      let moved = kart.progress - kart.prevProgress;
      if (moved > this.L / 2) moved -= this.L;
      if (moved < -this.L / 2) moved += this.L;
      if (moved > 0 && moved < 25) {
        for (let i = 0; i < this.pads.length; i++) {
          const pad = this.pads[i]!;
          if (cd[i]! > 0) continue;
          const ahead = this.path.wrapDist(pad.dist - kart.prevProgress);
          if (ahead > moved) continue;
          if (lateral < pad.a || lateral > pad.b) continue;
          cd[i] = HAZARD_RULES.boostPadCooldownSec;
          sim.applyBoost(HAZARD_RULES.boostPadSec);
          kart.stats.boostPads++;
        }
      }
    }
    // 젤리 범퍼: 닿으면 바깥으로 통통
    for (const b of this.bumpers) {
      const dx = sim.x - b.x;
      const dz = sim.z - b.z;
      const r = b.radius + 0.9;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r || d2 < 1e-4) continue;
      const d = Math.sqrt(d2);
      sim.push((dx / d) * HAZARD_RULES.bumperPush, (dz / d) * HAZARD_RULES.bumperPush);
      sim.speed *= HAZARD_RULES.bumperSpeedMult;
      // 위치를 범퍼 밖으로 밀어 연속 판정을 막는다
      sim.x = b.x + (dx / d) * (r + 0.05);
      sim.z = b.z + (dz / d) * (r + 0.05);
      b.wobble = 0.6;
      kart.stats.bumperHits++;
      kart.stats.hazardHits++;
      kart.onBumper?.();
    }
    // 프레스: 눌려 있는 순간 아래에 있으면 멈춤
    for (const p of this.presses) {
      const t = ((this.time + p.phase) % p.period) / p.period;
      const downFrac = p.downSec / p.period;
      const down = t >= 0.06 && t < 0.08 + downFrac; // 내려오는 끝 ~ 눌림
      if (!down) continue;
      let dd = kart.progress - p.dist;
      if (dd > this.L / 2) dd -= this.L;
      if (dd < -this.L / 2) dd += this.L;
      if (Math.abs(dd) < 2.0 && !sim.invulnerable && sim.applyHit('eat', HAZARD_RULES.pressStunSec)) {
        kart.stats.pressHits++;
        kart.stats.hazardHits++;
      }
    }
    // 눈덩이
    for (const sb of this.snowballs) {
      if (!sb.mesh.visible) continue;
      let dd = kart.progress - sb.dist;
      if (dd > this.L / 2) dd -= this.L;
      if (dd < -this.L / 2) dd += this.L;
      const r = HAZARD_RULES.snowballRadius + 0.9;
      if (Math.abs(dd) < r && Math.abs(lateral - sb.lateral) < r && !sim.invulnerable) {
        if (sim.applyHit('eat', HAZARD_RULES.snowballStunSec)) {
          kart.stats.hazardHits++;
          const side = lateral >= sb.lateral ? 1 : -1;
          sim.push(sample.nx * side * HAZARD_RULES.snowballPush, sample.nz * side * HAZARD_RULES.snowballPush);
        }
      }
    }
    // 움직이는 블록·미니카
    for (const b of this.blocks) {
      let dd = kart.progress - b.dist;
      if (dd > this.L / 2) dd -= this.L;
      if (dd < -this.L / 2) dd += this.L;
      const r = b.size / 2 + 0.8;
      if (Math.abs(dd) < r && Math.abs(lateral - b.lateral) < r && !sim.invulnerable) {
        if (sim.applyHit('eat', HAZARD_RULES.blockStunSec)) {
          kart.stats.hazardHits++;
          const side = lateral >= b.lateral ? 1 : -1;
          sim.push(sample.nx * side * HAZARD_RULES.blockPush, sample.nz * side * HAZARD_RULES.blockPush);
        }
      }
    }
    // 번개: 내리치는 순간 반경 안
    for (const bolt of this.bolts) {
      if (bolt.flash < 0.7) continue;
      const dx = sim.x - bolt.pose.x;
      const dz = sim.z - bolt.pose.z;
      if (dx * dx + dz * dz < bolt.radius * bolt.radius && !sim.invulnerable) {
        if (sim.applyHit('cry', HAZARD_RULES.lightningCrySec)) kart.stats.hazardHits++;
      }
    }
  }

  dispose(): void {
    this.group.removeFromParent();
  }

  get debugCounts(): string {
    return `presses ${this.presses.length} snow ${this.snowballs.length} blocks ${this.blocks.length} bolts ${this.bolts.length} pads ${this.pads.length} bumpers ${this.bumpers.length} spinners ${this.spinners.length} cannons ${this.cannons.length}${this.windArrows ? ' wind' : ''}`;
  }
}


