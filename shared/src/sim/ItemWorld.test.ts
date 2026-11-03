import { describe, expect, it } from 'vitest';
import { getTrack, TrackPath } from '../track';
import { ItemWorld, itemBoxPositions, type ItemActor } from './ItemWorld';
import { ITEM_RULES } from '../data/items';

const data = getTrack('practice');
const path = TrackPath.fromData(data, 1);
const boxes = itemBoxPositions(data, path);

function actor(id: string, x: number, z: number, extra: Partial<ItemActor> = {}): ItemActor {
  const pathIndex = path.nearestIndex(x, z);
  return { id, x, y: 0, z, heading: 0, speed: 20, shielded: false, invulnerable: false, inactive: false, luck: 3, pathIndex, progress: path.progressAt(x, z, pathIndex), rank: 1, underRoof: false, ...extra };
}

describe('ItemWorld', () => {
  it('상자 위치는 줄마다 count 개', () => {
    expect(boxes).toHaveLength(data.itemRows.reduce((a, r) => a + r.count, 0));
  });

  it('상자 획득 → 룰렛 → 슬롯, 같은 카트는 3초 쿨다운, 다른 카트는 바로 먹을 수 있다', () => {
    const w = new ItemWorld(path, data.width / 2, boxes, () => 0.1);
    w.register('a');
    w.register('b');
    const b0 = boxes[0]!;
    const a = actor('a', b0.x, b0.z);
    expect(w.tryPickup(a, 8, 8)).toBe(0);
    expect(w.tryPickup(a, 8, 8)).toBe(-1); // 룰렛 중
    expect(w.tryPickup(actor('b', b0.x, b0.z), 8, 8)).toBe(0); // 다른 카트는 가능
    w.update(ITEM_RULES.rouletteSec + 0.01, [a]);
    expect(w.heldItem('a')).not.toBeNull();
    expect(w.drainEvents().map((e) => e.type)).toEqual(['pickup', 'pickup', 'roulette-done', 'roulette-done']);
  });

  it('울음 폭탄은 앞으로 날아가 앞 카트를 맞히고 맞은 쪽은 hit 이벤트', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.grant('a', 'cry-bomb');
    const s = path.samples[40]!;
    const h = Math.atan2(s.tx, s.tz);
    const a = actor('a', s.x, s.z, { heading: h, speed: 0 });
    const t = path.samples[60]!;
    const b = actor('b', t.x, t.z, { heading: h });
    expect(w.use(a, 5, 8)).toBe('cry-bomb');
    const useEv = w.drainEvents()[0]!;
    expect(useEv.type).toBe('use');
    if (useEv.type === 'use') expect(useEv.spawn?.kind).toBe('bomb');
    let hit = null;
    for (let i = 0; i < 120 && !hit; i++) {
      w.update(1 / 60, [a, b]);
      hit = w.drainEvents().find((e) => e.type === 'hit') ?? null;
    }
    expect(hit).not.toBeNull();
    if (hit && hit.type === 'hit') {
      expect(hit.id).toBe('b');
      expect(hit.by).toBe('a');
      expect(hit.kind).toBe('cry');
    }
  });

  it('보호막이 있으면 shield-pop 과 밀침, 무적이면 통과', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.register('c');
    w.grant('a', 'snack-lure');
    const s = path.samples[40]!;
    const a = actor('a', s.x, s.z, { heading: Math.atan2(s.tx, s.tz) });
    w.use(a, 1, 8);
    w.drainEvents();
    const spawn = w.projectiles[0]!;
    const b = actor('b', spawn.x, spawn.z, { shielded: true });
    const c = actor('c', spawn.x + 2, spawn.z, {});
    w.update(2, [a, b, c]); // 소유자 보호 시간(1.5초) 이후
    const evs = w.drainEvents();
    const pop = evs.find((e) => e.type === 'shield-pop');
    expect(pop).toBeDefined();
    if (pop && pop.type === 'shield-pop') expect(pop.pushes.some((p) => p.id === 'c')).toBe(true);
    // 무적 카트는 맞지 않고 투사체도 남는다
    const w2 = new ItemWorld(path, data.width / 2, boxes);
    w2.register('a');
    w2.register('b');
    w2.grant('a', 'snack-lure');
    w2.use(a, 1, 8);
    w2.drainEvents();
    const sp2 = w2.projectiles[0]!;
    w2.update(2, [a, actor('b', sp2.x, sp2.z, { invulnerable: true })]);
    expect(w2.drainEvents().some((e) => e.type === 'hit')).toBe(false);
    expect(w2.activeProjectiles).toBe(1);
  });

  it('decide=false 면 이동만 하고 적중 판정은 하지 않는다 (클라이언트 미러링)', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.spawnFrom({ pid: 7, kind: 'lure', ownerId: 'a', x: 0, y: 0.4, z: 0, vx: 0, vy: 0, vz: 0, life: 10 });
    w.update(2, [actor('a', 50, 50), actor('b', 0, 0)], false);
    expect(w.drainEvents().some((e) => e.type === 'hit')).toBe(false);
    w.removeProjectile(7);
    expect(w.activeProjectiles).toBe(0);
  });

  it('용기 부스터·보호막은 use 이벤트에 지속시간을 담는다', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.grant('a', 'courage-boost');
    w.grant('a', 'bubble-shield');
    const a = actor('a', 0, 0);
    w.use(a, 8, 8);
    w.use(a, 8, 8);
    const evs = w.drainEvents();
    expect(evs[0]).toMatchObject({ type: 'use', item: 'courage-boost', boostDuration: 2.5 });
    expect(evs[1]).toMatchObject({ type: 'use', item: 'bubble-shield', shieldDuration: 8 });
    expect(w.heldItem('a')).toBeNull();
  });
});

describe('ItemWorld 새 아이템 4종', () => {
  it('이불은 앞 차를 추적해 맞히고 blanket 피격', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.grant('a', 'blanket');
    const s = path.samples[40]!;
    const h = Math.atan2(s.tx, s.tz);
    const a = actor('a', s.x, s.z, { heading: h, speed: 20 });
    const t = path.samples[70]!;
    // 앞 차가 옆으로 비껴 있어도 추적한다
    const b = actor('b', t.x + t.nx * 3, t.z + t.nz * 3, { heading: h, rank: 1 });
    w.update(0.01, [a, b]);
    expect(w.use(a, 5, 8)).toBe('blanket');
    const useEv = w.drainEvents()[0]!;
    expect(useEv.type === 'use' && useEv.spawn?.kind).toBe('blanket');
    let hit = null;
    for (let i = 0; i < 180 && !hit; i++) {
      w.update(1 / 60, [a, b]);
      hit = w.drainEvents().find((e) => e.type === 'hit') ?? null;
    }
    expect(hit).toMatchObject({ type: 'hit', id: 'b', kind: 'blanket' });
  });

  it('꽉 안기는 옆 차를 느리게, 사용자는 짧은 부스트', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.grant('a', 'hug');
    const a = actor('a', 0, 0);
    const b = actor('b', 4, 0);
    w.update(0.01, [a, b]);
    w.use(a, 5, 8);
    const evs = w.drainEvents();
    expect(evs.find((e) => e.type === 'hit')).toMatchObject({ id: 'b', kind: 'hug' });
    expect(evs.find((e) => e.type === 'use')).toMatchObject({ boostDuration: ITEM_RULES.hugUserBoostSec });
    // 옆에 아무도 없으면 허탕
    const w2 = new ItemWorld(path, data.width / 2, boxes);
    w2.register('a');
    w2.grant('a', 'hug');
    w2.update(0.01, [a]);
    w2.use(a, 5, 8);
    expect(w2.drainEvents().some((e) => e.type === 'hit')).toBe(false);
  });

  it('낮잠 구름은 1등을 따라가며 졸음 펄스, 지붕 아래면 사라진다', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.grant('a', 'nap-cloud');
    const a = actor('a', 0, 0, { rank: 8 });
    const b = actor('b', 50, 0, { rank: 1 });
    w.update(0.01, [a, b]);
    w.use(a, 8, 8);
    expect(w.drainEvents().find((e) => e.type === 'cloud')).toMatchObject({ id: 'b', active: true });
    let pulses = 0;
    for (let i = 0; i < 120; i++) {
      w.update(1 / 60, [a, b]);
      pulses += w.drainEvents().filter((e) => e.type === 'hit' && e.kind === 'nap').length;
    }
    expect(pulses).toBeGreaterThanOrEqual(2);
    b.underRoof = true;
    w.update(1 / 60, [a, b]);
    expect(w.drainEvents().find((e) => e.type === 'cloud')).toMatchObject({ id: 'b', active: false });
    expect(w.clouds).toHaveLength(0);
  });

  it('친구 소환은 앞의 투사체를 치운다', () => {
    const w = new ItemWorld(path, data.width / 2, boxes);
    w.register('a');
    w.register('b');
    w.grant('a', 'friend-call');
    w.grant('b', 'snack-lure');
    const s = path.samples[40]!;
    const h = Math.atan2(s.tx, s.tz);
    const a = actor('a', s.x, s.z, { heading: h });
    const b = actor('b', s.x + s.tx * 6, s.z + s.tz * 6, { heading: h });
    w.update(0.01, [a, b]);
    w.use(b, 1, 8); // b 가 앞에서 미끼를 떨군다 (a 의 3.4 m 앞)
    w.drainEvents();
    expect(w.activeProjectiles).toBe(1);
    w.use(a, 8, 8);
    expect(w.drainEvents().find((e) => e.type === 'use')).toMatchObject({ item: 'friend-call', friendDuration: 2 });
    w.update(1 / 60, [a, b]);
    expect(w.activeProjectiles).toBe(0);
  });
});
