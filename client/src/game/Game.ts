import type { WebGLRenderer } from 'three';
import { getCharacter, type CharacterId } from '@shared/data/characters';
import { getTrack } from '@shared/track';
import { RACE_KART_COUNT, type BotDifficulty } from '@shared/data/bots';
import { GameLoop } from './GameLoop';
import { createRenderer, watchResize } from './Renderer';
import { World } from './World';
import { getQualitySettings } from './quality';
import { Input } from './Input';
import { Race } from './Race';
import { DebugOverlay, isDebugEnabled } from '../ui/DebugOverlay';
import { ControlsHint } from '../ui/ControlsHint';

const FIXED_DT = 1 / 60;

/**
 * 게임 최상위 오케스트레이터: 렌더러·루프·입력을 소유하고 Race 를 만들고 다시 시작한다.
 * 쿼리: ?track=practice&char=kong&laps=3&bots=7&difficulty=1&items=0&seed=1&autopilot&debug&quality=low|mid|high
 */
export class Game {
  readonly quality = getQualitySettings();
  readonly renderer: WebGLRenderer;
  readonly world: World;
  readonly input: Input;
  race: Race | null = null;
  readonly trackId: string;
  readonly characterId: CharacterId;
  readonly laps: number | undefined;
  readonly botCount: number;
  readonly botDifficulty: BotDifficulty;
  readonly itemsEnabled: boolean;
  readonly seed: number | undefined;
  autopilot: boolean;

  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay | null = null;
  private starting = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly uiRoot: HTMLElement,
  ) {
    const params = new URLSearchParams(location.search);
    this.trackId = params.get('track') ?? 'practice';
    this.characterId = (params.get('char') as CharacterId | null) ?? 'kong';
    const laps = Number(params.get('laps'));
    this.laps = Number.isFinite(laps) && laps >= 1 ? Math.floor(laps) : undefined;
    this.autopilot = params.has('autopilot');
    const bots = Number(params.get('bots'));
    this.botCount = Number.isFinite(bots) && params.has('bots') ? Math.max(0, Math.min(RACE_KART_COUNT - 1, Math.floor(bots))) : RACE_KART_COUNT - 1;
    const diff = Number(params.get('difficulty'));
    this.botDifficulty = (Number.isFinite(diff) && diff >= 1 && diff <= 5 ? Math.floor(diff) : 1) as BotDifficulty;
    this.itemsEnabled = params.get('items') !== '0';
    const seed = Number(params.get('seed'));
    this.seed = Number.isFinite(seed) && params.has('seed') ? seed : undefined;

    this.renderer = createRenderer(canvas, this.quality);
    this.world = new World(this.quality);
    this.input = new Input();
    watchResize(this.renderer, (w, h) => this.world.resize(w, h));
    if (isDebugEnabled()) this.debug = new DebugOverlay(uiRoot);
    this.loop = new GameLoop(
      {
        update: (dt) => this.update(dt),
        render: (alpha, frameDt) => this.render(alpha, frameDt),
      },
      FIXED_DT,
    );
  }

  async start(): Promise<void> {
    new ControlsHint(this.uiRoot);
    await this.startRace();
    this.loop.start();
  }

  /** 현재 레이스를 버리고 새로 시작 */
  async startRace(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      this.race?.dispose();
      this.race = null;
      const options = {
        track: getTrack(this.trackId),
        character: getCharacter(this.characterId),
        autopilot: this.autopilot,
        botCount: this.botCount,
        botDifficulty: this.botDifficulty,
        items: this.itemsEnabled,
        ...(this.laps !== undefined ? { laps: this.laps } : {}),
        ...(this.seed !== undefined ? { seed: this.seed } : {}),
      };
      const race = await Race.create(this.world, this.uiRoot, this.quality, options, FIXED_DT);
      race.setRestartHandler(() => void this.startRace());
      this.race = race;
    } finally {
      this.starting = false;
    }
  }

  private update(dt: number): void {
    const inp = this.input.sample();
    const race = this.race;
    if (!race) return;
    race.autopilot = this.autopilot;
    race.update(dt, inp);
  }

  private render(alpha: number, frameDt: number): void {
    const race = this.race;
    if (race) {
      race.render(alpha, frameDt);
      this.debug?.setExtra(`quality ${this.quality.level}\n${race.debugText()}`);
    }
    this.renderer.render(this.world.scene, this.world.camera);
    this.debug?.update(frameDt, this.renderer);
  }

  /** 스모크 테스트용 */
  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  get player() {
    return this.race?.player ?? null;
  }

  get track() {
    return this.race ? { data: this.race.options.track, path: this.race.path } : null;
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.debug?.dispose();
    this.race?.dispose();
    this.renderer.dispose();
  }
}
