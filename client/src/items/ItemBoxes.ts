import { BoxGeometry, Color, InstancedMesh, Matrix4, MeshToonMaterial, Object3D, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEM_RULES } from '@shared/data/items';
import type { TrackData, TrackPath } from '@shared/track';

interface BoxState {
  x: number;
  y: number;
  z: number;
  /** 시각적 리스폰 대기 시간 (플레이어가 먹었을 때만 잠시 사라진다) */
  hidden: number;
}

/**
 * 아이템 상자: 트랙 데이터의 itemRows 위치에 가로로 줄지어 놓는다 (InstancedMesh 1 드로우콜).
 * 획득은 **카트별 쿨다운**: 같은 카트는 같은 상자를 boxRespawnSec 안에 다시 못 먹지만, 뒤따라오는
 * 다른 카트는 먹을 수 있다 (8대가 한 줄로 몰려와도 뒷순위가 빈손이 되지 않도록, 기획서 §13 결정).
 */
export class ItemBoxes {
  readonly mesh: InstancedMesh;
  readonly boxes: BoxState[] = [];
  private readonly cooldowns = new Map<unknown, Float32Array>();
  private readonly dummy = new Object3D();
  private readonly matrix = new Matrix4();
  private time = 0;

  constructor(data: TrackData, path: TrackPath, shadows: boolean) {
    const halfW = data.width / 2;
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    for (const row of data.itemRows) {
      path.poseAt(row.at * path.totalLength, pose);
      const nx = Math.cos(pose.heading);
      const nz = -Math.sin(pose.heading);
      const span = (halfW - 1.8) * 2;
      for (let i = 0; i < row.count; i++) {
        const t = row.count === 1 ? 0 : i / (row.count - 1) - 0.5;
        const off = t * span;
        this.boxes.push({ x: pose.x + nx * off, y: pose.y, z: pose.z + nz * off, hidden: 0 });
      }
    }
    // 둥근 상자 + 안쪽 작은 공 (병합)
    const outer = new BoxGeometry(1.1, 1.1, 1.1);
    const inner = new SphereGeometry(0.42, 10, 8);
    const geom = mergeGeometries([outer, inner], true);
    const mats = [
      new MeshToonMaterial({ color: new Color('#ffd166'), transparent: true, opacity: 0.75 }),
      new MeshToonMaterial({ color: new Color('#ff8aa6') }),
    ];
    this.mesh = new InstancedMesh(geom, mats, Math.max(1, this.boxes.length));
    this.mesh.count = this.boxes.length;
    this.mesh.castShadow = shadows;
    this.mesh.frustumCulled = false;
    this.layout();
  }

  get count(): number {
    return this.boxes.length;
  }

  /**
   * 위치가 상자 안에 있고 그 카트의 쿨다운이 끝났으면 인덱스를 돌려주고 쿨다운을 건다.
   * @param who 카트 식별자 (객체)
   * @param hideVisual true 면 상자를 잠시 숨긴다 (플레이어 연출)
   */
  tryPickup(who: unknown, x: number, z: number, hideVisual: boolean): number {
    let cd = this.cooldowns.get(who);
    if (!cd) {
      cd = new Float32Array(this.boxes.length);
      this.cooldowns.set(who, cd);
    }
    const r2 = ITEM_RULES.boxPickupRadius ** 2;
    for (let i = 0; i < this.boxes.length; i++) {
      if (cd[i]! > 0) continue;
      const b = this.boxes[i]!;
      const d2 = (b.x - x) ** 2 + (b.z - z) ** 2;
      if (d2 <= r2) {
        cd[i] = ITEM_RULES.boxRespawnSec;
        if (hideVisual) b.hidden = ITEM_RULES.boxRespawnSec;
        return i;
      }
    }
    return -1;
  }

  update(dt: number): void {
    this.time += dt;
    for (const b of this.boxes) if (b.hidden > 0) b.hidden = Math.max(0, b.hidden - dt);
    for (const cd of this.cooldowns.values()) {
      for (let i = 0; i < cd.length; i++) if (cd[i]! > 0) cd[i] = Math.max(0, cd[i]! - dt);
    }
    this.layout();
  }

  private layout(): void {
    const d = this.dummy;
    this.boxes.forEach((b, i) => {
      // 숨겨진 상자는 0 → 다시 나타날 때 0.4초 동안 커진다
      const appear = b.hidden > 0 ? 0 : 1;
      d.position.set(b.x, b.y + 1.1 + Math.sin(this.time * 2 + i) * 0.12, b.z);
      d.rotation.set(this.time * 0.9 + i, this.time * 1.3 + i * 0.7, 0);
      d.scale.setScalar(appear);
      d.updateMatrix();
      this.matrix.copy(d.matrix);
      this.mesh.setMatrixAt(i, this.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
