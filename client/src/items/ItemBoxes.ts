import { BoxGeometry, Color, InstancedMesh, Matrix4, MeshToonMaterial, Object3D, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEM_RULES } from '@shared/data/items';
import type { BoxPos } from '@shared/sim/ItemWorld';

/**
 * 아이템 상자 렌더링 (InstancedMesh 1 드로우콜). 획득 판정은 `ItemWorld`(shared) 가 한다.
 * 플레이어가 먹은 상자는 잠시 사라졌다 다시 나타난다 (연출).
 */
export class ItemBoxes {
  readonly mesh: InstancedMesh;
  private readonly hidden: Float32Array;
  private readonly dummy = new Object3D();
  private readonly matrix = new Matrix4();
  private time = 0;

  constructor(
    readonly boxes: BoxPos[],
    shadows: boolean,
  ) {
    this.hidden = new Float32Array(boxes.length);
    const outer = new BoxGeometry(1.1, 1.1, 1.1);
    const inner = new SphereGeometry(0.42, 10, 8);
    const geom = mergeGeometries([outer, inner], true);
    const mats = [
      new MeshToonMaterial({ color: new Color('#ffd166'), transparent: true, opacity: 0.75 }),
      new MeshToonMaterial({ color: new Color('#ff8aa6') }),
    ];
    this.mesh = new InstancedMesh(geom, mats, Math.max(1, boxes.length));
    this.mesh.count = boxes.length;
    this.mesh.castShadow = shadows;
    this.mesh.frustumCulled = false;
    this.layout();
  }

  /** 플레이어가 먹은 상자를 잠시 숨긴다 */
  hide(i: number): void {
    if (i >= 0 && i < this.hidden.length) this.hidden[i] = ITEM_RULES.boxRespawnSec;
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = 0; i < this.hidden.length; i++) if (this.hidden[i]! > 0) this.hidden[i] = Math.max(0, this.hidden[i]! - dt);
    this.layout();
  }

  private layout(): void {
    const d = this.dummy;
    this.boxes.forEach((b, i) => {
      const appear = this.hidden[i]! > 0 ? 0 : 1;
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
