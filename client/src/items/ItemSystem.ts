import { BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshToonMaterial, SphereGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEM_RULES, type ItemId } from '@shared/data/items';
import { ItemWorld, itemOfKind, type ItemActor, type ItemWorldEvent, type ProjectileSpawn, type ProjectileState, type BoxPos, type Inventory } from '@shared/sim/ItemWorld';
import type { TrackPath } from '@shared/track';
import type { CharacterDef } from '@shared/data/characters';
import type { KartSim } from '@shared/sim/KartSim';
import { ItemBoxes } from './ItemBoxes';
import { ItemFx } from './ItemFx';
import { ITEMS } from '@shared/data/items';

/** 아이템 시스템이 다루는 카트 (로컬 ItemKart·원격 RemoteKart 공통) */
export interface ItemKart {
  netId: string;
  name: string;
  sim: KartSim;
  character: CharacterDef;
  isPlayer: boolean;
  respawnTimer: number;
  pathIndex: number;
  progress: number;
  rank: number;
  underRoof: boolean;
}

export type { Inventory } from '@shared/sim/ItemWorld';

/** Race·Tutorial 이 쓰는 이벤트 (카트 객체 참조로 변환) */
export interface ItemEvent {
  type: 'pickup' | 'roulette' | 'use' | 'hit' | 'shield-pop' | 'eat' | 'target-hit' | 'projectile-gone' | 'blanket' | 'hug' | 'nap' | 'cloud';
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
  readonly fx = new ItemFx();
  private trailAcc = 0;
  readonly events: ItemEvent[] = [];
  private readonly karts = new Map<string, ItemKart>();
  private readonly actors = new Map<string, ItemActor>();
  private readonly projectileMeshes = new Map<number, Mesh>();
  private readonly meshPool: Mesh[] = [];
  private readonly targetMeshes = new Map<number, Mesh>();
  private readonly bombGeom;
  private readonly lureGeom;
  private readonly bombMat = new MeshToonMaterial({ color: new Color('#7fd4ff'), emissive: new Color('#2f8fd0'), emissiveIntensity: 0.5 });
  private readonly lureMat = new MeshToonMaterial({ color: new Color('#fff7f0') });
  private readonly targetGeom = new SphereGeometry(1.1, 14, 10);
  private readonly targetMat = new MeshToonMaterial({ color: new Color('#ffd166') });
  private readonly blanketGeom;
  private readonly blanketMat = new MeshToonMaterial({ color: new Color('#f3c98b') });
  private readonly cloudGeom;
  private readonly cloudMat = new MeshToonMaterial({ color: new Color('#d9d3f0'), transparent: true, opacity: 0.9 });
  private readonly cloudMeshes = new Map<string, Mesh>();
  private readonly friendGeom;
  private readonly friendMat = new MeshToonMaterial({ color: new Color('#9fd39a') });
  private readonly friendMeshes = new Map<string, Mesh>();
  private readonly bubbleGeom = new SphereGeometry(0.9, 12, 10);
  private readonly bubbleMat = new MeshToonMaterial({ color: new Color('#d6f4ff'), transparent: true, opacity: 0.55, depthWrite: false });
  private readonly honeyJarGeom;
  private readonly honeyPoolGeom;
  private readonly honeyMat = new MeshToonMaterial({ color: new Color('#ffc14d') });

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
    this.group.add(this.boxes.mesh, this.fx.group);
    const drop = new SphereGeometry(0.45, 12, 10);
    const tip = new SphereGeometry(0.22, 8, 6);
    tip.translate(0, 0.45, 0);
    this.bombGeom = mergeGeometries([drop, tip], false);
    this.lureGeom = new SphereGeometry(0.5, 12, 8);
    this.lureGeom.scale(1.2, 0.7, 1.2);
    // 이불: 납작한 사각 담요
    this.blanketGeom = new BoxGeometry(1.8, 0.12, 1.8);
    // 구름: 공 세 개
    const c1 = new SphereGeometry(0.7, 10, 8);
    const c2 = new SphereGeometry(0.55, 10, 8);
    c2.translate(0.7, -0.1, 0.1);
    const c3 = new SphereGeometry(0.5, 10, 8);
    c3.translate(-0.65, -0.1, -0.1);
    this.cloudGeom = mergeGeometries([c1, c2, c3], false);
    // 친구: 작은 동글이
    this.friendGeom = new SphereGeometry(0.5, 12, 10);
    // 꿀단지(날아갈 때) / 꿀 웅덩이(착지 후)
    const jar = new CylinderGeometry(0.42, 0.5, 0.7, 10);
    const lid = new CylinderGeometry(0.3, 0.3, 0.16, 10);
    lid.translate(0, 0.42, 0);
    this.honeyJarGeom = mergeGeometries([jar, lid], false);
    this.honeyPoolGeom = new CylinderGeometry(ITEM_RULES.honeyRadius, ITEM_RULES.honeyRadius * 0.85, 0.12, 20);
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
      progress: 0,
      rank: 1,
      underRoof: false,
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
    a.progress = kart.progress;
    a.rank = kart.rank;
    a.underRoof = kart.underRoof;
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
        if (ev.spawns) for (const sp of ev.spawns) this.world.spawnFrom(sp);
        break;
      case 'projectile-gone':
        this.world.removeProjectile(ev.pid);
        break;
      case 'cloud':
        this.world.setCloud(ev.id, ev.ownerId, ev.active);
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
    // 자석: 앞 차를 매 스텝 찾아 KartSim 에 알려 준다 (멀티에서도 자기 카트는 로컬로 끌린다)
    for (let i = 0; i < karts.length; i++) {
      const k = karts[i]!;
      if (!k.sim.magnetActive) continue;
      const target = this.world.nearestAhead(actors[i]!, ITEM_RULES.magnetRange);
      k.sim.magnetHasTarget = target !== null;
      if (target) {
        k.sim.magnetTx = target.x;
        k.sim.magnetTz = target.z;
      }
    }
    if (this.authoritative) for (const ev of this.world.drainEvents()) this.handleEvent(ev);
    else this.world.drainEvents();
    this.syncProjectileMeshes(dt);
    this.syncCloudMeshes(dt, karts);
    this.syncFriendMeshes(dt, karts);
    this.fx.update(dt);
    // 투사체 꼬리
    this.trailAcc += dt;
    if (this.trailAcc >= 0.05) {
      this.trailAcc = 0;
      for (const p of this.world.projectiles) {
        if (!p.active || (p.kind === 'honey' && p.landed) || p.kind === 'lure') continue;
        this.fx.trail(p.x, p.y, p.z, ITEMS[itemOfKind(p.kind)].color);
      }
    }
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
        const b = this.world.boxes[ev.box];
        if (b) this.fx.burst(b.x, b.y + 1, b.z, '#ffd166', 14, 4, 3, 0.5);
        this.events.push({ type: 'pickup', kart });
        return;
      }
      case 'roulette-done': {
        const kart = this.karts.get(ev.id);
        if (kart) this.events.push({ type: 'roulette', kart, item: ev.item });
        return;
      }
      case 'use': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        if (ev.shieldDuration) kart.sim.activateShield(ev.shieldDuration);
        if (ev.boostDuration) kart.sim.applyBoost(ev.boostDuration);
        if (ev.magnetDuration) kart.sim.activateMagnet(ev.magnetDuration);
        {
          const c = ITEMS[ev.item].color;
          this.fx.ring(kart.sim.x, kart.sim.y, kart.sim.z, c, ev.item === 'rain-shower' ? 7 : 3, 0.45);
          this.fx.burst(kart.sim.x, kart.sim.y + 1, kart.sim.z, c, ev.item === 'rain-shower' ? 50 : 22, 6, 5);
        }
        this.events.push({ type: 'use', kart, item: ev.item });
        return;
      }
      case 'hit': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        const applied = kart.sim.applyHit(ev.kind, ev.duration);
        // 꿀은 웅덩이 안에서 반복 적용되므로 처음 끈적해질 때만 알린다
        if (ev.kind === 'sticky' && !applied) return;
        {
          const c = ITEMS[ev.item].color;
          this.fx.ring(kart.sim.x, kart.sim.y, kart.sim.z, c, 4, 0.55);
          this.fx.burst(kart.sim.x, kart.sim.y + 1.2, kart.sim.z, c, 34, 9, 6, 0.8);
        }
        const by = this.karts.get(ev.by);
        this.events.push({ type: ev.kind === 'eat' ? 'eat' : 'hit', kart, item: ev.item, ...(by ? { by } : {}) });
        return;
      }
      case 'shield-pop': {
        const kart = this.karts.get(ev.id);
        if (!kart) return;
        kart.sim.shieldTimer = 0;
        kart.sim.invulnTimer = ITEM_RULES.invulnAfterHitSec;
        for (const p of ev.pushes) this.karts.get(p.id)?.sim.push(p.vx, p.vz);
        this.fx.ring(kart.sim.x, kart.sim.y, kart.sim.z, '#b9f0ff', ITEM_RULES.shieldPopRadius * 1.2, 0.5);
        this.fx.burst(kart.sim.x, kart.sim.y + 1, kart.sim.z, '#b9f0ff', 40, 10, 5, 0.7);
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
        const mesh = this.projectileMeshes.get(ev.pid);
        if (mesh) this.fx.burst(mesh.position.x, mesh.position.y, mesh.position.z, ITEMS[ev.item].color, 12, 4, 3, 0.5);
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
        mesh.geometry = p.kind === 'bomb' ? this.bombGeom : p.kind === 'blanket' ? this.blanketGeom : p.kind === 'bubble' ? this.bubbleGeom : p.kind === 'honey' ? this.honeyJarGeom : this.lureGeom;
        mesh.material = p.kind === 'bomb' ? this.bombMat : p.kind === 'blanket' ? this.blanketMat : p.kind === 'bubble' ? this.bubbleMat : p.kind === 'honey' ? this.honeyMat : this.lureMat;
        mesh.visible = true;
        mesh.rotation.set(0, 0, 0);
        mesh.scale.setScalar(1);
        mesh.userData.landed = false;
        this.projectileMeshes.set(p.pid, mesh);
      }
      mesh.position.set(p.x, p.y, p.z);
      if (p.kind === 'bomb') mesh.rotation.z += dt * 6;
      else if (p.kind === 'blanket') {
        mesh.rotation.y = Math.atan2(p.vx, p.vz);
        mesh.rotation.x = Math.sin(this.time * 10) * 0.3;
      } else if (p.kind === 'bubble') {
        const w = 1 + Math.sin(this.time * 9 + p.pid) * 0.08;
        mesh.scale.set(w, 1 / w, w);
      } else if (p.kind === 'honey') {
        if (p.landed && !mesh.userData.landed) {
          mesh.userData.landed = true;
          mesh.geometry = this.honeyPoolGeom;
          mesh.rotation.set(0, 0, 0);
          this.fx.burst(p.x, p.y + 0.3, p.z, '#ffc14d', 26, 5, 5, 0.7);
          this.fx.ring(p.x, p.y, p.z, '#ffc14d', ITEM_RULES.honeyRadius, 0.5);
        }
        if (!p.landed) mesh.rotation.z += dt * 5;
        else {
          // 끈적한 느낌으로 살짝 출렁, 사라지기 2초 전부터 작아진다
          const w = 1 + Math.sin(this.time * 4 + p.pid) * 0.03;
          const fade = p.life < 2 ? Math.max(0.05, p.life / 2) : 1;
          mesh.scale.set(w * fade, 1, w * fade);
        }
      } else mesh.rotation.y += dt * 1.5;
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

  private time = 0;

  /** 낮잠 구름: 대상 머리 위를 둥둥 */
  private syncCloudMeshes(dt: number, karts: readonly ItemKart[]): void {
    this.time += dt;
    const live = new Set<string>();
    for (const c of this.world.clouds) {
      live.add(c.targetId);
      let mesh = this.cloudMeshes.get(c.targetId);
      if (!mesh) {
        mesh = new Mesh(this.cloudGeom, this.cloudMat);
        this.group.add(mesh);
        this.cloudMeshes.set(c.targetId, mesh);
      }
      const k = karts.find((x) => x.netId === c.targetId);
      if (k) mesh.position.set(k.sim.x, k.sim.y + 3.2 + Math.sin(this.time * 3) * 0.15, k.sim.z);
    }
    for (const [id, mesh] of this.cloudMeshes) {
      if (live.has(id)) continue;
      this.group.remove(mesh);
      this.cloudMeshes.delete(id);
    }
  }

  /** 친구 소환: 뒤에서 밀어주는 동글이 */
  private syncFriendMeshes(dt: number, karts: readonly ItemKart[]): void {
    for (const k of karts) {
      const on = k.sim.friendActive;
      let mesh = this.friendMeshes.get(k.netId);
      if (on && !mesh) {
        mesh = new Mesh(this.friendGeom, this.friendMat);
        this.group.add(mesh);
        this.friendMeshes.set(k.netId, mesh);
      }
      if (mesh) {
        if (!on) {
          this.group.remove(mesh);
          this.friendMeshes.delete(k.netId);
          continue;
        }
        const fx = Math.sin(k.sim.heading);
        const fz = Math.cos(k.sim.heading);
        mesh.position.set(k.sim.x - fx * 2.4, k.sim.y + 0.6 + Math.abs(Math.sin(this.time * 12)) * 0.25, k.sim.z - fz * 2.4);
      }
    }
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
