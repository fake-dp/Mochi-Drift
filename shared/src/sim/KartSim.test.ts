import { describe, expect, it } from 'vitest';
import { getCharacter } from '../data/characters';
import { ITEM_RULES } from '../data/items';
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

describe('KartSim 상태 효과 (아이템)', () => {
  it('울음 폭탄: 감속 + 지속 후 회복, 무적 1초 추가', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    expect(sim.applyHit('cry', 2.0)).toBe(true);
    expect(sim.events.hit).toBe('cry');
    expect(sim.crying).toBe(true);
    expect(sim.invulnTimer).toBeCloseTo(3.0);
    run(sim, input({ throttle: 1 }), 1.5);
    expect(sim.speed).toBeLessThan(KART_TUNING.baseMaxSpeed * 0.6);
    // 무적 중엔 다시 안 맞는다
    expect(sim.applyHit('cry', 2.0)).toBe(false);
    run(sim, input({ throttle: 1 }), 5);
    expect(sim.crying).toBe(false);
    expect(sim.speed).toBeCloseTo(KART_TUNING.baseMaxSpeed, 2);
  });

  it('간식 미끼: 멈추고 조작 불가, 지속 후 다시 출발', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    sim.applyHit('eat', 1.2);
    expect(sim.stunned).toBe(true);
    expect(sim.speed).toBe(0);
    run(sim, input({ throttle: 1, steer: 1 }), 1.0);
    expect(sim.speed).toBe(0);
    expect(sim.heading).toBe(0);
    run(sim, input({ throttle: 1 }), 1.0);
    expect(sim.stunned).toBe(false);
    expect(sim.speed).toBeGreaterThan(5);
  });

  it('보호막은 공격 1회를 막고 터진다', () => {
    const sim = new KartSim(getCharacter('kong'));
    sim.activateShield(8);
    expect(sim.shielded).toBe(true);
    expect(sim.applyHit('cry', 2.0)).toBe(false);
    expect(sim.events.shieldPopped).toBe(true);
    expect(sim.shielded).toBe(false);
    expect(sim.crying).toBe(false);
    run(sim, input(), 1.2); // 무적 1초 지나면
    expect(sim.applyHit('cry', 2.0)).toBe(true);
  });

  it('보호막은 시간이 지나면 사라진다', () => {
    const sim = new KartSim(getCharacter('kong'));
    sim.activateShield(1.0);
    run(sim, input(), 1.1);
    expect(sim.shielded).toBe(false);
  });

  it('밀침은 속도 벡터에 더해지고 감쇠한다', () => {
    const sim = new KartSim(getCharacter('kong'));
    sim.push(9, 0);
    sim.step(input(), DT);
    expect(sim.velX).toBeGreaterThan(5);
    run(sim, input(), 1.5);
    expect(Math.abs(sim.velX)).toBeLessThan(0.05);
  });

  it('외부 속도 배율(봇 난이도·러버밴딩)이 최고 속도에 반영된다', () => {
    const sim = new KartSim(getCharacter('kong'));
    sim.externalSpeedMult = 0.9;
    expect(sim.maxSpeed).toBeCloseTo(KART_TUNING.baseMaxSpeed * 0.9);
  });

  it('피격되면 드리프트가 끊긴다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    run(sim, input({ throttle: 1, steer: 1, drift: true }), 1);
    expect(sim.drifting).toBe(true);
    sim.applyHit('cry', 2.0);
    expect(sim.drifting).toBe(false);
    expect(sim.driftCharge).toBe(0);
  });
});

describe('KartSim 트랙 기믹 배율', () => {
  it('흐름(컨베이어·바람)은 충돌 피드백에서 속도 손실로 치지 않는다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    for (let i = 0; i < 60; i++) {
      sim.flowZ = -7; // 역방향 컨베이어
      sim.step(input({ throttle: 1 }), DT);
      // 물리가 의도한 속도 그대로 움직였다고 가정
      const lost = sim.applyCollisionFeedback(sim.x + sim.velX * DT, sim.y, sim.z + sim.velZ * DT, sim.velX, sim.velZ);
      expect(lost).toBe(0);
    }
    expect(sim.speed).toBeCloseTo(KART_TUNING.baseMaxSpeed, 1);
    expect(sim.velZ).toBeCloseTo(KART_TUNING.baseMaxSpeed - 7, 1);
  });

  it('그립이 낮으면 조향이 둔해지고, 표면 속도 배율은 최고 속도를 낮춘다', () => {
    const normal = new KartSim(getCharacter('kong'));
    const icy = new KartSim(getCharacter('kong'));
    run(normal, input({ throttle: 1 }), 3);
    run(icy, input({ throttle: 1 }), 3);
    for (let i = 0; i < 30; i++) {
      normal.step(input({ throttle: 1, steer: 1 }), DT);
      icy.gripMult = 0.4;
      icy.step(input({ throttle: 1, steer: 1 }), DT);
    }
    expect(Math.abs(icy.heading)).toBeLessThan(Math.abs(normal.heading));
    const slow = new KartSim(getCharacter('kong'));
    run(slow, input({ throttle: 1 }), 4);
    for (let i = 0; i < 180; i++) {
      slow.surfaceSpeedMult = 0.55;
      slow.step(input({ throttle: 1 }), DT);
    }
    expect(slow.speed).toBeCloseTo(KART_TUNING.baseMaxSpeed * 0.55, 1);
    // 배율은 매 스텝 리셋된다
    expect(slow.surfaceSpeedMult).toBe(1);
    expect(slow.gripMult).toBe(1);
  });
});

describe('KartSim 스피드전 부스터 게이지', () => {
  it('드리프트로 게이지가 차서 부스터를 보관하고(최대 2), 사용하면 부스트', () => {
    const sim = new KartSim(getCharacter('kong'));
    sim.gaugeEnabled = true;
    run(sim, input({ throttle: 1 }), 3);
    let earned = 0;
    for (let i = 0; i < 60 * 12; i++) {
      sim.step(input({ throttle: 1, steer: 1, drift: true }), DT);
      if (sim.events.gaugeEarned) earned++;
      if (sim.speed < KART_TUNING.driftCancelSpeed + 1) sim.speed = 25; // 긴 드리프트 유지
    }
    expect(earned).toBeGreaterThanOrEqual(2);
    expect(sim.storedBoosts).toBe(KART_TUNING.gaugeMaxStored);
    sim.step(input({ throttle: 1 }), DT); // 드리프트 종료 (미니 부스트)
    run(sim, input({ throttle: 1 }), 3);
    expect(sim.boosting).toBe(false);
    expect(sim.useGaugeBoost()).toBe(true);
    expect(sim.boosting).toBe(true);
    expect(sim.storedBoosts).toBe(1);
    sim.step(input({ throttle: 1 }), DT);
    expect(sim.events.gaugeUsed).toBe(true);
    sim.step(input({ throttle: 1 }), DT);
    expect(sim.events.gaugeUsed).toBe(false);
  });

  it('게이지 규칙이 꺼져 있으면 차지도 쓰지도 않는다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    run(sim, input({ throttle: 1, steer: 1, drift: true }), 2);
    expect(sim.storedBoosts).toBe(0);
    expect(sim.useGaugeBoost()).toBe(false);
  });
});

describe('KartSim 추가 상태 (둥둥·끈적·미끌·자석)', () => {
  it('둥둥 상태는 속도·조향이 크게 줄고 시간이 지나면 풀린다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 4);
    const before = sim.maxSpeed;
    expect(sim.applyHit('float', 1.5)).toBe(true);
    expect(sim.floating).toBe(true);
    expect(sim.maxSpeed).toBeCloseTo(before * ITEM_RULES.floatSpeedMult, 3);
    run(sim, input({ throttle: 1 }), 2);
    expect(sim.floating).toBe(false);
  });

  it('끈적 상태는 무적이 짧아 웅덩이 안에서 다시 끈적해질 수 있다', () => {
    const sim = new KartSim(getCharacter('kong'));
    expect(sim.applyHit('sticky', 1.2)).toBe(true);
    expect(sim.invulnTimer).toBeLessThanOrEqual(ITEM_RULES.stickyReHitSec + 1e-9);
    run(sim, input({ throttle: 1 }), ITEM_RULES.stickyReHitSec + 0.1);
    expect(sim.sticky).toBe(true);
    expect(sim.applyHit('sticky', 1.2)).toBe(true);
  });

  it('미끌 상태는 그립을 낮춘다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    sim.applyHit('wet', 3);
    sim.step(input({ throttle: 1, steer: 1 }), DT);
    // 같은 조건의 보통 카트보다 덜 돈다
    const dry = new KartSim(getCharacter('kong'));
    run(dry, input({ throttle: 1 }), 3);
    const h0 = dry.heading;
    dry.step(input({ throttle: 1, steer: 1 }), DT);
    const wetTurn = Math.abs(sim.heading - h0);
    const dryTurn = Math.abs(dry.heading - h0);
    expect(wetTurn).toBeLessThan(dryTurn);
  });

  it('자석은 대상이 있을 때만 빨라지고 대상 쪽으로 조향을 보정한다', () => {
    const sim = new KartSim(getCharacter('kong'));
    run(sim, input({ throttle: 1 }), 3);
    const base = sim.maxSpeed;
    sim.activateMagnet(3);
    expect(sim.maxSpeed).toBeCloseTo(base, 6); // 대상 없음
    sim.magnetHasTarget = true;
    sim.magnetTx = sim.x - 30; // 왼쪽 앞 (heading 0 = +Z, 왼쪽 = +X? 좌측 법선은 (cos h, -sin h) = (1, 0))
    sim.magnetTz = sim.z + 30;
    expect(sim.maxSpeed).toBeGreaterThan(base);
    const h0 = sim.heading;
    run(sim, input({ throttle: 1, steer: 0 }), 0.5);
    // 대상이 -X 쪽이면 heading 은 음수 방향(오른쪽 회전)으로 돈다: atan2(-30, 30) < 0
    expect(sim.heading).toBeLessThan(h0);
  });
});
