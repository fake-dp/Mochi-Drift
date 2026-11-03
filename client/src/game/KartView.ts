import { BoxGeometry, Color, ConeGeometry, CylinderGeometry, Group, Mesh, MeshToonMaterial, SphereGeometry } from 'three';
import type { CharacterDef } from '@shared/data/characters';
import type { KartSim } from '@shared/sim/KartSim';

/**
 * 코드 생성 카트 + 캐릭터 모델 (떡 모양 카트 위의 동글한 친구).
 * 기획서 §3: 2~2.5등신, 큰 눈 + 볼터치, 툰 셰이딩.
 */
export class KartView {
  readonly root = new Group();
  /** 기울기·점프·말랑 애니메이션용 */
  private readonly body = new Group();
  private readonly wheels: Mesh[] = [];
  private readonly frontWheels: Mesh[] = [];
  private readonly flames: Mesh[] = [];
  private readonly mochi: Mesh;
  private wheelSpin = 0;
  private hopY = 0;
  private hopVel = 0;
  private squash = 0;
  private roll = 0;
  private prevX = 0;
  private prevZ = 0;
  private prevY = 0;
  private prevHeading = 0;
  private curX = 0;
  private curZ = 0;
  private curY = 0;
  private curHeading = 0;
  private steerVisual = 0;

  constructor(character: CharacterDef, shadows: boolean) {
    const tone = new Color(character.color);
    const kartColor = tone.clone().lerp(new Color('#ff8aa6'), 0.35);

    // 차체: 둥근 떡 느낌의 납작한 상자 + 앞 범퍼
    const chassis = new Mesh(new BoxGeometry(1.5, 0.45, 2.1, 1, 1, 1), new MeshToonMaterial({ color: kartColor }));
    chassis.position.y = 0.45;
    chassis.castShadow = shadows;
    const bumper = new Mesh(new SphereGeometry(0.55, 12, 8), chassis.material);
    bumper.scale.set(1.4, 0.6, 0.8);
    bumper.position.set(0, 0.42, 1.0);
    bumper.castShadow = shadows;
    const seat = new Mesh(new BoxGeometry(1.1, 0.35, 0.9), new MeshToonMaterial({ color: '#6b4e7a' }));
    seat.position.set(0, 0.75, -0.35);

    // 캐릭터: 동글한 몸 + 큰 눈 + 볼터치 (앞은 +Z)
    this.mochi = new Mesh(new SphereGeometry(0.62, 18, 14), new MeshToonMaterial({ color: character.color }));
    this.mochi.position.set(0, 1.35, -0.25);
    this.mochi.scale.set(1.05, 0.95, 1);
    this.mochi.castShadow = shadows;
    const eyeMat = new MeshToonMaterial({ color: '#2d2330' });
    const eyeGeom = new SphereGeometry(0.09, 8, 6);
    for (const sx of [-0.22, 0.22]) {
      const eye = new Mesh(eyeGeom, eyeMat);
      eye.position.set(sx, 0.12, 0.55);
      this.mochi.add(eye);
    }
    const blushMat = new MeshToonMaterial({ color: '#ff9fb6' });
    const blushGeom = new SphereGeometry(0.1, 8, 6);
    for (const sx of [-0.38, 0.38]) {
      const blush = new Mesh(blushGeom, blushMat);
      blush.scale.set(1.2, 0.7, 0.4);
      blush.position.set(sx, -0.05, 0.48);
      this.mochi.add(blush);
    }

    // 바퀴 4개
    const wheelGeom = new CylinderGeometry(0.32, 0.32, 0.3, 12);
    wheelGeom.rotateZ(Math.PI / 2);
    const wheelMat = new MeshToonMaterial({ color: '#3b2f3f' });
    for (const [x, z] of [
      [-0.85, 0.7],
      [0.85, 0.7],
      [-0.85, -0.75],
      [0.85, -0.75],
    ] as const) {
      const w = new Mesh(wheelGeom, wheelMat);
      w.position.set(x, 0.32, z);
      w.castShadow = shadows;
      this.wheels.push(w);
      if (z > 0) this.frontWheels.push(w);
      this.body.add(w);
    }

    // 부스트 불꽃 (뒤쪽 2개)
    const flameGeom = new ConeGeometry(0.22, 1.2, 8);
    flameGeom.rotateX(Math.PI / 2);
    const flameMat = new MeshToonMaterial({ color: '#ffb347', emissive: new Color('#ff7a1a'), emissiveIntensity: 1 });
    for (const x of [-0.45, 0.45]) {
      const f = new Mesh(flameGeom, flameMat);
      f.position.set(x, 0.45, -1.6);
      f.visible = false;
      this.flames.push(f);
      this.body.add(f);
    }

    this.body.add(chassis, bumper, seat, this.mochi);
    this.root.add(this.body);
  }

  /** 드리프트 시작 시 깡총 */
  hop(): void {
    this.hopVel = 3.2;
  }

  /** 고정 스텝 후 호출: 보간용 이전/현재 상태 저장 */
  syncFromSim(sim: KartSim, steer: number): void {
    this.prevX = this.curX;
    this.prevY = this.curY;
    this.prevZ = this.curZ;
    this.prevHeading = this.curHeading;
    this.curX = sim.x;
    this.curY = sim.y;
    this.curZ = sim.z;
    this.curHeading = sim.heading;
    this.steerVisual = steer;
  }

  /** 순간이동(리스폰) 시 보간이 튀지 않게 */
  snap(sim: KartSim): void {
    this.curX = this.prevX = sim.x;
    this.curY = this.prevY = sim.y;
    this.curZ = this.prevZ = sim.z;
    this.curHeading = this.prevHeading = sim.heading;
  }

  /** 렌더 프레임마다 호출 */
  update(sim: KartSim, alpha: number, dt: number): void {
    this.root.position.set(lerp(this.prevX, this.curX, alpha), lerp(this.prevY, this.curY, alpha), lerp(this.prevZ, this.curZ, alpha));
    this.root.rotation.y = lerpAngle(this.prevHeading, this.curHeading, alpha);

    // 깡총
    if (this.hopVel !== 0 || this.hopY > 0) {
      this.hopVel -= 18 * dt;
      this.hopY += this.hopVel * dt;
      if (this.hopY <= 0) {
        this.hopY = 0;
        this.hopVel = 0;
        this.squash = 0.35;
      }
    }
    // 착지 말랑
    this.squash = Math.max(0, this.squash - dt * 2.5);
    const sq = 1 - this.squash * 0.35;
    this.body.position.y = this.hopY;

    // 기울기: 드리프트 슬립 + 조향 (rotation.z > 0 이면 윗부분이 오른쪽으로 기움 = 코너 안쪽으로)
    const targetRoll = (sim.slip * 0.35 + this.steerVisual * 0.06) * Math.min(1, Math.abs(sim.speed) / 10);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 8);
    this.body.rotation.z = this.roll;
    this.body.rotation.x = -this.hopVel * 0.03;

    // 바퀴
    this.wheelSpin += (sim.speed / 0.32) * dt;
    for (const w of this.wheels) w.rotation.x = this.wheelSpin;
    const steerAngle = -this.steerVisual * 0.45;
    for (const w of this.frontWheels) w.rotation.y = steerAngle;

    // 캐릭터 말랑: 부스트 중엔 뒤로 쭉, 착지 땐 납작
    const stretch = sim.boosting ? 1.12 : 1;
    this.mochi.scale.set(1.05 * sq, 0.95 / sq, stretch);
    this.mochi.rotation.x = sim.boosting ? -0.15 : 0;

    // 불꽃
    const flameOn = sim.boosting;
    for (const f of this.flames) {
      f.visible = flameOn;
      if (flameOn) {
        const flicker = 0.8 + Math.random() * 0.4;
        f.scale.set(flicker, flicker, 1 + Math.random() * 0.5);
      }
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
