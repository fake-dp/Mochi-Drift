import type RAPIER_NS from '@dimforge/rapier3d';

type RapierModule = typeof RAPIER_NS;
let RAPIER: RapierModule | null = null;

let loading: Promise<RapierModule> | null = null;

/** Rapier(.wasm 약 3 MB, gzip 1.2 MB)는 레이스가 시작될 때 처음 한 번만 동적으로 불러온다 (첫 로딩 분리) */
export function loadRapier(): Promise<RapierModule> {
  if (RAPIER) return Promise.resolve(RAPIER);
  loading ??= import('@dimforge/rapier3d').then((mod) => {
    RAPIER = mod.default;
    return RAPIER;
  });
  return loading;
}

/**
 * Rapier 래퍼 — 충돌·벽·바닥 판정 전용 (기획서 §5.1).
 * 카트 속도는 KartSim 이 결정하고, 여기서는 그 속도를 바디에 넣고 벽에 막힌 결과를 돌려준다.
 */
export class Physics {
  readonly world: RAPIER_NS.World;
  private readonly R: RapierModule;
  private readonly downRay: RAPIER_NS.Ray;

  private constructor(R: RapierModule, world: RAPIER_NS.World) {
    this.R = R;
    this.world = world;
    this.downRay = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  }

  static async create(fixedDt: number): Promise<Physics> {
    const R = await loadRapier();
    const world = new R.World({ x: 0, y: -24, z: 0 });
    world.timestep = fixedDt;
    return new Physics(R, world);
  }

  /**
   * 정적 삼각형 메시 콜라이더.
   * - 벽: 실제 충돌(solid)
   * - 도로·바닥: sensor — 카트와 접촉력은 없고 지면 레이캐스트에만 잡힌다 (카트 높이는 레이캐스트로 직접 제어)
   */
  addStaticTrimesh(vertices: Float32Array, indices: Uint32Array, opts: { sensor: boolean }): RAPIER_NS.Collider {
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed());
    const desc = this.R.ColliderDesc.trimesh(vertices, indices).setFriction(0).setRestitution(0.05).setSensor(opts.sensor);
    return this.world.createCollider(desc, body);
  }

  /** 정적 바닥 상자 (잔디 평면, sensor) */
  addGroundBox(hx: number, hy: number, hz: number, x: number, y: number, z: number): RAPIER_NS.Collider {
    const body = this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(x, y, z));
    return this.world.createCollider(this.R.ColliderDesc.cuboid(hx, hy, hz).setSensor(true), body);
  }

  /** 카트 바디: 회전 고정 공 모양 동적 바디. 중력은 끄고 높이는 레이캐스트로 제어한다 */
  createKartBody(x: number, y: number, z: number, radius: number, mass: number): RAPIER_NS.RigidBody {
    const body = this.world.createRigidBody(
      this.R.RigidBodyDesc.dynamic().setTranslation(x, y, z).lockRotations().setCcdEnabled(true).setLinearDamping(0).setGravityScale(0),
    );
    this.world.createCollider(this.R.ColliderDesc.ball(radius).setMass(mass).setFriction(0).setRestitution(0.1), body);
    return body;
  }

  step(): void {
    this.world.step();
  }

  /** 아래 방향 레이캐스트: 지면까지 거리와 법선. 없으면 null */
  raycastDown(x: number, y: number, z: number, maxDist: number, exclude?: RAPIER_NS.RigidBody): { distance: number; nx: number; ny: number; nz: number } | null {
    this.downRay.origin.x = x;
    this.downRay.origin.y = y;
    this.downRay.origin.z = z;
    const hit = this.world.castRayAndGetNormal(this.downRay, maxDist, true, undefined, undefined, undefined, exclude);
    if (!hit) return null;
    return { distance: hit.timeOfImpact, nx: hit.normal.x, ny: hit.normal.y, nz: hit.normal.z };
  }

  dispose(): void {
    this.world.free();
  }
}
