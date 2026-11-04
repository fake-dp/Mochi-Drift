import type { Material, Mesh } from 'three';
import type { CharacterDef } from '@shared/data/characters';
import { getSkin } from '@shared/data/skins';
import { KartSim } from '@shared/sim/KartSim';
import { KartView } from './KartView';

/** 타임어택 고스트 기록: 0.1초 간격 [x, y, z, heading] 평탄 배열 */
export interface GhostData {
  characterId: string;
  skinId: string;
  interval: number;
  samples: number[];
  time: number;
}

export const GHOST_INTERVAL = 0.1;

/** 고스트 기록기: 레이스 중 일정 간격으로 위치를 모은다 */
export class GhostRecorder {
  readonly samples: number[] = [];
  private acc = 0;

  record(dt: number, x: number, y: number, z: number, heading: number): void {
    this.acc += dt;
    // 고정 스텝(1/60) 6번 = 0.0999… 이므로 오차 허용. 남는 시간은 이월해 간격이 밀리지 않게 한다.
    if (this.samples.length === 0 || this.acc >= GHOST_INTERVAL - 1e-4) {
      this.acc = this.samples.length === 0 ? 0 : this.acc - GHOST_INTERVAL;
      this.samples.push(Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(z * 100) / 100, Math.round(heading * 1000) / 1000);
    }
  }
}

/** 반투명 고스트 카트: 기록을 레이스 시간에 맞춰 재생 */
export class GhostKart {
  readonly view: KartView;
  readonly sim: KartSim;

  constructor(
    character: CharacterDef,
    readonly data: GhostData,
    shadows: boolean,
  ) {
    this.sim = new KartSim(character);
    this.view = new KartView(character, shadows, getSkin(data.skinId));
    // 반투명 처리 (머티리얼을 복제해 공유 머티리얼은 건드리지 않는다)
    this.view.root.traverse((obj) => {
      const mesh = obj as Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = mats.map((m: Material) => {
        const c = m.clone();
        c.transparent = true;
        c.opacity = 0.4;
        c.depthWrite = false;
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
      mesh.castShadow = false;
    });
  }

  /** 레이스 시간 → 보간 위치 */
  update(raceTime: number, frameDt: number): void {
    const s = this.data.samples;
    const n = s.length / 4;
    if (n === 0) return;
    const t = Math.max(0, raceTime / this.data.interval);
    const i0 = Math.min(n - 1, Math.floor(t));
    const i1 = Math.min(n - 1, i0 + 1);
    const k = Math.min(1, t - i0);
    const a = i0 * 4;
    const b = i1 * 4;
    this.sim.x = s[a]! + (s[b]! - s[a]!) * k;
    this.sim.y = s[a + 1]! + (s[b + 1]! - s[a + 1]!) * k;
    this.sim.z = s[a + 2]! + (s[b + 2]! - s[a + 2]!) * k;
    let dh = s[b + 3]! - s[a + 3]!;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    this.sim.heading = s[a + 3]! + dh * k;
    this.sim.speed = 20;
    this.view.syncFromSim(this.sim, 0);
    this.view.snap(this.sim);
    this.view.update(this.sim, 1, frameDt);
  }
}
