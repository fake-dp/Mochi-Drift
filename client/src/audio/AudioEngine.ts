import type { TrackTheme } from '@shared/track';

/**
 * 코드 합성 사운드 (외부 에셋 없음, 기획서 §9: 엔진음 대신 "뿌릉", 캐릭터별 짧은 의성어, 맵별 경쾌한 BGM).
 * - WebAudio 는 사용자 입력 뒤에만 켜지므로 첫 클릭/키 입력에서 resume 한다.
 * - 효과음은 짧은 오실레이터 + 엔벌로프, BGM 은 테마별 음계·템포로 돌아가는 간단한 시퀀서.
 */
export type Sfx =
  | 'ui'
  | 'count'
  | 'go'
  | 'drift1'
  | 'drift2'
  | 'drift3'
  | 'boost'
  | 'instant'
  | 'pickup'
  | 'roulette'
  | 'use'
  | 'hit'
  | 'eat'
  | 'shield'
  | 'pop'
  | 'lap'
  | 'finish'
  | 'bump'
  | 'jump'
  | 'overtake'
  | 'gauge';

interface Theme {
  bpm: number;
  /** 반음 단위 음계 (루트 기준) */
  scale: number[];
  root: number;
  /** 멜로디 패턴: 음계 인덱스 (-1 = 쉼) */
  melody: number[];
  bass: number[];
  wave: OscillatorType;
}

const THEMES: Record<TrackTheme | 'menu', Theme> = {
  menu: { bpm: 96, scale: [0, 2, 4, 7, 9], root: 60, melody: [0, 2, 4, 2, 0, -1, 4, 7, 4, 2, 0, -1, 2, 4, 2, -1], bass: [0, 0, 7, 7, 5, 5, 7, 7], wave: 'triangle' },
  field: { bpm: 128, scale: [0, 2, 4, 7, 9], root: 64, melody: [0, 2, 4, 7, 4, 2, 0, -1, 4, 4, 7, 9, 7, 4, 2, -1], bass: [0, 0, 5, 5, 7, 7, 0, 0], wave: 'square' },
  'flower-hill': { bpm: 120, scale: [0, 2, 4, 5, 7, 9, 11], root: 62, melody: [0, 2, 4, 5, 4, 2, 0, -1, 2, 4, 5, 7, 5, 4, 2, -1], bass: [0, 0, 5, 5, 7, 7, 5, 5], wave: 'triangle' },
  factory: { bpm: 136, scale: [0, 3, 5, 7, 10], root: 57, melody: [0, 0, 3, 5, 0, 0, 7, 5, 3, 3, 5, 7, 10, 7, 5, 3], bass: [0, 0, 0, 0, 3, 3, 5, 5], wave: 'square' },
  snow: { bpm: 112, scale: [0, 2, 4, 7, 9, 12], root: 67, melody: [0, 4, 7, 12, 9, 7, 4, -1, 2, 4, 7, 9, 7, 4, 2, -1], bass: [0, 0, 7, 7, 9, 9, 7, 7], wave: 'sine' },
  toyroom: { bpm: 140, scale: [0, 2, 3, 7, 8], root: 59, melody: [0, 3, 7, 8, 7, 3, 0, -1, 2, 3, 7, 8, 7, 3, 2, -1], bass: [0, 0, 3, 3, 7, 7, 8, 8], wave: 'square' },
  storm: { bpm: 150, scale: [0, 2, 3, 5, 7, 10], root: 55, melody: [0, 3, 5, 7, 10, 7, 5, 3, 0, 3, 5, 7, 5, 3, 2, 0], bass: [0, 0, 0, 0, 5, 5, 3, 3], wave: 'sawtooth' },
  rainbow: { bpm: 132, scale: [0, 2, 4, 7, 9, 11, 12], root: 64, melody: [0, 2, 4, 7, 9, 11, 12, 9, 7, 4, 2, 0, 4, 7, 4, -1], bass: [0, 0, 9, 9, 7, 7, 5, 5], wave: 'triangle' },
  farm: { bpm: 124, scale: [0, 2, 4, 5, 7, 9], root: 62, melody: [0, 0, 2, 4, 5, 4, 2, -1, 4, 4, 5, 7, 9, 7, 5, 4], bass: [0, 0, 7, 7, 5, 5, 7, 7], wave: 'square' },
  harbor: { bpm: 108, scale: [0, 2, 3, 7, 10, 12], root: 57, melody: [0, 3, 7, 10, 7, 3, 0, -1, 2, 3, 7, 12, 10, 7, 3, -1], bass: [0, 0, 10, 10, 7, 7, 3, 3], wave: 'triangle' },
  volcano: { bpm: 156, scale: [0, 1, 4, 5, 7, 8, 11], root: 52, melody: [0, 0, 4, 5, 4, 0, 7, 8, 7, 4, 0, 1, 0, -1, 11, 7], bass: [0, 0, 0, 0, 5, 5, 4, 4], wave: 'sawtooth' },
  sky: { bpm: 126, scale: [0, 2, 4, 7, 9, 12, 14], root: 69, melody: [0, 4, 7, 12, 9, 7, 4, 2, 0, 4, 7, 14, 12, 9, 7, -1], bass: [0, 0, 7, 7, 9, 9, 4, 4], wave: 'sine' },
  cave: { bpm: 100, scale: [0, 3, 5, 7, 10, 12], root: 50, melody: [0, -1, 3, 5, -1, 7, 10, -1, 12, 10, 7, -1, 5, 3, -1, 0], bass: [0, 0, 0, 0, 3, 3, 7, 7], wave: 'triangle' },
};

function midiHz(n: number): number {
  return 440 * Math.pow(2, (n - 69) / 12);
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private driftNoise: AudioBufferSourceNode | null = null;
  private driftGain: GainNode | null = null;
  private bgmTheme: Theme | null = null;
  private bgmThemeId: string | null = null;
  private bgmStep = 0;
  private bgmNextTime = 0;
  private bgmTimer: number | null = null;
  enabled = true;
  bgmEnabled = true;

  /** 탭이 숨겨지면 오디오를 멈추고(배터리·소음), 돌아오면 다시 켠다 */
  setSuspended(on: boolean): void {
    if (!this.ctx) return;
    if (on) {
      if (this.ctx.state === 'running') void this.ctx.suspend();
    } else if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /** 첫 사용자 입력 뒤에 호출 */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.5 : 0;
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.9;
      this.sfxGain.connect(this.master);
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmEnabled ? 0.22 : 0;
      this.bgmGain.connect(this.master);
    } catch {
      this.ctx = null;
    }
  }

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05);
  }

  setBgmEnabled(on: boolean): void {
    this.bgmEnabled = on;
    if (this.bgmGain && this.ctx) this.bgmGain.gain.setTargetAtTime(on ? 0.22 : 0, this.ctx.currentTime, 0.1);
  }

  // ---------------------------------------------------------------- 효과음

  private tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.3, slideTo?: number, delay = 0): void {
    if (!this.ctx || !this.sfxGain || !this.enabled) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.sfxGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, vol = 0.2, delay = 0): void {
    if (!this.ctx || !this.sfxGain || !this.enabled) return;
    const t0 = this.ctx.currentTime + delay;
    const buf = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1200;
    src.connect(filter).connect(g).connect(this.sfxGain);
    src.start(t0);
  }

  play(sfx: Sfx): void {
    switch (sfx) {
      case 'ui':
        this.tone(880, 0.07, 'triangle', 0.2, 1320);
        break;
      case 'count':
        this.tone(660, 0.12, 'square', 0.25);
        break;
      case 'go':
        this.tone(880, 0.1, 'square', 0.3);
        this.tone(1320, 0.3, 'square', 0.3, undefined, 0.1);
        break;
      case 'drift1':
        this.tone(520, 0.08, 'triangle', 0.2, 700);
        break;
      case 'drift2':
        this.tone(700, 0.09, 'triangle', 0.22, 940);
        break;
      case 'drift3':
        this.tone(940, 0.12, 'triangle', 0.25, 1400);
        break;
      case 'boost':
        this.tone(220, 0.35, 'sawtooth', 0.25, 880);
        this.noise(0.25, 0.08);
        break;
      case 'instant':
        this.tone(330, 0.3, 'sawtooth', 0.28, 1320);
        this.tone(1320, 0.12, 'square', 0.15, undefined, 0.08);
        break;
      case 'pickup':
        this.tone(784, 0.08, 'square', 0.2);
        this.tone(1046, 0.1, 'square', 0.2, undefined, 0.08);
        break;
      case 'roulette':
        this.tone(1046, 0.08, 'square', 0.22);
        this.tone(1318, 0.08, 'square', 0.22, undefined, 0.08);
        this.tone(1568, 0.16, 'square', 0.24, undefined, 0.16);
        break;
      case 'use':
        this.tone(600, 0.1, 'triangle', 0.22, 300);
        this.noise(0.12, 0.08);
        break;
      case 'hit':
        // 엉엉: 떨리는 하강음
        this.tone(660, 0.18, 'sine', 0.3, 440);
        this.tone(560, 0.18, 'sine', 0.26, 380, 0.16);
        this.tone(480, 0.22, 'sine', 0.22, 300, 0.32);
        break;
      case 'eat':
        // 냠냠: 두 번 쩝
        this.tone(300, 0.06, 'square', 0.25, 200);
        this.tone(300, 0.06, 'square', 0.25, 200, 0.12);
        break;
      case 'shield':
        this.tone(523, 0.15, 'sine', 0.22, 1046);
        break;
      case 'pop':
        this.noise(0.08, 0.3);
        this.tone(900, 0.06, 'sine', 0.2, 300);
        break;
      case 'lap':
        this.tone(784, 0.1, 'square', 0.22);
        this.tone(988, 0.1, 'square', 0.22, undefined, 0.1);
        this.tone(1175, 0.2, 'square', 0.24, undefined, 0.2);
        break;
      case 'finish':
        for (let i = 0; i < 6; i++) this.tone(523 * Math.pow(2, [0, 4, 7, 12, 7, 12][i]! / 12), 0.16, 'square', 0.22, undefined, i * 0.11);
        break;
      case 'bump':
        this.noise(0.1, 0.25);
        this.tone(120, 0.1, 'sine', 0.3, 60);
        break;
      case 'jump':
        this.tone(440, 0.2, 'triangle', 0.22, 880);
        break;
      case 'overtake':
        this.tone(880, 0.08, 'square', 0.2);
        this.tone(1174, 0.14, 'square', 0.22, undefined, 0.08);
        break;
      case 'gauge':
        this.tone(1046, 0.1, 'triangle', 0.22, 1568);
        break;
      default:
        break;
    }
  }

  /** 캐릭터 의성어: 캐릭터마다 다른 음높이로 "뿌릉" */
  voice(pitch: number): void {
    this.tone(220 * pitch, 0.12, 'square', 0.18, 330 * pitch);
    this.tone(330 * pitch, 0.14, 'square', 0.16, 260 * pitch, 0.12);
  }

  // ---------------------------------------------------------------- 엔진·드리프트 지속음

  /** 매 프레임: 속도·드리프트 상태에 맞춰 지속음 갱신 */
  updateEngine(speed: number, drifting: boolean, boosting: boolean, on: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    if (!this.engineOsc) {
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'triangle';
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;
      this.engineOsc.connect(this.engineGain).connect(this.sfxGain);
      this.engineOsc.start();
      // 드리프트 노이즈
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.driftNoise = this.ctx.createBufferSource();
      this.driftNoise.buffer = buf;
      this.driftNoise.loop = true;
      this.driftGain = this.ctx.createGain();
      this.driftGain.gain.value = 0;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2400;
      this.driftNoise.connect(f).connect(this.driftGain).connect(this.sfxGain);
      this.driftNoise.start();
    }
    const t = this.ctx.currentTime;
    const ratio = Math.min(1, Math.abs(speed) / 32);
    const target = on && this.enabled ? 0.04 + ratio * 0.08 + (boosting ? 0.04 : 0) : 0;
    this.engineGain!.gain.setTargetAtTime(target, t, 0.08);
    this.engineOsc.frequency.setTargetAtTime(70 + ratio * 110 + (boosting ? 40 : 0), t, 0.08);
    this.driftGain!.gain.setTargetAtTime(on && drifting && this.enabled ? 0.06 : 0, t, 0.05);
  }

  // ---------------------------------------------------------------- BGM

  playBgm(theme: TrackTheme | 'menu'): void {
    // 같은 곡이 이미 흐르면 처음부터 다시 시작하지 않는다 (메뉴에서 클릭할 때마다 끊기지 않게)
    if (this.bgmThemeId === theme && this.bgmTimer !== null) return;
    this.bgmThemeId = theme;
    this.bgmTheme = THEMES[theme] ?? THEMES.menu;
    this.bgmStep = 0;
    if (!this.ctx) return;
    this.bgmNextTime = this.ctx.currentTime + 0.1;
    if (this.bgmTimer === null) this.bgmTimer = window.setInterval(() => this.scheduleBgm(), 80);
  }

  stopBgm(): void {
    this.bgmTheme = null;
    this.bgmThemeId = null;
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  private scheduleBgm(): void {
    const theme = this.bgmTheme;
    if (!theme || !this.ctx || !this.bgmGain || !this.bgmEnabled || !this.enabled) return;
    const stepSec = 60 / theme.bpm / 2; // 8분음표
    while (this.bgmNextTime < this.ctx.currentTime + 0.25) {
      const t0 = this.bgmNextTime;
      const m = theme.melody[this.bgmStep % theme.melody.length]!;
      if (m >= 0) {
        const note = theme.root + theme.scale[m % theme.scale.length]! + 12 * Math.floor(m / theme.scale.length);
        this.note(midiHz(note), t0, stepSec * 0.9, theme.wave, 0.5);
      }
      if (this.bgmStep % 2 === 0) {
        const b = theme.bass[(this.bgmStep / 2) % theme.bass.length]!;
        this.note(midiHz(theme.root - 24 + b), t0, stepSec * 1.6, 'triangle', 0.6);
      }
      // 가벼운 퍼커션: 매 박 히트
      if (this.bgmStep % 2 === 0) this.tick(t0, this.bgmStep % 4 === 0 ? 0.25 : 0.12);
      this.bgmNextTime += stepSec;
      this.bgmStep += 1;
    }
  }

  private note(freq: number, t0: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.bgmGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private tick(t0: number, vol: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const buf = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * 0.04), this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(g).connect(this.bgmGain);
    src.start(t0);
  }

  dispose(): void {
    this.stopBgm();
    void this.ctx?.close();
    this.ctx = null;
  }
}
