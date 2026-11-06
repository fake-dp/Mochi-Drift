import type { CharacterDef } from '@shared/data/characters';
import type { KartSkin } from '@shared/data/skins';
import { KartSim } from '@shared/sim/KartSim';
import { INTERPOLATION_DELAY_MS } from '@shared/config/network';
import { KartView } from './KartView';
import type { NetPlayer } from '../net/NetClient';

interface Snapshot {
  t: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  slip: number;
}

/**
 * 다른 플레이어(또는 다른 클라이언트가 조종하는 봇)의 카트.
 * 서버 스냅샷을 100ms 지연 버퍼에 넣고 보간해서 보여준다 (기획서 §10.3).
 * 물리 바디는 없고(충돌은 각자 로컬), 상태 플래그(드리프트·부스트·울음 등)는 그대로 반영한다.
 */
export class RemoteKart {
  readonly sim: KartSim;
  readonly view: KartView;
  name: string;
  /** ItemKart 인터페이스 호환 */
  readonly netId: string;
  readonly isPlayer = false;
  readonly respawnTimer = 0;
  pathIndex = 0;
  progress = 0;
  rank = 1;
  underRoof = false;
  private readonly buffer: Snapshot[] = [];
  private lastX = NaN;
  private lastZ = NaN;
  private lastHeading = 0;

  constructor(
    readonly id: string,
    readonly character: CharacterDef,
    shadows: boolean,
    skin?: KartSkin,
  ) {
    this.sim = new KartSim(character);
    this.view = new KartView(character, shadows, skin);
    this.name = character.name;
    this.netId = id;
  }

  /** 서버 상태가 바뀌었을 때(또는 매 스텝) 호출. 같은 위치면 스냅샷을 추가하지 않는다 */
  push(p: NetPlayer, serverNow: number): void {
    this.sim.drifting = p.drifting;
    this.sim.driftLevel = p.driftLevel as 0 | 1 | 2 | 3;
    this.sim.boostTimer = p.boosting ? 1 : 0;
    this.sim.cryTimer = p.crying ? 1 : 0;
    this.sim.stunTimer = p.stunned ? 1 : 0;
    this.sim.shieldTimer = p.shielded ? 2 : 0;
    this.sim.blanketTimer = p.blanketed ? 1 : 0;
    this.sim.hugTimer = p.hugged ? 1 : 0;
    this.sim.napTimer = p.napping ? 1 : 0;
    this.sim.friendTimer = p.friend ? 1 : 0;
    this.sim.floatTimer = p.floating ? 1 : 0;
    this.sim.stickyTimer = p.sticky ? 1 : 0;
    this.sim.wetTimer = p.wet ? 1 : 0;
    this.sim.magnetTimer = p.magnet ? 1 : 0;
    this.rank = p.rank;
    if (p.x === this.lastX && p.z === this.lastZ && p.heading === this.lastHeading) return;
    this.lastX = p.x;
    this.lastZ = p.z;
    this.lastHeading = p.heading;
    this.buffer.push({ t: serverNow, x: p.x, y: p.y, z: p.z, heading: p.heading, speed: p.speed, slip: p.slip });
    if (this.buffer.length > 30) this.buffer.shift();
  }

  /** 순간이동 (출발 그리드 배치 등) */
  snapTo(x: number, y: number, z: number, heading: number): void {
    this.buffer.length = 0;
    this.sim.x = x;
    this.sim.y = y;
    this.sim.z = z;
    this.sim.heading = heading;
    this.view.snap(this.sim);
  }

  /** 고정 스텝: 지연 시각의 보간 위치를 sim 에 쓰고 뷰에 동기화 */
  step(serverNow: number): void {
    const t = serverNow - INTERPOLATION_DELAY_MS;
    const buf = this.buffer;
    if (buf.length === 0) {
      this.view.syncFromSim(this.sim, 0);
      return;
    }
    let a = buf[0]!;
    let b = buf[buf.length - 1]!;
    for (let i = 0; i < buf.length - 1; i++) {
      if (buf[i]!.t <= t && buf[i + 1]!.t >= t) {
        a = buf[i]!;
        b = buf[i + 1]!;
        break;
      }
    }
    let k = b.t === a.t ? 1 : (t - a.t) / (b.t - a.t);
    // 버퍼 끝을 넘어가면 마지막 두 스냅샷으로 짧게 외삽 (최대 150ms)
    if (t > b.t) k = Math.min(1 + 0.15 / Math.max(0.05, (b.t - a.t) / 1000), k);
    k = Math.max(0, k);
    this.sim.x = a.x + (b.x - a.x) * k;
    this.sim.y = a.y + (b.y - a.y) * k;
    this.sim.z = a.z + (b.z - a.z) * k;
    this.sim.heading = lerpAngle(a.heading, b.heading, Math.min(1, k));
    this.sim.speed = b.speed;
    this.sim.slip = a.slip + (b.slip - a.slip) * Math.min(1, k);
    // 오래된 스냅샷 정리
    while (buf.length > 2 && buf[1]!.t < t - 500) buf.shift();
    this.view.syncFromSim(this.sim, 0);
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
