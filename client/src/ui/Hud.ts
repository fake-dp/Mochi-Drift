import { DRIFT_LEVEL_COLORS, driftChargeProgress } from '@shared/data/kart';
import type { KartSim } from '@shared/sim/KartSim';
import { formatTime } from './format';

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
  private readonly cache = new Map<HTMLElement, string>();
  private centerTimer = 0;
  private centerKey = '';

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
