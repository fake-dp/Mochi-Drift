/**
 * 고정 스텝 시뮬레이션 + 가변 렌더 루프.
 * - update(fixedDt)는 항상 같은 간격으로 호출된다 (물리/조작 결정성).
 * - render(alpha, frameDt)는 rAF마다 호출된다.
 */
export interface LoopCallbacks {
  update: (dt: number) => void;
  render: (alpha: number, frameDt: number) => void;
}

export class GameLoop {
  private rafId = 0;
  private running = false;
  private last = 0;
  private accumulator = 0;

  constructor(
    private readonly callbacks: LoopCallbacks,
    private readonly fixedDt = 1 / 60,
    private readonly maxFrameDt = 0.1,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    let frameDt = (now - this.last) / 1000;
    this.last = now;
    // 탭 전환 등으로 긴 공백이 생기면 한꺼번에 따라잡지 않는다.
    if (frameDt > this.maxFrameDt) frameDt = this.maxFrameDt;

    this.accumulator += frameDt;
    while (this.accumulator >= this.fixedDt) {
      this.callbacks.update(this.fixedDt);
      this.accumulator -= this.fixedDt;
    }
    this.callbacks.render(this.accumulator / this.fixedDt, frameDt);
    this.rafId = requestAnimationFrame(this.tick);
  };
}
