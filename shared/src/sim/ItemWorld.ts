import { ITEMS, ITEM_RULES, ITEM_SLOTS, courageBoostDuration, rollItem, type ItemId } from '../data/items';
import type { TrackData } from '../track/types';
import type { TrackPath } from '../track/TrackPath';
import type { HitKind } from './KartSim';

/**
 * 아이템 판정 (순수 로직, Three.js·서버 비의존).
 * 1인 모드에서는 클라이언트가, 멀티에서는 서버가 같은 규칙으로 돌린다 (기획서 §10.3).
 * - 상자 획득(카트별 쿨다운) → 룰렛 → 슬롯(최대 2)
 * - 사용: 울음 폭탄(투사체), 간식 미끼(설치물), 비눗방울 보호막, 용기 부스터
 * - 투사체 이동·적중은 거리 판정. 효과 적용은 이벤트를 받은 쪽(KartSim / 서버 상태)이 한다.
 */
export interface ItemActor {
  id: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  shielded: boolean;
  invulnerable: boolean;
  /** 리스폰 중 등 판정 제외 */
  inactive: boolean;
  /** 아이템운 능력치 */
  luck: number;
  /** 트랙 샘플 힌트 */
  pathIndex: number;
}

export interface Inventory {
  slots: Array<ItemId | null>;
  /** 룰렛 남은 시간 (>0 이면 돌아가는 중) */
  rouletteTimer: number;
  /** 룰렛이 끝나면 들어갈 아이템 */
  pending: ItemId | null;
}

export type ProjectileKind = 'bomb' | 'lure';

export interface ProjectileSpawn {
  pid: number;
  kind: ProjectileKind;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

export interface ProjectileState extends ProjectileSpawn {
  age: number;
  active: boolean;
}

export type ItemWorldEvent =
  | { type: 'pickup'; id: string; box: number }
  | { type: 'roulette-done'; id: string; item: ItemId }
  | { type: 'use'; id: string; item: ItemId; spawn?: ProjectileSpawn; boostDuration?: number; shieldDuration?: number }
  | { type: 'hit'; id: string; by: string; kind: HitKind; duration: number; item: ItemId }
  | { type: 'shield-pop'; id: string; pushes: Array<{ id: string; vx: number; vz: number }> }
  | { type: 'target-hit'; id: string; targetId: number }
  | { type: 'projectile-gone'; pid: number; ownerId: string; item: ItemId };

interface Target {
  id: number;
  x: number;
  z: number;
  radius: number;
}

export interface BoxPos {
  x: number;
  y: number;
  z: number;
}

/** 트랙 데이터의 itemRows → 상자 위치 (클라이언트·서버 동일) */
export function itemBoxPositions(data: TrackData, path: TrackPath): BoxPos[] {
  const halfW = data.width / 2;
  const pose = { x: 0, y: 0, z: 0, heading: 0 };
  const out: BoxPos[] = [];
  for (const row of data.itemRows) {
    path.poseAt(row.at * path.totalLength, pose);
    const nx = Math.cos(pose.heading);
    const nz = -Math.sin(pose.heading);
    const span = (halfW - 1.8) * 2;
    for (let i = 0; i < row.count; i++) {
      const t = row.count === 1 ? 0 : i / (row.count - 1) - 0.5;
      const off = t * span;
      out.push({ x: pose.x + nx * off, y: pose.y, z: pose.z + nz * off });
    }
  }
  return out;
}

export class ItemWorld {
  readonly events: ItemWorldEvent[] = [];
  readonly projectiles: ProjectileState[] = [];
  readonly boxes: BoxPos[];
  private readonly inventories = new Map<string, Inventory>();
  private readonly cooldowns = new Map<string, Float32Array>();
  private readonly targets: Target[] = [];
  private nextTargetId = 1;
  private nextPid = 1;

  constructor(
    private readonly path: TrackPath,
    private readonly halfWidth: number,
    boxes: BoxPos[],
    private readonly rand: () => number = Math.random,
  ) {
    this.boxes = boxes;
  }

  register(id: string): void {
    this.inventories.set(id, { slots: Array.from({ length: ITEM_SLOTS }, () => null), rouletteTimer: 0, pending: null });
  }

  unregister(id: string): void {
    this.inventories.delete(id);
    this.cooldowns.delete(id);
  }

  inventory(id: string): Inventory {
    const inv = this.inventories.get(id);
    if (!inv) throw new Error(`등록되지 않은 카트: ${id}`);
    return inv;
  }

  heldItem(id: string): ItemId | null {
    const inv = this.inventories.get(id);
    return inv ? (inv.slots[0] ?? null) : null;
  }

  /** 아이템 직접 지급 (튜토리얼·디버그·서버 동기화). 빈 슬롯이 없으면 false */
  grant(id: string, item: ItemId): boolean {
    const inv = this.inventory(id);
    const empty = inv.slots.indexOf(null);
    if (empty < 0) return false;
    inv.slots[empty] = item;
    return true;
  }

  /** 슬롯을 통째로 맞춘다 (클라이언트가 서버 상태를 따라갈 때) */
  setSlots(id: string, slots: Array<ItemId | null>, rouletteTimer = 0): void {
    const inv = this.inventory(id);
    for (let i = 0; i < ITEM_SLOTS; i++) inv.slots[i] = slots[i] ?? null;
    inv.rouletteTimer = rouletteTimer;
    inv.pending = null;
  }

  /** 상자 획득 시도. 빈 슬롯이 있고 룰렛 중이 아닐 때만. @returns 상자 인덱스 또는 -1 */
  tryPickup(actor: ItemActor, rank: number, total: number): number {
    const inv = this.inventory(actor.id);
    if (inv.rouletteTimer > 0) return -1;
    if (!inv.slots.includes(null)) return -1;
    let cd = this.cooldowns.get(actor.id);
    if (!cd) {
      cd = new Float32Array(this.boxes.length);
      this.cooldowns.set(actor.id, cd);
    }
    const r2 = ITEM_RULES.boxPickupRadius ** 2;
    for (let i = 0; i < this.boxes.length; i++) {
      if (cd[i]! > 0) continue;
      const b = this.boxes[i]!;
      const d2 = (b.x - actor.x) ** 2 + (b.z - actor.z) ** 2;
      if (d2 > r2) continue;
      cd[i] = ITEM_RULES.boxRespawnSec;
      inv.pending = rollItem(rank, total, actor.luck, this.rand);
      inv.rouletteTimer = ITEM_RULES.rouletteSec;
      this.events.push({ type: 'pickup', id: actor.id, box: i });
      return i;
    }
    return -1;
  }

  /** 첫 슬롯 아이템 사용. 효과는 'use' 이벤트를 받은 쪽이 적용한다. @returns 쓴 아이템 */
  use(actor: ItemActor, rank: number, total: number): ItemId | null {
    const inv = this.inventory(actor.id);
    const item = inv.slots[0];
    if (!item) return null;
    inv.slots.shift();
    inv.slots.push(null);
    const fx = Math.sin(actor.heading);
    const fz = Math.cos(actor.heading);
    switch (item) {
      case 'cry-bomb': {
        const speed = Math.max(0, actor.speed) + ITEM_RULES.bombThrowSpeed;
        const spawn = this.spawn('bomb', actor.id, actor.x + fx * 2.2, actor.y + 1.0, actor.z + fz * 2.2, fx * speed, 5, fz * speed, ITEM_RULES.bombLifeSec);
        this.events.push({ type: 'use', id: actor.id, item, spawn });
        break;
      }
      case 'snack-lure': {
        const spawn = this.spawn('lure', actor.id, actor.x - fx * 2.6, actor.y + 0.4, actor.z - fz * 2.6, 0, 0, 0, ITEM_RULES.lureLifeSec);
        this.events.push({ type: 'use', id: actor.id, item, spawn });
        break;
      }
      case 'bubble-shield':
        this.events.push({ type: 'use', id: actor.id, item, shieldDuration: ITEMS['bubble-shield'].duration });
        break;
      case 'courage-boost':
        this.events.push({ type: 'use', id: actor.id, item, boostDuration: courageBoostDuration(rank, total) });
        break;
      default:
        this.events.push({ type: 'use', id: actor.id, item });
        break;
    }
    return item;
  }

  /** 서버가 알려준 투사체를 그대로 만든다 (클라이언트 미러링) */
  spawnFrom(spawn: ProjectileSpawn): void {
    const p = this.allocate();
    Object.assign(p, spawn, { age: 0, active: true });
    this.nextPid = Math.max(this.nextPid, spawn.pid + 1);
  }

  private spawn(kind: ProjectileKind, ownerId: string, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number): ProjectileSpawn {
    const p = this.allocate();
    p.pid = this.nextPid++;
    p.kind = kind;
    p.ownerId = ownerId;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.age = 0;
    p.active = true;
    return { pid: p.pid, kind, ownerId, x, y, z, vx, vy, vz, life };
  }

  private allocate(): ProjectileState {
    let p = this.projectiles.find((q) => !q.active);
    if (!p) {
      p = { pid: 0, kind: 'bomb', ownerId: '', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, age: 0, active: false };
      this.projectiles.push(p);
    }
    return p;
  }

  addTarget(x: number, z: number, radius = 1.8): number {
    const id = this.nextTargetId++;
    this.targets.push({ id, x, z, radius });
    return id;
  }

  removeTarget(id: number): void {
    const i = this.targets.findIndex((t) => t.id === id);
    if (i >= 0) this.targets.splice(i, 1);
  }

  get activeProjectiles(): number {
    return this.projectiles.filter((p) => p.active).length;
  }

  /**
   * 룰렛·쿨다운·투사체 이동·적중 판정.
   * @param decide false 면 투사체 이동만 (클라이언트 미러링: 적중은 서버가 알려준다)
   */
  update(dt: number, actors: readonly ItemActor[], decide = true): void {
    // 쿨다운
    for (const cd of this.cooldowns.values()) {
      for (let i = 0; i < cd.length; i++) if (cd[i]! > 0) cd[i] = Math.max(0, cd[i]! - dt);
    }
    // 룰렛
    for (const [id, inv] of this.inventories) {
      if (inv.rouletteTimer > 0) {
        inv.rouletteTimer = Math.max(0, inv.rouletteTimer - dt);
        if (inv.rouletteTimer <= 0 && inv.pending) {
          const empty = inv.slots.indexOf(null);
          if (empty >= 0) inv.slots[empty] = inv.pending;
          const item = inv.pending;
          inv.pending = null;
          this.events.push({ type: 'roulette-done', id, item });
        }
      }
    }

    const justHit = new Set<string>();
    for (const p of this.projectiles) {
      if (!p.active) continue;
      p.age += dt;
      p.life -= dt;
      if (p.kind === 'bomb') {
        p.vy -= 9 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.y < 0.45) {
          p.y = 0.45;
          p.vy = Math.abs(p.vy) * 0.35; // 통통 튀며 굴러간다
          p.vx *= 0.85;
          p.vz *= 0.85;
        }
        // 벽 밖이면 소멸
        const owner = actors.find((a) => a.id === p.ownerId);
        const idx = this.path.nearestIndex(p.x, p.z, owner?.pathIndex, 60);
        if (Math.abs(this.path.lateralOffset(p.x, p.z, idx)) > this.halfWidth + 0.3) p.life = 0;
      }

      if (decide && p.life > 0) {
        // 표적 (폭탄만)
        if (p.kind === 'bomb') {
          for (const t of this.targets) {
            const dx = t.x - p.x;
            const dz = t.z - p.z;
            if (dx * dx + dz * dz <= (t.radius + 0.4) ** 2) {
              this.events.push({ type: 'target-hit', id: p.ownerId, targetId: t.id });
              p.life = 0;
              break;
            }
          }
        }
        // 카트 적중
        const radius = p.kind === 'bomb' ? ITEM_RULES.bombHitRadius : ITEM_RULES.lureHitRadius;
        for (const a of actors) {
          if (p.life <= 0) break;
          if (a.inactive || justHit.has(a.id)) continue;
          if (a.id === p.ownerId && p.age < (p.kind === 'bomb' ? 0.4 : 1.5)) continue;
          const dx = a.x - p.x;
          const dz = a.z - p.z;
          if (dx * dx + dz * dz > radius * radius) continue;
          if (a.invulnerable) break; // 무적이면 통과
          if (a.shielded) {
            this.events.push({ type: 'shield-pop', id: a.id, pushes: this.popPushes(a, actors) });
            justHit.add(a.id);
            p.life = 0;
            break;
          }
          const kind: HitKind = p.kind === 'bomb' ? 'cry' : 'eat';
          const item: ItemId = p.kind === 'bomb' ? 'cry-bomb' : 'snack-lure';
          this.events.push({ type: 'hit', id: a.id, by: p.ownerId, kind, duration: ITEMS[item].duration, item });
          justHit.add(a.id);
          p.life = 0;
          break;
        }
      }

      if (p.life <= 0) {
        p.active = false;
        this.events.push({ type: 'projectile-gone', pid: p.pid, ownerId: p.ownerId, item: p.kind === 'bomb' ? 'cry-bomb' : 'snack-lure' });
      }
    }
  }

  /** 서버가 알려준 투사체 소멸 (클라이언트 미러링) */
  removeProjectile(pid: number): void {
    const p = this.projectiles.find((q) => q.active && q.pid === pid);
    if (p) p.active = false;
  }

  /** 보호막 터질 때 주변을 밀치는 벡터 */
  popPushes(center: ItemActor, actors: readonly ItemActor[]): Array<{ id: string; vx: number; vz: number }> {
    const r = ITEM_RULES.shieldPopRadius;
    const out: Array<{ id: string; vx: number; vz: number }> = [];
    for (const o of actors) {
      if (o.id === center.id) continue;
      const dx = o.x - center.x;
      const dz = o.z - center.z;
      const d = Math.hypot(dx, dz);
      if (d > r || d < 1e-3) continue;
      const k = (1 - d / r) * ITEM_RULES.shieldPopPush;
      out.push({ id: o.id, vx: (dx / d) * k, vz: (dz / d) * k });
    }
    return out;
  }

  drainEvents(): ItemWorldEvent[] {
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }
}
