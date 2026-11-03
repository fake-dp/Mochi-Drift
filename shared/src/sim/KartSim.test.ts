import { describe, expect, it } from 'vitest';
import { getCharacter } from '../data/characters';
import { KART_TUNING, boostDurationForLevel, driftChargeProgress, driftLevelFor } from '../data/kart';
import { KartSim, type KartInput } from './KartSim';

const DT = 1 / 60;

function input(partial: Partial<KartInput> = {}): KartInput {
  return { throttle: 0, steer: 0, drift: false, throttlePressed: false, ...partial };
}

function run(sim: KartSim, inp: KartInput, seconds: number): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    sim.step(inp, DT);
    sim.integrate(DT);
  }
}

describe('driftLevelFor / boostDurationForLevel', () => {
  it('임계값에 따라 0~3단계를 돌려준다', () => {
    const [t1, t2, t3] = KART_TUNING.driftLevelThresholds;
    expect(driftLevelFor(0)).toBe(0);
    expect(driftLevelFor(t1 - 0.01)).toBe(0);
    expect(driftLevelFor(t1)).toBe(1);
    expect(driftLevelFor(t2)).toBe(2);
    expect(driftLevelFor(t3)).toBe(3);
    expect(driftLevelFor(99)).toBe(3);
  });

  it('미니 부스트 지속시간은 기획서대로 0.6 / 1.0 / 1.5초', () => {
    expect(boostDurationForLevel(0)).toBe(0);
    expect(boostDurationForLevel(1)).toBe(0.6);
    expect(boostDurationForLevel(2)).toBe(1.0);
    expect(boostDurationForLevel(3)).toBe(1.5);
  });

  it('게이지 진행도는 단계 안에서 0~1', () => {
    expect(driftChargeProgress(0)).toBe(0);
    expect(driftChargeProgress(KART_TUNING.driftLevelThresholds[0] / 2)).toBeCloseTo(0.5);
    expect(driftChargeProgress(99)).toBe(1);
  });
});

describe('KartSim', () => {
  it('가속하면 최고 속도까지 올라가고 넘지 않는다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 6);
    expect(sim.speed).toBeCloseTo(KART_TUNING.baseMaxSpeed, 3);
    expect(sim.z).toBeGreaterThan(0); // heading 0 → +Z 로 전진
    expect(sim.velZ).toBeCloseTo(sim.speed, 5);
  });

  it('가속을 놓으면 서서히 멈춘다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    run(sim, input(), 10);
    expect(sim.speed).toBe(0);
  });

  it('브레이크 후 후진이 되고 후진 최고 속도를 넘지 않는다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: -1 }), 5);
    expect(sim.speed).toBeCloseTo(-KART_TUNING.reverseMaxSpeed, 3);
  });

  it('오른쪽 조향이면 heading 이 감소하고(화면 오른쪽), 저속에서는 거의 안 돈다', () => {
    const fast = new KartSim(getCharacter('kong'));
    run(fast, input({ throttle: 1 }), 2);
    const before = fast.heading;
    run(fast, input({ throttle: 1, steer: 1 }), 0.5);
    expect(fast.heading).toBeLessThan(before - 0.3);
    // heading 0 에서 오른쪽으로 돌면 x 는 음수 쪽 (right = (-cos h, sin h))
    expect(fast.velX).toBeLessThan(0);

    const slow = new KartSim(getCharacter('kong'));
    run(slow, input({ steer: 1 }), 1); // 정지 상태
    expect(Math.abs(slow.heading)).toBeLessThan(1e-6);
  });

  it('캐릭터 속도 능력치가 최고 속도에 ±8% 안에서 반영된다', () => {
    const kkomul = new KartSim(getCharacter('kkomul')); // 속도 5
    const bori = new KartSim(getCharacter('bori')); // 속도 2
    expect(kkomul.maxSpeed).toBeCloseTo(KART_TUNING.baseMaxSpeed * 1.08);
    expect(bori.maxSpeed).toBeCloseTo(KART_TUNING.baseMaxSpeed * 0.96);
  });

  it('드리프트: 충전 → 놓으면 단계별 부스트 + 순간 부스터 창', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    const t2 = KART_TUNING.driftLevelThresholds[1];

    sim.step(input({ throttle: 1, steer: 1, drift: true }), DT);
    expect(sim.events.driftStarted).toBe(true);
    expect(sim.drifting).toBe(true);
    expect(sim.driftDir).toBe(1);

    run(sim, input({ throttle: 1, steer: 1, drift: true }), t2 + 0.1);
    expect(sim.driftLevel).toBeGreaterThanOrEqual(2);
    const levelBefore = sim.driftLevel;

    sim.step(input({ throttle: 1, steer: 1, drift: false }), DT);
    expect(sim.events.driftEnded).toBe(levelBefore);
    expect(sim.drifting).toBe(false);
    expect(sim.boosting).toBe(true);
    expect(sim.boostTimer).toBeCloseTo(boostDurationForLevel(levelBefore), 5);
    expect(sim.instantWindowTimer).toBeGreaterThan(0);

    // 창 안에서 가속 재입력 → 순간 부스터
    const boostBefore = sim.boostTimer;
    sim.step(input({ throttle: 1, throttlePressed: true }), DT);
    expect(sim.events.instantBoost).toBe(true);
    expect(sim.boostTimer).toBeGreaterThan(boostBefore);
    expect(sim.instantWindowTimer).toBe(0);
  });

  it('드리프트 충전이 1단계 미만이면 부스트가 없다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    run(sim, input({ throttle: 1, steer: -1, drift: true }), 0.2);
    expect(sim.driftDir).toBe(-1);
    sim.step(input({ throttle: 1 }), DT);
    expect(sim.events.driftEnded).toBe(0);
    expect(sim.boosting).toBe(false);
    expect(sim.instantWindowTimer).toBe(0);
  });

  it('순간 부스터 창이 지나면 가속 재입력해도 추가 부스트가 없다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    run(sim, input({ throttle: 1, steer: 1, drift: true }), 1);
    sim.step(input({ throttle: 1 }), DT);
    run(sim, input({ throttle: 1 }), KART_TUNING.instantBoostWindow + 0.05);
    sim.step(input({ throttle: 1, throttlePressed: true }), DT);
    expect(sim.events.instantBoost).toBe(false);
  });

  it('부스트 중에는 최고 속도가 올라가고 끝나면 되돌아온다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    sim.applyBoost(1.0);
    run(sim, input({ throttle: 1 }), 0.9);
    expect(sim.speed).toBeGreaterThan(KART_TUNING.baseMaxSpeed * 1.2);
    run(sim, input({ throttle: 1 }), 3);
    expect(sim.speed).toBeCloseTo(KART_TUNING.baseMaxSpeed, 3);
  });

  it('트랙 밖에서는 최고 속도가 떨어진다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    sim.offTrack = true;
    run(sim, input({ throttle: 1 }), 3);
    expect(sim.speed).toBeCloseTo(KART_TUNING.baseMaxSpeed * KART_TUNING.offTrackSpeedMult, 3);
  });

  it('토도는 드리프트 충전이 더 빠르다', () => {
    const kong = new KartSim(getCharacter('kong'));
    const todo = new KartSim(getCharacter('todo'));
    for (const s of [kong, todo]) {
      run(s, input({ throttle: 1 }), 3);
      run(s, input({ throttle: 1, steer: 1, drift: true }), 1);
    }
    expect(todo.driftCharge).toBeGreaterThan(kong.driftCharge);
  });

  it('충돌 피드백: 벽에 막히면 속도를 잃는다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    const lost = sim.applyCollisionFeedback(sim.x, sim.y, sim.z, 0, 0);
    expect(lost).toBeGreaterThan(20);
    expect(sim.speed).toBe(0);
  });

  it('controlEnabled=false 면 입력을 무시한다', () => {
    const sim = new KartSim(getCharacter('kong'));
    sim.controlEnabled = false;
    run(sim, input({ throttle: 1, steer: 1 }), 2);
    expect(sim.speed).toBe(0);
    expect(sim.heading).toBe(0);
  });
});
