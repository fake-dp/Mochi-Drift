import { RACE_RULES } from '../data/race';
import { KART_TUNING } from '../data/kart';

/**
 * 카운트다운 상태 기계 + 출발 부스터 판정 (기획서 §5.2).
 * 3 → 2 → 1 → GO. GO 직전 `startBoostWindow` 안에 가속을 누르기 시작했으면 출발 부스터.
 */
export type CountdownPhase = 'wait' | 'count' | 'go' | 'done';

export class Countdown {
  private elapsed = 0;
  private throttleHeldSince: number | null = null;
  /** GO 순간에 결정되는 출발 부스터 여부 */
  startBoost = false;
  private goFired = false;

  get phase(): CountdownPhase {
    const t = this.elapsed;
    if (t < RACE_RULES.countdownDelaySec) return 'wait';
    if (t < this.goTime) return 'count';
    if (t < this.goTime + RACE_RULES.goDisplaySec) return 'go';
    return 'done';
  }

  /** GO 가 되는 시각 */
  get goTime(): number {
    return RACE_RULES.countdownDelaySec + RACE_RULES.countdownSteps * RACE_RULES.countdownStepSec;
  }

  /** 지금 표시할 숫자 (3,2,1). count 단계가 아니면 null */
  get number(): number | null {
    if (this.phase !== 'count') return null;
    const into = this.elapsed - RACE_RULES.countdownDelaySec;
    return RACE_RULES.countdownSteps - Math.floor(into / RACE_RULES.countdownStepSec);
  }

  /** 현재 숫자 안에서의 진행도 0~1 (연출용) */
  get numberProgress(): number {
    if (this.phase !== 'count') return 0;
    const into = this.elapsed - RACE_RULES.countdownDelaySec;
    return (into % RACE_RULES.countdownStepSec) / RACE_RULES.countdownStepSec;
  }

  get started(): boolean {
    return this.elapsed >= this.goTime;
  }

  /** 서버 시계에 맞춰 경과 시간을 직접 맞춘다 (멀티). 이후 update(dt) 로 GO 전이를 감지한다 */
  syncTo(elapsedSec: number): void {
    this.elapsed = Math.max(0, elapsedSec);
  }

  /** GO 이후 경과 시간 (레이스 타이머) */
  get raceTime(): number {
    return Math.max(0, this.elapsed - this.goTime);
  }

  /**
   * @returns 이 스텝에서 GO 가 울렸으면 true
   */
  update(dt: number, throttleHeld: boolean): boolean {
    const wasStarted = this.started;
    this.elapsed += dt;
    if (!wasStarted) {
      if (throttleHeld) {
        if (this.throttleHeldSince === null) this.throttleHeldSince = this.elapsed;
      } else {
        this.throttleHeldSince = null;
      }
    }
    if (!wasStarted && this.started && !this.goFired) {
      this.goFired = true;
      this.startBoost = this.throttleHeldSince !== null && this.goTime - this.throttleHeldSince <= KART_TUNING.startBoostWindow;
      return true;
    }
    return false;
  }
}
