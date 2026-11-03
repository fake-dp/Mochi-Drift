import { Color, Group, Mesh, MeshToonMaterial, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEM_RULES, type ItemId } from '@shared/data/items';
import { ItemWorld, type ItemActor, type ItemWorldEvent, type ProjectileSpawn, type ProjectileState, type BoxPos, type Inventory } from '@shared/sim/ItemWorld';
import type { TrackPath } from '@shared/track';
import type { CharacterDef } from '@shared/data/characters';
import type { KartSim } from '@shared/sim/KartSim';
import { ItemBoxes } from './ItemBoxes';

/** 아이템 시스템이 다루는 카트 (로컬 ItemKart·원격 RemoteKart 공통) */
export interface ItemKart {
  netId: string;
  name: string;
  sim: KartSim;
  character: CharacterDef;
  isPlayer: boolean;
  respawnTimer: number;
  pathIndex: number;
}

export type { Inventory } from '@shared/sim/ItemWorld';

/** Race·Tutorial 이 쓰는 이벤트 (카트 객체 참조로 변환) */
export interface ItemEvent {
  type: 'pickup' | 'use' | 'hit' | 'shield-pop' | 'eat' | 'target-hit' | 'projectile-gone';
  kart: ItemKart;
  item?: ItemId;
  by?: ItemKart;
  targetId?: number;
}

export type { ItemKart as ItemKartLike };

/**
 * 아이템 시스템 (클라이언트): 판정은 shared `ItemWorld`, 여기서는 렌더링 + KartSim 효과 적용.
 * - authoritative=true (1인 모드): 상자 획득·사용·적중을 여기서 결정한다.
 * - authoritative=false (멀티): 서버 이벤트를 미러링한다 (`applyRemote`).
 */
export class ItemSystem {
  readonly group = new Group();
  readonly boxes: ItemBoxes;
  readonly world: ItemWorld;
  readonly events: ItemEvent[] = [];
  private readonly karts = new Map<string, ItemKart>();
  private readonly actors = new Map<string, ItemActor>();
  private readonly projectileMeshes = new Map<number, Mesh>();
  private readonly meshPool: Mesh[] = [];
  private readonly targetMeshes = new Map<number, Mesh>();
  private readonly bombGeom;
  private readonly lureGeom;
  private readonly bombMat = new MeshToonMaterial({ color: new Color('#7fd4ff') });
  private readonly lureMat = new MeshToonMaterial({ color: new Color('#fff7f0') });
  private readonly targetGeom = new SphereGeometry(1.1, 14, 10);
  private readonly targetMat = new MeshToonMaterial({ color: new Color('#ffd166') });

  constructor(
    path: TrackPath,
    halfWidth: number,
    boxPositions: BoxPos[],
    shadows: boolean,
    readonly authoritative: boolean,
    rand: () => number = Math.random,
  ) {
    this.world = new ItemWorld(path, halfWidth, boxPositions, rand);
    this.boxes = new ItemBoxes(boxPositions, shadows);
    this.group.add(this.boxes.mesh);
    const drop = new SphereGeometry(0.45, 12, 10);
    const tip = new SphereGeometry(0.22, 8, 6);
    tip.translate(0, 0.45, 0);
    this.bombGeom = mergeGeometries([drop, tip], false);
    this.lureGeom = new SphereGeometry(0.5, 12, 8);
    this.lureGeom.scale(1.2, 0.7, 1.2);
  }

  register(kart: ItemKart): void {
    this.karts.set(kart.netId, kart);
    this.world.register(kart.netId);
    this.actors.set(kart.netId, {
      id: kart.netId,
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      speed: 0,
      shielded: false,
      invulnerable: false,
      inactive: false,
      luck: kart.character.stats.luck,
      pathIndex: 0,
    });
  }

  inventory(kart: ItemKart): Inventory {
    return this.world.inventory(kart.netId);
  }

  heldItem(kart: ItemKart): ItemId | null {
    return this.world.heldItem(kart.netId);
  }

  grant(kart: ItemKart, item: ItemId): boolean {
    return this.world.grant(kart.netId, item);
  }

  private actorOf(kart: ItemKart): ItemActor {
    const a = this.actors.get(kart.netId)!;
    a.x = kart.sim.x;
    a.y = kart.sim.y;
    a.z = kart.sim.z;
    a.heading = kart.sim.heading;
    a.speed = kart.sim.speed;
    a.shielded = kart.sim.shielded;
    a.invulnerable = kart.sim.invulnerable;
    a.inactive = kart.respawnTimer > 0;
    a.pathIndex = kart.pathIndex;
    return a;
  }

  /** 상자 획득 시도 (1인 모드) */
  tryPickup(kart: ItemKart, rank: number, total: number): void {
    if (!this.authoritative) return;
    this.world.tryPickup(this.actorOf(kart), rank, total);
  }

  /** 첫 슬롯 아이템 사용 (1인 모드). 멀티에서는 서버에 요청해야 하므로 false */
  use(kart: ItemKart, rank: number, total: number): boolean {
    if (!this.authoritative) return false;
    return this.world.use(this.actorOf(kart), rank, total) !== null;
  }

  addTarget(x: number, y: number, z: number, radius = 1.8): number {
    const id = this.world.addTarget(x, z, radius);
    const mesh = new Mesh(this.targetGeom, this.targetMat);
    mesh.position.set(x, y + 1.1, z);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.targetMeshes.set(id, mesh);
    return id;
  }

  removeTarget(id: number): void {
    this.world.removeTarget(id);
    const mesh = this.targetMeshes.get(id);
    if (mesh) {
      this.group.remove(mesh);
      this.targetMeshes.delete(id);
    }
  }

  get activeProjectiles(): number {
    return this.world.activeProjectiles;
  }

  /** 멀티: 서버 이벤트 미러링 */
  applyRemote(ev: ItemWorldEvent): void {
    switch (ev.type) {
      case 'use':
        if (ev.spawn) this.world.spawnFrom(ev.spawn);
        break;
      case 'projectile-gone':
        this.world.removeProjectile(ev.pid);
        break;
      default:
        break;
    }
    this.handleEvent(ev);
  }

  /** 슬롯을 서버 상태에 맞춘다 (멀티, 자기 카트) */
  setSlots(kart: ItemKart, slots: Array<ItemId | null>, rouletteTimer: number): void {
    this.world.setSlots(kart.netId, slots, rouletteTimer);
  }

  update(dt: number, karts: readonly ItemKart[]): void {
    this.boxes.update(dt);
    const actors = karts.map((k) => this.actorOf(k));
    this.world.update(dt, actors, this.authoritative);
    if (this.authoritative) for (const ev of this.world.drainEvents()) this.handleEvent(ev);
    else this.world.drainEvents();
    this.syncProjectileMeshes(dt);
    // 표적 튀어오름 복귀
    for (const mesh of this.targetMeshes.values()) {
      mesh.rotation.y += dt;
      if (mesh.userData.rest !== undefined && mesh.position.y > mesh.userData.rest) mesh.position.y = Math.max(mesh.userData.rest, mesh.position.y - dt * 2);
    }
  }

  /** 이벤트 → KartSim 효과 적용 + Race 용 이벤트 변환 */
  private handleEvent(ev: ItemWorldEvent): void {
    switch (ev.type) {
      case 'pickup': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        if (kart.isPlayer) this.boxes.hide(ev.box);
        this.events.push({ type: 'pickup', kart });
        return;
      }
      case 'roulette-done':
        return;
      case 'use': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        if (ev.shieldDuration) kart.sim.activateShield(ev.shieldDuration);
        if (ev.boostDuration) kart.sim.applyBoost(ev.boostDuration);
        this.events.push({ type: 'use', kart, item: ev.item });
        return;
      }
      case 'hit': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        kart.sim.applyHit(ev.kind, ev.duration);
        const by = this.karts.get(ev.by);
        this.events.push({ type: ev.kind === 'cry' ? 'hit' : 'eat', kart, item: ev.item, ...(by ? { by } : {}) });
        return;
      }
      case 'shield-pop': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        kart.sim.shieldTimer = 0;
        kart.sim.invulnTimer = ITEM_RULES.invulnAfterHitSec;
        for (const p of ev.pushes) this.karts.get(p.id)?.sim.push(p.vx, p.vz);
        this.events.push({ type: 'shield-pop', kart });
        return;
      }
      case 'target-hit': {
        const kart = this.karts.get(ev.id);
        const mesh = this.targetMeshes.get(ev.targetId);
        if (mesh) {
          mesh.userData.rest = mesh.position.y;
          mesh.position.y += 0.6;
        }
        if (kart) this.events.push({ type: 'target-hit', kart, targetId: ev.targetId });
        return;
      }
      case 'projectile-gone': {
        const kart = this.karts.get(ev.ownerId);
        if (kart) this.events.push({ type: 'projectile-gone', kart, item: ev.item });
        return;
      }
      default:
        return;
    }
  }

  private syncProjectileMeshes(dt: number): void {
    const live = new Set<number>();
    for (const p of this.world.projectiles) {
      if (!p.active) continue;
      live.add(p.pid);
      let mesh = this.projectileMeshes.get(p.pid);
      if (!mesh) {
        mesh = this.meshPool.pop() ?? this.makeMesh();
        mesh.geometry = p.kind === 'bomb' ? this.bombGeom : this.lureGeom;
        mesh.material = p.kind === 'bomb' ? this.bombMat : this.lureMat;
        mesh.visible = true;
        this.projectileMeshes.set(p.pid, mesh);
      }
      mesh.position.set(p.x, p.y, p.z);
      if (p.kind === 'bomb') mesh.rotation.z += dt * 6;
      else mesh.rotation.y += dt * 1.5;
    }
    for (const [pid, mesh] of this.projectileMeshes) {
      if (live.has(pid)) continue;
      mesh.visible = false;
      this.projectileMeshes.delete(pid);
      this.meshPool.push(mesh);
    }
  }

  private makeMesh(): Mesh {
    const mesh = new Mesh(this.bombGeom, this.bombMat);
    mesh.castShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  /** 서버/디버그용 투사체 목록 */
  get projectiles(): readonly ProjectileState[] {
    return this.world.projectiles;
  }

  drainEvents(): ItemEvent[] {
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }
}

export type { ProjectileSpawn };
