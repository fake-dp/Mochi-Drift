import { Color, Group, Mesh, MeshToonMaterial, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEMS, ITEM_RULES, ITEM_SLOTS, courageBoostDuration, rollItem, type ItemId } from '@shared/data/items';
import type { TrackPath } from '@shared/track';
import type { PlayerKart } from '../game/PlayerKart';
import type { ItemBoxes } from './ItemBoxes';

export interface Inventory {
  slots: Array<ItemId | null>;
  /** 룰렛 남은 시간 (>0 이면 돌아가는 중) */
  rouletteTimer: number;
  /** 룰렛이 끝나면 들어갈 아이템 */
  pending: ItemId | null;
}

export interface ItemEvent {
  type: 'pickup' | 'use' | 'hit' | 'shield-pop' | 'eat' | 'target-hit' | 'projectile-gone';
  kart: PlayerKart;
  item?: ItemId;
  by?: PlayerKart;
  targetId?: number;
}

/** 튜토리얼 표적 (울음 폭탄으로 맞히는 더미) */
interface Target {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  mesh: Mesh;
}

interface Projectile {
  kind: 'bomb' | 'lure';
  mesh: Mesh;
  owner: PlayerKart;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  age: number;
  active: boolean;
}

const POOL_SIZE = 10;

/**
 * 아이템 시스템 (1인 모드: 클라이언트가 판정. M6 멀티에서는 서버가 같은 규칙으로 판정).
 * - 상자 획득 → 룰렛 → 슬롯(최대 2)
 * - 사용: 울음 폭탄(투사체), 간식 미끼(설치물), 비눗방울 보호막, 용기 부스터
 * - 적중 판정은 거리 기반. 벽 밖으로 나간 투사체는 사라진다.
 */
export class ItemSystem {
  readonly group = new Group();
  readonly boxes: ItemBoxes;
  readonly events: ItemEvent[] = [];
  private readonly inventories = new Map<PlayerKart, Inventory>();
  private readonly projectiles: Projectile[] = [];
  private readonly bombGeom;
  private readonly lureGeom;
  private readonly bombMat = new MeshToonMaterial({ color: new Color('#7fd4ff') });
  private readonly lureMat = new MeshToonMaterial({ color: new Color('#fff7f0') });
  private readonly targets: Target[] = [];
  private nextTargetId = 1;
  private readonly targetGeom = new SphereGeometry(1.1, 14, 10);
  private readonly targetMat = new MeshToonMaterial({ color: new Color('#ffd166') });

  constructor(
    private readonly path: TrackPath,
    private readonly halfWidth: number,
    boxes: ItemBoxes,
    private readonly rand: () => number = Math.random,
  ) {
    this.boxes = boxes;
    this.group.add(boxes.mesh);
    // 울음 폭탄: 물방울 모양 (구 + 꼭지)
    const drop = new SphereGeometry(0.45, 12, 10);
    const tip = new SphereGeometry(0.22, 8, 6);
    tip.translate(0, 0.45, 0);
    this.bombGeom = mergeGeometries([drop, tip], false);
    // 간식 미끼: 납작한 떡
    this.lureGeom = new SphereGeometry(0.5, 12, 8);
    this.lureGeom.scale(1.2, 0.7, 1.2);
  }

  register(kart: PlayerKart): void {
    this.inventories.set(kart, { slots: Array.from({ length: ITEM_SLOTS }, () => null), rouletteTimer: 0, pending: null });
  }

  inventory(kart: PlayerKart): Inventory {
    const inv = this.inventories.get(kart);
    if (!inv) throw new Error('등록되지 않은 카트');
    return inv;
  }

  /** 지금 쓸 수 있는 아이템 (첫 슬롯) */
  heldItem(kart: PlayerKart): ItemId | null {
    const inv = this.inventories.get(kart);
    return inv ? (inv.slots[0] ?? null) : null;
  }

  /** 상자 획득 시도 (스텝마다 호출). 빈 슬롯이 있고 룰렛 중이 아닐 때만 */
  tryPickup(kart: PlayerKart, rank: number, total: number): void {
    const inv = this.inventory(kart);
    if (inv.rouletteTimer > 0) return;
    if (!inv.slots.includes(null)) return;
    const i = this.boxes.tryPickup(kart, kart.sim.x, kart.sim.z, kart.isPlayer);
    if (i < 0) return;
    inv.pending = rollItem(rank, total, kart.character.stats.luck, this.rand);
    inv.rouletteTimer = ITEM_RULES.rouletteSec;
    this.events.push({ type: 'pickup', kart });
  }

  /** 아이템을 직접 지급 (튜토리얼·디버그). 빈 슬롯이 없으면 false */
  grant(kart: PlayerKart, item: ItemId): boolean {
    const inv = this.inventory(kart);
    const empty = inv.slots.indexOf(null);
    if (empty < 0) return false;
    inv.slots[empty] = item;
    return true;
  }

  /** 표적 추가 (울음 폭탄이 맞히면 target-hit 이벤트). @returns 표적 id */
  addTarget(x: number, y: number, z: number, radius = 1.8): number {
    const mesh = new Mesh(this.targetGeom, this.targetMat);
    mesh.position.set(x, y + 1.1, z);
    mesh.castShadow = true;
    this.group.add(mesh);
    const id = this.nextTargetId++;
    this.targets.push({ id, x, y, z, radius, mesh });
    return id;
  }

  removeTarget(id: number): void {
    const i = this.targets.findIndex((t) => t.id === id);
    if (i < 0) return;
    this.group.remove(this.targets[i]!.mesh);
    this.targets.splice(i, 1);
  }

  /** 활성 투사체가 있는지 (튜토리얼: 빗나감 판정) */
  get activeProjectiles(): number {
    return this.projectiles.filter((p) => p.active).length;
  }

  /** 첫 슬롯 아이템 사용 */
  use(kart: PlayerKart, rank: number, total: number): boolean {
    const inv = this.inventory(kart);
    const item = inv.slots[0];
    if (!item) return false;
    inv.slots.shift();
    inv.slots.push(null);
    const sim = kart.sim;
    switch (item) {
      case 'cry-bomb': {
        const fx = Math.sin(sim.heading);
        const fz = Math.cos(sim.heading);
        const speed = Math.max(0, sim.speed) + ITEM_RULES.bombThrowSpeed;
        this.spawn('bomb', kart, sim.x + fx * 2.2, sim.y + 1.0, sim.z + fz * 2.2, fx * speed, 5, fz * speed, ITEM_RULES.bombLifeSec);
        break;
      }
      case 'snack-lure': {
        const fx = Math.sin(sim.heading);
        const fz = Math.cos(sim.heading);
        this.spawn('lure', kart, sim.x - fx * 2.6, sim.y + 0.4, sim.z - fz * 2.6, 0, 0, 0, ITEM_RULES.lureLifeSec);
        break;
      }
      case 'bubble-shield':
        sim.activateShield(ITEMS['bubble-shield'].duration);
        break;
      case 'courage-boost':
        sim.applyBoost(courageBoostDuration(rank, total));
        break;
      default:
        break;
    }
    this.events.push({ type: 'use', kart, item });
    return true;
  }

  private spawn(kind: 'bomb' | 'lure', owner: PlayerKart, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    let p = this.projectiles.find((q) => !q.active);
    if (!p) {
      if (this.projectiles.length >= POOL_SIZE * 2) {
        p = this.projectiles.reduce((a, b) => (a.age > b.age ? a : b)); // 가장 오래된 것 재사용
      } else {
        const mesh = new Mesh(this.bombGeom, this.bombMat);
        mesh.castShadow = true;
        this.group.add(mesh);
        p = { kind, mesh, owner, x, y, z, vx, vy, vz, life, age: 0, active: false };
        this.projectiles.push(p);
      }
    }
    p.kind = kind;
    p.mesh.geometry = kind === 'bomb' ? this.bombGeom : this.lureGeom;
    p.mesh.material = kind === 'bomb' ? this.bombMat : this.lureMat;
    p.owner = owner;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = life;
    p.age = 0;
    p.active = true;
    p.mesh.visible = true;
    p.mesh.position.set(x, y, z);
  }

  update(dt: number, karts: readonly PlayerKart[]): void {
    this.boxes.update(dt);

    // 룰렛
    for (const [, inv] of this.inventories) {
      if (inv.rouletteTimer > 0) {
        inv.rouletteTimer = Math.max(0, inv.rouletteTimer - dt);
        if (inv.rouletteTimer <= 0 && inv.pending) {
          const empty = inv.slots.indexOf(null);
          if (empty >= 0) inv.slots[empty] = inv.pending;
          inv.pending = null;
        }
      }
    }

    // 투사체·설치물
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
        const idx = this.path.nearestIndex(p.x, p.z, p.owner.pathIndex, 60);
        if (Math.abs(this.path.lateralOffset(p.x, p.z, idx)) > this.halfWidth + 0.3) p.life = 0;
      }
      p.mesh.position.set(p.x, p.y, p.z);
      if (p.kind === 'bomb') p.mesh.rotation.z += dt * 6;
      else p.mesh.rotation.y += dt * 1.5;

      // 표적 적중 (폭탄만)
      if (p.kind === 'bomb' && p.life > 0) {
        for (const t of this.targets) {
          const dx = t.x - p.x;
          const dz = t.z - p.z;
          if (dx * dx + dz * dz <= (t.radius + 0.4) ** 2) {
            this.events.push({ type: 'target-hit', kart: p.owner, targetId: t.id });
            t.mesh.position.y = t.y + 1.1 + 0.6; // 맞으면 살짝 튀어오르는 연출
            p.life = 0;
            break;
          }
        }
      }

      // 적중
      const radius = p.kind === 'bomb' ? ITEM_RULES.bombHitRadius : ITEM_RULES.lureHitRadius;
      for (const kart of karts) {
        if (kart === p.owner && p.age < (p.kind === 'bomb' ? 0.4 : 1.5)) continue;
        if (kart.respawnTimer > 0) continue;
        const dx = kart.sim.x - p.x;
        const dz = kart.sim.z - p.z;
        if (dx * dx + dz * dz > radius * radius) continue;
        const kind = p.kind === 'bomb' ? 'cry' : 'eat';
        const duration = p.kind === 'bomb' ? ITEMS['cry-bomb'].duration : ITEMS['snack-lure'].duration;
        const wasShielded = kart.sim.shielded;
        const applied = kart.sim.applyHit(kind, duration);
        if (applied) {
          this.events.push({ type: kind === 'cry' ? 'hit' : 'eat', kart, by: p.owner, item: p.kind === 'bomb' ? 'cry-bomb' : 'snack-lure' });
          p.life = 0;
        } else if (wasShielded && !kart.sim.shielded) {
          this.popShield(kart, karts);
          p.life = 0;
        }
        // 무적이면 투사체는 그냥 통과한다
        break;
      }
      if (p.life <= 0) {
        p.active = false;
        p.mesh.visible = false;
        this.events.push({ type: 'projectile-gone', kart: p.owner, item: p.kind === 'bomb' ? 'cry-bomb' : 'snack-lure' });
      }
    }

    // 표적 튀어오름 복귀
    for (const t of this.targets) {
      const rest = t.y + 1.1;
      if (t.mesh.position.y > rest) t.mesh.position.y = Math.max(rest, t.mesh.position.y - dt * 2);
      t.mesh.rotation.y += dt;
    }
  }

  /** 보호막 터짐: 주변 카트를 살짝 밀친다 */
  popShield(kart: PlayerKart, karts: readonly PlayerKart[]): void {
    this.events.push({ type: 'shield-pop', kart });
    const r = ITEM_RULES.shieldPopRadius;
    for (const other of karts) {
      if (other === kart) continue;
      const dx = other.sim.x - kart.sim.x;
      const dz = other.sim.z - kart.sim.z;
      const d = Math.hypot(dx, dz);
      if (d > r || d < 1e-3) continue;
      const k = (1 - d / r) * ITEM_RULES.shieldPopPush;
      other.sim.push((dx / d) * k, (dz / d) * k);
    }
  }

  /** 이벤트를 꺼내고 비운다 */
  drainEvents(): ItemEvent[] {
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }
}
