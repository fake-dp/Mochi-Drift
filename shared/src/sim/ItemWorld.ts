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
  /** 트랙 진행 거리 (m) — 앞/뒤 판단·지붕 판정 */
  progress: number;
  /** 현재 순위 (낮잠 구름 대상 선정) */
  rank: number;
  /** 지붕 아래인지 (낮잠 구름 해제) */
  underRoof: boolean;
}

export interface Inventory {
  slots: Array<ItemId | null>;
  /** 룰렛 남은 시간 (>0 이면 돌아가는 중) */
  rouletteTimer: number;
  /** 룰렛이 끝나면 들어갈 아이템 */
  pending: ItemId | null;
}

export type ProjectileKind = 'bomb' | 'lure' | 'blanket' | 'bubble' | 'honey';

/** 투사체 종류 → 아이템 */
export function itemOfKind(kind: ProjectileKind): ItemId {
  switch (kind) {
    case 'bomb':
      return 'cry-bomb';
    case 'blanket':
      return 'blanket';
    case 'bubble':
      return 'bubble-gun';
    case 'honey':
      return 'honey-pot';
    default:
      return 'snack-lure';
  }
}

export interface ProjectileSpawn {
  pid: number;
  kind: ProjectileKind;
  ownerId: string;
  /** 이불: 추적 대상 */
  targetId?: string;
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
  /** 꿀단지: 땅에 떨어져 웅덩이가 됐는지 */
  landed: boolean;
}

export type ItemWorldEvent =
  | { type: 'pickup'; id: string; box: number }
  | { type: 'roulette-done'; id: string; item: ItemId }
  | { type: 'use'; id: string; item: ItemId; spawn?: ProjectileSpawn; spawns?: ProjectileSpawn[]; boostDuration?: number; shieldDuration?: number; friendDuration?: number; magnetDuration?: number; cloudTarget?: string }
  | { type: 'cloud'; id: string; ownerId: string; active: boolean }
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

/** 낮잠 구름: 대상 머리 위를 따라다니며 주기적으로 졸음 */
export interface CloudState {
  targetId: string;
  ownerId: string;
  life: number;
  pulseTimer: number;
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
  readonly clouds: CloudState[] = [];
  readonly boxes: BoxPos[];
  private readonly inventories = new Map<string, Inventory>();
  private readonly cooldowns = new Map<string, Float32Array>();
  private readonly targets: Target[] = [];
  private nextTargetId = 1;
  private nextPid = 1;
  /** 마지막 update 의 액터 (use 에서 대상 찾기) */
  private lastActors: readonly ItemActor[] = [];
  /** 친구 소환 진행 중 (앞 방해물 제거) */
  private readonly friendTimers = new Map<string, number>();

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
      case 'blanket': {
        // 바로 앞 차를 찾아 추적. 없으면 그냥 앞으로 날아간다
        const target = this.nearestAhead(actor, ITEM_RULES.blanketSeekRange);
        const spawn = this.spawn('blanket', actor.id, actor.x + fx * 2.0, actor.y + 1.2, actor.z + fz * 2.0, fx * ITEM_RULES.blanketSpeed, 0, fz * ITEM_RULES.blanketSpeed, ITEM_RULES.blanketLifeSec);
        if (target) {
          spawn.targetId = target.id;
          const p = this.projectiles.find((q) => q.pid === spawn.pid);
          if (p) p.targetId = target.id;
        }
        this.events.push({ type: 'use', id: actor.id, item, spawn });
        break;
      }
      case 'hug': {
        // 가장 가까운 옆 차에 달라붙는다 (보호막·무적이면 실패)
        const target = this.nearestWithin(actor, ITEM_RULES.hugRange);
        if (target && !target.invulnerable) {
          if (target.shielded) {
            this.events.push({ type: 'shield-pop', id: target.id, pushes: this.popPushes(target, this.lastActors) });
          } else {
            this.events.push({ type: 'hit', id: target.id, by: actor.id, kind: 'hug', duration: ITEMS.hug.duration, item });
          }
          this.events.push({ type: 'use', id: actor.id, item, boostDuration: ITEM_RULES.hugUserBoostSec });
        } else {
          this.events.push({ type: 'use', id: actor.id, item });
        }
        break;
      }
      case 'nap-cloud': {
        // 1등(자기가 1등이면 바로 앞 순위) 머리 위에 구름
        const leader = this.lastActors.filter((a) => a.id !== actor.id && !a.inactive).sort((a, b) => a.rank - b.rank)[0];
        if (leader) {
          this.clouds.push({ targetId: leader.id, ownerId: actor.id, life: ITEMS['nap-cloud'].duration, pulseTimer: 0.2 });
          this.events.push({ type: 'use', id: actor.id, item, cloudTarget: leader.id });
          this.events.push({ type: 'cloud', id: leader.id, ownerId: actor.id, active: true });
        } else {
          this.events.push({ type: 'use', id: actor.id, item });
        }
        break;
      }
      case 'friend-call':
        this.events.push({ type: 'use', id: actor.id, item, friendDuration: ITEMS['friend-call'].duration });
        this.friendTimers.set(actor.id, ITEMS['friend-call'].duration);
        break;
      case 'bubble-gun': {
        // 부채꼴로 세 발
        const spawns: ProjectileSpawn[] = [];
        const n = ITEM_RULES.bubbleCount;
        for (let i = 0; i < n; i++) {
          const ang = actor.heading + (i - (n - 1) / 2) * ITEM_RULES.bubbleSpread;
          const bx = Math.sin(ang);
          const bz = Math.cos(ang);
          const sp = Math.max(0, actor.speed) * 0.5 + ITEM_RULES.bubbleSpeed;
          spawns.push(this.spawn('bubble', actor.id, actor.x + fx * 2.2, actor.y + 1.0, actor.z + fz * 2.2, bx * sp, 0, bz * sp, ITEM_RULES.bubbleLifeSec));
        }
        this.events.push({ type: 'use', id: actor.id, item, spawns });
        break;
      }
      case 'honey-pot': {
        // 카트 속도의 절반 + 투척 속도로 짧게 던진다 (약 1초 뒤 착지)
        const sp = Math.max(0, actor.speed) * 0.5 + ITEM_RULES.honeyThrowSpeed;
        const spawn = this.spawn('honey', actor.id, actor.x + fx * 2.2, actor.y + 1.0, actor.z + fz * 2.2, fx * sp, 5, fz * sp, ITEM_RULES.honeyLifeSec);
        this.events.push({ type: 'use', id: actor.id, item, spawn });
        break;
      }
      case 'magnet':
        this.events.push({ type: 'use', id: actor.id, item, magnetDuration: ITEMS.magnet.duration });
        break;
      case 'rain-shower': {
        // 나보다 앞 순위 전부에게 소나기 (보호막이면 터뜨리고, 무적이면 통과)
        this.events.push({ type: 'use', id: actor.id, item });
        for (const a of this.lastActors) {
          if (a.id === actor.id || a.inactive || a.rank >= actor.rank) continue;
          if (a.invulnerable) continue;
          if (a.shielded) this.events.push({ type: 'shield-pop', id: a.id, pushes: this.popPushes(a, this.lastActors) });
          else this.events.push({ type: 'hit', id: a.id, by: actor.id, kind: 'wet', duration: ITEMS['rain-shower'].duration, item });
        }
        break;
      }
      default:
        this.events.push({ type: 'use', id: actor.id, item });
        break;
    }
    return item;
  }

  /** 진행 방향 기준 앞쪽(최대 range m)에서 가장 가까운 카트 (자석 대상 찾기에도 쓴다) */
  nearestAhead(actor: ItemActor, range: number): ItemActor | null {
    let best: ItemActor | null = null;
    let bestD = Infinity;
    const L = this.path.totalLength;
    for (const a of this.lastActors) {
      if (a.id === actor.id || a.inactive) continue;
      let d = a.progress - actor.progress;
      if (d < -L / 2) d += L;
      if (d > L / 2) d -= L;
      if (d > 1 && d < range && d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  }

  /** 거리 range 안에서 가장 가까운 카트 (방향 무관) */
  private nearestWithin(actor: ItemActor, range: number): ItemActor | null {
    let best: ItemActor | null = null;
    let bestD = range * range;
    for (const a of this.lastActors) {
      if (a.id === actor.id || a.inactive) continue;
      const d2 = (a.x - actor.x) ** 2 + (a.z - actor.z) ** 2;
      if (d2 < bestD) {
        bestD = d2;
        best = a;
      }
    }
    return best;
  }

  /** 서버가 알려준 구름을 그대로 만든다/지운다 (클라이언트 미러링) */
  setCloud(targetId: string, ownerId: string, active: boolean): void {
    const i = this.clouds.findIndex((c) => c.targetId === targetId);
    if (active && i < 0) this.clouds.push({ targetId, ownerId, life: ITEMS['nap-cloud'].duration, pulseTimer: 0.2 });
    if (!active && i >= 0) this.clouds.splice(i, 1);
  }

  /** 서버가 알려준 투사체를 그대로 만든다 (클라이언트 미러링) */
  spawnFrom(spawn: ProjectileSpawn): void {
    const p = this.allocate();
    Object.assign(p, spawn, { age: 0, active: true, landed: false });
    this.nextPid = Math.max(this.nextPid, spawn.pid + 1);
  }

  private spawn(kind: ProjectileKind, ownerId: string, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number): ProjectileSpawn {
    const p = this.allocate();
    p.pid = this.nextPid++;
    p.kind = kind;
    p.ownerId = ownerId;
    delete p.targetId;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.age = 0;
    p.active = true;
    p.landed = false;
    return { pid: p.pid, kind, ownerId, x, y, z, vx, vy, vz, life };
  }

  private allocate(): ProjectileState {
    let p = this.projectiles.find((q) => !q.active);
    if (!p) {
      p = { pid: 0, kind: 'bomb', ownerId: '', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, age: 0, active: false, landed: false };
      this.projectiles.push(p);
    }
    delete p.targetId;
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
    this.lastActors = actors;
    // 친구 소환: 앞쪽 방해물(투사체·설치물) 제거
    for (const [id, t] of this.friendTimers) {
      const left = t - dt;
      if (left <= 0) {
        this.friendTimers.delete(id);
        continue;
      }
      this.friendTimers.set(id, left);
      const me = actors.find((a) => a.id === id);
      if (!me || !decide) continue;
      const fx = Math.sin(me.heading);
      const fz = Math.cos(me.heading);
      for (const p of this.projectiles) {
        if (!p.active || p.ownerId === id) continue;
        const dx = p.x - me.x;
        const dz = p.z - me.z;
        const ahead = dx * fx + dz * fz;
        if (ahead > -1 && ahead < ITEM_RULES.friendClearAhead && Math.abs(dx * fz - dz * fx) < 5) p.life = 0;
      }
    }
    // 낮잠 구름
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i]!;
      c.life -= dt;
      const target = actors.find((a) => a.id === c.targetId);
      const gone = c.life <= 0 || !target || target.inactive || target.underRoof;
      if (gone) {
        this.clouds.splice(i, 1);
        if (decide) this.events.push({ type: 'cloud', id: c.targetId, ownerId: c.ownerId, active: false });
        continue;
      }
      if (!decide) continue;
      c.pulseTimer -= dt;
      if (c.pulseTimer <= 0) {
        c.pulseTimer = ITEM_RULES.napPulseEverySec;
        if (!target.invulnerable && !target.shielded) {
          this.events.push({ type: 'hit', id: target.id, by: c.ownerId, kind: 'nap', duration: ITEM_RULES.napPulseSec, item: 'nap-cloud' });
        } else if (target.shielded) {
          this.events.push({ type: 'shield-pop', id: target.id, pushes: this.popPushes(target, actors) });
          this.clouds.splice(i, 1);
          this.events.push({ type: 'cloud', id: c.targetId, ownerId: c.ownerId, active: false });
        }
      }
    }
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
      if (p.kind === 'blanket') {
        // 대상을 향해 서서히 방향을 튼다 (날아가는 이불)
        const target = p.targetId ? actors.find((a) => a.id === p.targetId) : undefined;
        if (target && !target.inactive) {
          const dx = target.x - p.x;
          const dz = target.z - p.z;
          const d = Math.hypot(dx, dz) || 1;
          const k = Math.min(1, ITEM_RULES.blanketTurn * dt);
          const sp = ITEM_RULES.blanketSpeed;
          p.vx += ((dx / d) * sp - p.vx) * k;
          p.vz += ((dz / d) * sp - p.vz) * k;
          p.y += (target.y + 1.2 - p.y) * Math.min(1, 4 * dt);
        }
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        const owner = actors.find((a) => a.id === p.ownerId);
        const idx = this.path.nearestIndex(p.x, p.z, owner?.pathIndex, 80);
        if (Math.abs(this.path.lateralOffset(p.x, p.z, idx)) > this.halfWidth + 3) p.life = 0;
      } else if (p.kind === 'bubble') {
        // 둥실 떠서 직진, 벽 밖이면 터진다
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y += Math.sin(p.age * 6) * 0.4 * dt;
        const owner = actors.find((a) => a.id === p.ownerId);
        const idx = this.path.nearestIndex(p.x, p.z, owner?.pathIndex, 60);
        if (Math.abs(this.path.lateralOffset(p.x, p.z, idx)) > this.halfWidth + 0.3) p.life = 0;
      } else if (p.kind === 'honey' && !p.landed) {
        p.vy -= 9 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const owner = actors.find((a) => a.id === p.ownerId);
        const idx = this.path.nearestIndex(p.x, p.z, owner?.pathIndex, 60);
        const sm = this.path.samples[idx]!;
        const lat = this.path.lateralOffset(p.x, p.z, idx);
        const edge = this.halfWidth - 0.5;
        if (Math.abs(lat) > edge || p.y <= 0.35 + sm.y) {
          // 착지 → 웅덩이. 도로 밖으로 나가면 가장자리에 떨어뜨린다
          const clamped = Math.max(-edge, Math.min(edge, lat));
          p.x = sm.x + sm.nx * clamped;
          p.z = sm.z + sm.nz * clamped;
          p.landed = true;
          p.y = sm.y + 0.3;
          p.vx = p.vy = p.vz = 0;
        }
      } else if (p.kind === 'bomb') {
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
        // 카트 적중 (꿀은 착지한 뒤에만, 맞아도 사라지지 않는다)
        const radius =
          p.kind === 'bomb' ? ITEM_RULES.bombHitRadius : p.kind === 'blanket' ? ITEM_RULES.blanketHitRadius : p.kind === 'bubble' ? ITEM_RULES.bubbleHitRadius : p.kind === 'honey' ? ITEM_RULES.honeyRadius : ITEM_RULES.lureHitRadius;
        const persistent = p.kind === 'honey';
        if (p.kind !== 'honey' || p.landed) {
          for (const a of actors) {
            if (p.life <= 0) break;
            if (a.inactive || justHit.has(a.id)) continue;
            if (a.id === p.ownerId && (p.kind === 'blanket' || p.age < (p.kind === 'bomb' || p.kind === 'bubble' ? 0.4 : 1.5))) continue;
            if (p.kind === 'blanket' && p.targetId && a.id !== p.targetId) continue;
            const dx = a.x - p.x;
            const dz = a.z - p.z;
            if (dx * dx + dz * dz > radius * radius) continue;
            if (a.invulnerable) {
              if (persistent) continue;
              break; // 무적이면 통과
            }
            if (a.shielded) {
              if (persistent) continue; // 꿀 위는 보호막이면 그냥 지나간다
              this.events.push({ type: 'shield-pop', id: a.id, pushes: this.popPushes(a, actors) });
              justHit.add(a.id);
              p.life = 0;
              break;
            }
            const kind: HitKind = p.kind === 'bomb' ? 'cry' : p.kind === 'blanket' ? 'blanket' : p.kind === 'bubble' ? 'float' : p.kind === 'honey' ? 'sticky' : 'eat';
            const item = itemOfKind(p.kind);
            this.events.push({ type: 'hit', id: a.id, by: p.ownerId, kind, duration: ITEMS[item].duration, item });
            justHit.add(a.id);
            if (!persistent) {
              p.life = 0;
              break;
            }
          }
        }
      }

      if (p.life <= 0) {
        p.active = false;
        this.events.push({ type: 'projectile-gone', pid: p.pid, ownerId: p.ownerId, item: itemOfKind(p.kind) });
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
