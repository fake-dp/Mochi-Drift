import { DRIFT_LEVEL_COLORS, driftChargeProgress } from '@shared/data/kart';
import { ITEMS, type ItemId } from '@shared/data/items';
import type { KartSim } from '@shared/sim/KartSim';
import { formatTime } from './format';
import { ITEM_ICONS } from './itemIcons';

const ROULETTE_ORDER: ItemId[] = ['cry-bomb', 'snack-lure', 'bubble-shield', 'courage-boost'];

/**
 * 레이스 HUD: 순위, 랩, 타이머, 속도, 드리프트 게이지, 중앙 메시지(카운트다운·랩 알림), 역주행 경고.
 * DOM 텍스트는 값이 바뀔 때만 갱신한다.
 */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly rankNum: HTMLElement;
  private readonly rankTotal: HTMLElement;
  private readonly lapNum: HTMLElement;
  private readonly lapTotal: HTMLElement;
  private readonly time: HTMLElement;
  private readonly lapTime: HTMLElement;
  private readonly bestTime: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly driftSegs: HTMLElement[] = [];
  private readonly center: HTMLElement;
  private readonly sub: HTMLElement;
  private readonly wrongWay: HTMLElement;
  private readonly slots: HTMLElement[] = [];
  private readonly slotIcons: HTMLElement[] = [];
  private readonly slotNames: HTMLElement[] = [];
  private readonly fxCry: HTMLElement;
  private readonly fxEat: HTMLElement;
  private readonly statusLine: HTMLElement;
  private readonly cache = new Map<HTMLElement, string>();
  private centerTimer = 0;
  private centerKey = '';
  private rouletteTick = 0;
  private rouletteIndex = 0;
  private eatTimer = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <div class="hud-rank"><span class="hud-rank-num">1</span><span class="hud-rank-total">/ 1</span></div>
      <div class="hud-topright">
        <div class="hud-lap">랩 <b class="hud-lap-num">1</b><span class="hud-lap-total">/ 3</span></div>
        <div class="hud-time"><div class="hud-time-main">0:00.00</div><div class="hud-time-row"><span>랩</span><b class="hud-lap-time">0:00.00</b></div><div class="hud-time-row"><span>베스트</span><b class="hud-best">-:--.--</b></div></div>
      </div>
      <div class="hud-bottomright">
        <div class="hud-drift"><i></i><i></i><i></i></div>
        <div class="hud-speed"><b class="hud-speed-num">0</b><span>km/h</span></div>
      </div>
      <div class="hud-center"><div class="hud-center-main"></div><div class="hud-center-sub"></div></div>
      <div class="hud-wrongway">반대 방향!</div>
      <div class="hud-items">
        <div class="hud-slot hud-slot-main"><div class="hud-slot-icon"></div><div class="hud-slot-name"></div></div>
        <div class="hud-slot hud-slot-sub"><div class="hud-slot-icon"></div><div class="hud-slot-name"></div></div>
        <div class="hud-gauge"><div class="hud-gauge-bar"><i></i></div><div class="hud-gauge-stored"><b></b><b></b></div><span>부스터</span></div>
        <div class="hud-status"></div>
      </div>
      <div class="hud-fx-cry"></div>
      <div class="hud-fx-eat">냠냠…</div>
    `;
    parent.appendChild(this.root);
    const q = (sel: string): HTMLElement => this.root.querySelector(sel) as HTMLElement;
    this.rankNum = q('.hud-rank-num');
    this.rankTotal = q('.hud-rank-total');
    this.lapNum = q('.hud-lap-num');
    this.lapTotal = q('.hud-lap-total');
    this.time = q('.hud-time-main');
    this.lapTime = q('.hud-lap-time');
    this.bestTime = q('.hud-best');
    this.speed = q('.hud-speed-num');
    this.root.querySelectorAll('.hud-drift i').forEach((el) => this.driftSegs.push(el as HTMLElement));
    this.center = q('.hud-center-main');
    this.sub = q('.hud-center-sub');
    this.wrongWay = q('.hud-wrongway');
    this.root.querySelectorAll('.hud-slot').forEach((el) => {
      this.slots.push(el as HTMLElement);
      this.slotIcons.push(el.querySelector('.hud-slot-icon') as HTMLElement);
      this.slotNames.push(el.querySelector('.hud-slot-name') as HTMLElement);
    });
    this.fxCry = q('.hud-fx-cry');
    this.fxEat = q('.hud-fx-eat');
    this.statusLine = q('.hud-status');
  }

  /**
   * 아이템 슬롯 표시. 룰렛 중이면 첫 빈 슬롯에서 아이템이 돌아간다.
   */
  setItems(slots: ReadonlyArray<ItemId | null>, rouletteTimer: number, dt: number): void {
    let rouletteSlot = -1;
    if (rouletteTimer > 0) {
      rouletteSlot = slots.indexOf(null);
      this.rouletteTick += dt;
      if (this.rouletteTick > 0.08) {
        this.rouletteTick = 0;
        this.rouletteIndex = (this.rouletteIndex + 1) % ROULETTE_ORDER.length;
      }
    }
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!;
      const icon = this.slotIcons[i]!;
      const name = this.slotNames[i]!;
      let item = slots[i] ?? null;
      let rolling = false;
      if (i === rouletteSlot) {
        item = ROULETTE_ORDER[this.rouletteIndex]!;
        rolling = true;
      }
      const key = item ? `${item}${rolling ? ':r' : ''}` : '';
      if (this.cache.get(slot) === key) continue;
      this.cache.set(slot, key);
      slot.classList.toggle('filled', Boolean(item) && !rolling);
      slot.classList.toggle('rolling', rolling);
      icon.innerHTML = item ? ITEM_ICONS[item] : '';
      name.textContent = item && !rolling ? ITEMS[item].name : '';
    }
  }

  /** 스피드전 부스터 게이지 (0~1) 와 보관 수 */
  private gaugeEls: { box: HTMLElement; bar: HTMLElement; stored: HTMLElement[] } | null = null;
  private gaugeStored = -1;

  setGauge(fill: number, stored: number): void {
    // 매 프레임 호출되므로 요소를 한 번만 찾는다
    this.gaugeEls ??= {
      box: this.root.querySelector('.hud-gauge') as HTMLElement,
      bar: this.root.querySelector('.hud-gauge-bar i') as HTMLElement,
      stored: Array.from(this.root.querySelectorAll('.hud-gauge-stored b')) as HTMLElement[],
    };
    const g = this.gaugeEls.box;
    if (!g.classList.contains('show')) {
      g.classList.add('show');
      this.root.classList.add('hud-speed');
    }
    const bar = this.gaugeEls.bar;
    const style = `transform:scaleX(${fill.toFixed(3)})`;
    if (bar.getAttribute('style') !== style) bar.setAttribute('style', style);
    if (stored !== this.gaugeStored) {
      this.gaugeStored = stored;
      this.gaugeEls.stored.forEach((el, i) => el.classList.toggle('on', i < stored));
    }
  }

  /** 상태 효과 연출 (플레이어) */
  setStatus(sim: KartSim, dt: number): void {
    this.fxCry.classList.toggle('show', sim.crying);
    this.root.classList.toggle('fx-wet', sim.wet);
    this.root.classList.toggle('fx-sticky', sim.sticky);
    this.root.classList.toggle('fx-float', sim.floating);
    this.root.classList.toggle('fx-blanket', sim.blanketed);
    this.root.classList.toggle('fx-magnet', sim.magnetActive && sim.magnetHasTarget);
    this.root.classList.toggle('fx-boost', sim.boosting);
    if (sim.stunned) this.eatTimer = 0.6;
    else this.eatTimer = Math.max(0, this.eatTimer - dt);
    this.fxEat.classList.toggle('show', sim.stunned || this.eatTimer > 0);
    let status = '';
    if (sim.shielded) status = `보호막 ${Math.ceil(sim.shieldTimer)}`;
    else if (sim.blanketed) status = '이불! 드리프트 연타';
    else if (sim.hugged) status = '꽉 안김! 부딪혀서 떼기';
    else if (sim.napping) status = '졸려…';
    else if (sim.friendActive) status = '친구가 밀어준다!';
    else if (sim.floating) status = '둥둥~';
    else if (sim.magnetActive) status = sim.magnetHasTarget ? '자석! 앞 차에게 쭉' : '자석… 앞에 아무도 없다';
    else if (sim.sticky) status = '끈적끈적…';
    else if (sim.wet) status = '미끌미끌!';
    else if (sim.crying) status = '엉엉…';
    this.set(this.statusLine, status);
  }

  private set(el: HTMLElement, text: string): void {
    if (this.cache.get(el) === text) return;
    this.cache.set(el, text);
    el.textContent = text;
  }

  setRank(rank: number, total: number): void {
    this.set(this.rankNum, String(rank));
    this.set(this.rankTotal, `/ ${total}`);
  }

  setLap(lap: number, total: number): void {
    this.set(this.lapNum, String(lap));
    this.set(this.lapTotal, `/ ${total}`);
  }

  setTimes(race: number, lap: number, best: number | null): void {
    this.set(this.time, formatTime(race));
    this.set(this.lapTime, formatTime(lap));
    this.set(this.bestTime, formatTime(best));
  }

  setKart(sim: KartSim): void {
    this.set(this.speed, String(Math.round(Math.abs(sim.speed) * 3.6)));
    const level = sim.drifting ? sim.driftLevel : 0;
    const prog = sim.drifting ? driftChargeProgress(sim.driftCharge) : 0;
    for (let i = 0; i < 3; i++) {
      const seg = this.driftSegs[i]!;
      const segLevel = (i + 1) as 1 | 2 | 3;
      let fill = 0;
      if (level >= segLevel) fill = 1;
      else if (level === i) fill = prog;
      const color = DRIFT_LEVEL_COLORS[segLevel];
      const style = `--fill:${fill.toFixed(2)};--seg:${color}`;
      if (seg.getAttribute('style') !== style) seg.setAttribute('style', style);
    }
    this.root.classList.toggle('hud-boosting', sim.boosting);
  }

  /** 자유 주행 모드: 순위·랩·시간을 숨긴다 */
  setMode(mode: 'race' | 'free' | 'time-attack'): void {
    this.root.classList.toggle('hud-free', mode === 'free');
    this.root.classList.toggle('hud-ta', mode === 'time-attack');
  }

  setWrongWay(on: boolean): void {
    this.wrongWay.classList.toggle('show', on);
  }

  /** 중앙 큰 메시지. key 가 바뀔 때만 애니메이션을 다시 시작한다 */
  showCenter(main: string, sub = '', key = main, duration = 1.2, cls = ''): void {
    if (this.centerKey !== key) {
      this.centerKey = key;
      this.center.textContent = main;
      this.sub.textContent = sub;
      this.center.className = `hud-center-main pop ${cls}`;
      // 리플로우로 애니메이션 재시작
      void this.center.offsetWidth;
      this.center.classList.add('show');
    }
    this.centerTimer = duration;
  }

  clearCenter(): void {
    this.centerKey = '';
    this.centerTimer = 0;
    this.center.classList.remove('show');
    this.center.textContent = '';
    this.sub.textContent = '';
  }

  update(dt: number): void {
    if (this.centerTimer > 0) {
      this.centerTimer -= dt;
      if (this.centerTimer <= 0) this.clearCenter();
    }
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  dispose(): void {
    this.root.remove();
  }
}
