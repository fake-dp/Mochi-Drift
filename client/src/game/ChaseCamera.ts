import { Vector3, type PerspectiveCamera } from 'three';
import type { KartSim } from '@shared/sim/KartSim';

const CAM = {
  distance: 9.5,
  height: 4.2,
  lookAhead: 4,
  lookHeight: 1.2,
  posSmooth: 7,
  baseFov: 62,
  boostFov: 76,
  speedFov: 6,
  fovSmooth: 5,
} as const;

/** 카트 뒤를 따라가는 추적 카메라. 부스트 시 FOV 확장, 뒤보기 지원 */
export class ChaseCamera {
  private readonly desired = new Vector3();
  private readonly target = new Vector3();
  private readonly tmp = new Vector3();
  private fov = CAM.baseFov;
  private shake = 0;
  /** 중력 반전 구간: 화면이 천천히 뒤집힌다 */
  flipped = false;
  private flipAmount = 0;

  constructor(private readonly camera: PerspectiveCamera) {
    camera.fov = CAM.baseFov;
    camera.updateProjectionMatrix();
  }

  /** 즉시 위치 맞추기 (시작·리스폰) */
  snap(sim: KartSim, visual: Vector3, heading: number): void {
    this.computeDesired(sim, visual, heading, false);
    this.camera.position.copy(this.desired);
    this.camera.lookAt(this.target);
  }

  /** 충돌 흔들림 */
  bump(strength: number): void {
    this.shake = Math.min(1, this.shake + strength);
  }

  update(sim: KartSim, visual: Vector3, heading: number, lookBack: boolean, dt: number): void {
    this.computeDesired(sim, visual, heading, lookBack);
    const k = 1 - Math.exp(-CAM.posSmooth * dt);
    this.camera.position.lerp(this.desired, k);

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 3);
      const s = this.shake * 0.25;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    // 중력 반전: 시선축을 기준으로 화면을 천천히 굴린다 (up 벡터 회전)
    this.flipAmount += ((this.flipped ? 1 : 0) - this.flipAmount) * Math.min(1, dt * 2.5);
    const roll = this.flipAmount * Math.PI;
    const fwdX = this.target.x - this.camera.position.x;
    const fwdZ = this.target.z - this.camera.position.z;
    const fl = Math.hypot(fwdX, fwdZ) || 1;
    // 시선의 좌측 수평 벡터
    const lx = fwdZ / fl;
    const lz = -fwdX / fl;
    this.camera.up.set(lx * Math.sin(roll), Math.cos(roll), lz * Math.sin(roll));
    this.camera.lookAt(this.target);

    const speedRatio = Math.min(1, Math.abs(sim.speed) / 30);
    const fovTarget = (sim.boosting ? CAM.boostFov : CAM.baseFov) + speedRatio * CAM.speedFov;
    this.fov += (fovTarget - this.fov) * Math.min(1, CAM.fovSmooth * dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.05) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  private computeDesired(sim: KartSim, visual: Vector3, heading: number, lookBack: boolean): void {
    // 차체 방향과 진행 방향을 섞어 드리프트 때 옆으로 미끄러지는 느낌을 살린다
    const moveHeading = heading + sim.slip * 0.5;
    const dir = lookBack ? -1 : 1;
    const fx = Math.sin(moveHeading) * dir;
    const fz = Math.cos(moveHeading) * dir;
    this.desired.set(visual.x - fx * CAM.distance, visual.y + CAM.height, visual.z - fz * CAM.distance);
    this.target.set(visual.x + fx * CAM.lookAhead, visual.y + CAM.lookHeight, visual.z + fz * CAM.lookAhead);
    this.tmp.copy(this.target);
  }
}
