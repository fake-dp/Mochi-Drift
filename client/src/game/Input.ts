import type { KartInput } from '@shared/sim/KartSim';
import type { TouchControls } from '../ui/TouchControls';

/**
 * 키보드·게임패드 입력 — 기획서 §4.
 * sample() 을 고정 스텝마다 한 번 호출해 KartInput 과 UI 입력(아이템·뒤보기·일시정지)을 얻는다.
 */
export interface FrameInput extends KartInput {
  item: boolean;
  itemPressed: boolean;
  lookBack: boolean;
  pausePressed: boolean;
  /** 메뉴/결과 화면의 "확인" (Enter/Space/A 버튼) */
  confirmPressed: boolean;
  /** 마지막 체크포인트로 되돌리기 (R) */
  resetPressed: boolean;
}

const KEY_ACCEL = new Set(['ArrowUp', 'KeyW']);
const KEY_BRAKE = new Set(['ArrowDown', 'KeyS']);
const KEY_LEFT = new Set(['ArrowLeft', 'KeyA']);
const KEY_RIGHT = new Set(['ArrowRight', 'KeyD']);
const KEY_DRIFT = new Set(['ShiftLeft', 'ShiftRight', 'Space']);
const KEY_ITEM = new Set(['ControlLeft', 'ControlRight', 'KeyE']);
const KEY_LOOKBACK = new Set(['KeyC']);
const KEY_PAUSE = new Set(['Escape']);
const KEY_CONFIRM = new Set(['Enter', 'Space']);
const KEY_RESET = new Set(['KeyR']);

const GP = { A: 0, Y: 3, RB: 5, LT: 6, RT: 7, START: 9 } as const;
const GP_DEADZONE = 0.18;

export class Input {
  /** 자동 가속 옵션 (접근성·모바일 기본) */
  autoAccelerate = false;
  /** 터치 조작 (모바일). 있으면 키보드·패드와 합친다 */
  touch: TouchControls | null = null;

  private readonly down = new Set<string>();
  private throttleEdge = false;
  private itemEdge = false;
  private pauseEdge = false;
  private confirmEdge = false;
  private resetEdge = false;
  private gpPrev = { throttle: false, item: false, pause: false, confirm: false };
  private readonly out: FrameInput = {
    throttle: 0,
    steer: 0,
    drift: false,
    throttlePressed: false,
    item: false,
    itemPressed: false,
    lookBack: false,
    pausePressed: false,
    confirmPressed: false,
    resetPressed: false,
  };

  constructor(private readonly target: Window = window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (isGameKey(e.code)) e.preventDefault();
    this.down.add(e.code);
    if (KEY_ACCEL.has(e.code)) this.throttleEdge = true;
    if (KEY_ITEM.has(e.code)) this.itemEdge = true;
    if (KEY_PAUSE.has(e.code)) this.pauseEdge = true;
    if (KEY_CONFIRM.has(e.code)) this.confirmEdge = true;
    if (KEY_RESET.has(e.code)) this.resetEdge = true;
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.down.clear();
  };

  private any(keys: Set<string>): boolean {
    for (const k of keys) if (this.down.has(k)) return true;
    return false;
  }

  /** 고정 스텝마다 호출. 반환 객체는 재사용된다 */
  sample(): FrameInput {
    const o = this.out;
    let throttle = 0;
    if (this.any(KEY_ACCEL)) throttle += 1;
    if (this.any(KEY_BRAKE)) throttle -= 1;
    let steer = 0;
    if (this.any(KEY_LEFT)) steer -= 1;
    if (this.any(KEY_RIGHT)) steer += 1;
    let drift = this.any(KEY_DRIFT);
    let item = this.any(KEY_ITEM);
    let lookBack = this.any(KEY_LOOKBACK);
    let throttlePressed = this.throttleEdge;
    let itemPressed = this.itemEdge;
    let pausePressed = this.pauseEdge;
    let confirmPressed = this.confirmEdge;
    const resetPressed = this.resetEdge;
    this.throttleEdge = this.itemEdge = this.pauseEdge = this.confirmEdge = this.resetEdge = false;

    // 게임패드 (첫 번째 연결된 것)
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads.find((p) => p && p.connected) ?? null;
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > GP_DEADZONE) steer += Math.sign(ax) * ((Math.abs(ax) - GP_DEADZONE) / (1 - GP_DEADZONE));
      const rt = pad.buttons[GP.RT]?.value ?? 0;
      const lt = pad.buttons[GP.LT]?.value ?? 0;
      throttle += rt - lt;
      const gpThrottle = rt > 0.3;
      if (gpThrottle && !this.gpPrev.throttle) throttlePressed = true;
      this.gpPrev.throttle = gpThrottle;
      if (pad.buttons[GP.RB]?.pressed) drift = true;
      const gpItem = pad.buttons[GP.A]?.pressed ?? false;
      if (gpItem) item = true;
      if (gpItem && !this.gpPrev.item) {
        itemPressed = true;
        confirmPressed = true;
      }
      this.gpPrev.item = gpItem;
      if (pad.buttons[GP.Y]?.pressed) lookBack = true;
      const gpPause = pad.buttons[GP.START]?.pressed ?? false;
      if (gpPause && !this.gpPrev.pause) pausePressed = true;
      this.gpPrev.pause = gpPause;
    }

    // 터치
    const t = this.touch?.state;
    if (t) {
      steer += t.steer;
      if (t.brake) throttle -= 1;
      else throttle += t.throttle;
      if (t.drift) drift = true;
      if (t.item) item = true;
      if (t.itemPressed) itemPressed = true;
      if (t.throttlePressed) throttlePressed = true;
      if (t.pausePressed) pausePressed = true;
      this.touch?.consumeEdges();
    }

    if (this.autoAccelerate && throttle === 0) throttle = 1;

    o.throttle = clamp(throttle, -1, 1);
    o.steer = clamp(steer, -1, 1);
    o.drift = drift;
    o.throttlePressed = throttlePressed;
    o.item = item;
    o.itemPressed = itemPressed;
    o.lookBack = lookBack;
    o.pausePressed = pausePressed;
    o.confirmPressed = confirmPressed;
    o.resetPressed = resetPressed;
    return o;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }
}

function isGameKey(code: string): boolean {
  return (
    KEY_ACCEL.has(code) ||
    KEY_BRAKE.has(code) ||
    KEY_LEFT.has(code) ||
    KEY_RIGHT.has(code) ||
    KEY_DRIFT.has(code) ||
    KEY_ITEM.has(code) ||
    KEY_LOOKBACK.has(code) ||
    KEY_RESET.has(code)
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
