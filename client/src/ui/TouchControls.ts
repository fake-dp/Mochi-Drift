/**
 * 모바일 터치 조작 — 기획서 §4.
 * 왼쪽: 가상 스틱(좌우), 오른쪽: 드리프트(누르고 있기)·아이템·브레이크·가속(자동 가속이 꺼졌을 때), 상단: 일시정지.
 * 버튼 최소 56px, 엄지 영역 배치, 좌우 반전 옵션. 포인터 이벤트로 멀티터치를 처리한다.
 */
export interface TouchState {
  steer: number;
  throttle: number;
  brake: boolean;
  drift: boolean;
  item: boolean;
  /** 이번 샘플에 새로 눌린 것 (sample 후 리셋) */
  itemPressed: boolean;
  throttlePressed: boolean;
  pausePressed: boolean;
}

export interface TouchOptions {
  mirror: boolean;
  autoAccelerate: boolean;
}

export class TouchControls {
  readonly state: TouchState = { steer: 0, throttle: 0, brake: false, drift: false, item: false, itemPressed: false, throttlePressed: false, pausePressed: false };
  private readonly root: HTMLDivElement;
  private readonly stick: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private stickPointer: number | null = null;
  private stickCenterX = 0;
  private stickRadius = 48;
  private readonly held = new Map<number, string>();

  constructor(parent: HTMLElement, opts: TouchOptions) {
    this.root = document.createElement('div');
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="touch-left">
        <div class="touch-stick" data-zone="stick"><div class="touch-knob"></div></div>
      </div>
      <div class="touch-right">
        <button class="touch-btn touch-drift" data-act="drift" type="button">드리프트</button>
        <button class="touch-btn touch-item" data-act="item" type="button">아이템</button>
        <button class="touch-btn touch-brake" data-act="brake" type="button">브레이크</button>
        <button class="touch-btn touch-accel ${opts.autoAccelerate ? 'hidden' : ''}" data-act="accel" type="button">가속</button>
      </div>
      <button class="touch-btn touch-pause" data-act="pause" type="button" aria-label="일시정지"><i></i><i></i></button>
    `;
    parent.appendChild(this.root);
    this.stick = this.root.querySelector('.touch-stick') as HTMLDivElement;
    this.knob = this.root.querySelector('.touch-knob') as HTMLDivElement;
    this.setMirror(opts.mirror);

    // 스틱: 포인터 다운 위치를 중심으로 좌우 이동량 → 조향
    this.stick.addEventListener('pointerdown', (e) => {
      if (this.stickPointer !== null) return;
      this.stickPointer = e.pointerId;
      const rect = this.stick.getBoundingClientRect();
      this.stickCenterX = rect.left + rect.width / 2;
      this.stickRadius = rect.width / 2;
      this.stick.setPointerCapture(e.pointerId);
      this.moveStick(e.clientX);
      e.preventDefault();
    });
    this.stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointer) return;
      this.moveStick(e.clientX);
      e.preventDefault();
    });
    const endStick = (e: PointerEvent): void => {
      if (e.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.state.steer = 0;
      this.knob.style.transform = 'translate(-50%, -50%)';
    };
    this.stick.addEventListener('pointerup', endStick);
    this.stick.addEventListener('pointercancel', endStick);

    // 버튼: 누르는 동안 유지 (여러 손가락 동시 지원)
    this.root.querySelectorAll<HTMLButtonElement>('.touch-btn').forEach((btn) => {
      const act = btn.dataset.act!;
      btn.addEventListener('pointerdown', (e) => {
        btn.setPointerCapture(e.pointerId);
        this.held.set(e.pointerId, act);
        btn.classList.add('down');
        this.press(act);
        e.preventDefault();
      });
      const release = (e: PointerEvent): void => {
        if (this.held.get(e.pointerId) !== act) return;
        this.held.delete(e.pointerId);
        btn.classList.remove('down');
        this.releaseAct(act);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  private moveStick(clientX: number): void {
    const dx = (clientX - this.stickCenterX) / this.stickRadius;
    const v = Math.max(-1, Math.min(1, dx));
    // 데드존 + 부드러운 곡선
    const dz = 0.12;
    const s = Math.abs(v) < dz ? 0 : Math.sign(v) * ((Math.abs(v) - dz) / (1 - dz));
    this.state.steer = s;
    this.knob.style.transform = `translate(calc(-50% + ${(v * this.stickRadius * 0.6).toFixed(1)}px), -50%)`;
  }

  private press(act: string): void {
    const s = this.state;
    switch (act) {
      case 'drift':
        s.drift = true;
        break;
      case 'item':
        s.item = true;
        s.itemPressed = true;
        break;
      case 'brake':
        s.brake = true;
        break;
      case 'accel':
        s.throttle = 1;
        s.throttlePressed = true;
        break;
      case 'pause':
        s.pausePressed = true;
        break;
      default:
        break;
    }
  }

  private releaseAct(act: string): void {
    const s = this.state;
    switch (act) {
      case 'drift':
        s.drift = false;
        break;
      case 'item':
        s.item = false;
        break;
      case 'brake':
        s.brake = false;
        break;
      case 'accel':
        s.throttle = 0;
        break;
      default:
        break;
    }
  }

  /** 샘플링 후 엣지 플래그 리셋 */
  consumeEdges(): void {
    this.state.itemPressed = false;
    this.state.throttlePressed = false;
    this.state.pausePressed = false;
  }

  setMirror(mirror: boolean): void {
    this.root.classList.toggle('mirror', mirror);
  }

  setAutoAccelerate(on: boolean): void {
    (this.root.querySelector('.touch-accel') as HTMLElement).classList.toggle('hidden', on);
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  dispose(): void {
    this.root.remove();
  }
}

/** 터치 기기인지 (또는 ?touch 로 강제) */
export function isTouchDevice(search: string = location.search): boolean {
  if (new URLSearchParams(search).has('touch')) return true;
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  return coarse === true || navigator.maxTouchPoints > 0;
}
