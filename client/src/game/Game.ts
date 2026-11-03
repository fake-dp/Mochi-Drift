import type { WebGLRenderer } from 'three';
import { CHARACTERS, getCharacter, type CharacterDef, type CharacterId } from '@shared/data/characters';
import { getTrack } from '@shared/track';
import { RACE_KART_COUNT, type BotDifficulty } from '@shared/data/bots';
import { STAGES, computeStars, getStage, isStageUnlocked, type StageDef } from '@shared/data/stages';
import { TUTORIAL_RULES } from '@shared/data/tutorial';
import { GameLoop } from './GameLoop';
import { createRenderer, watchResize } from './Renderer';
import { World } from './World';
import { getQualitySettings } from './quality';
import { Input } from './Input';
import { Race, type RaceOptions, type RaceSummaryData } from './Race';
import { Showcase } from './Showcase';
import { Tutorial } from './Tutorial';
import { SaveData } from '../save/SaveData';
import { DebugOverlay, isDebugEnabled } from '../ui/DebugOverlay';
import { ControlsHint } from '../ui/ControlsHint';
import { TitleScreen } from '../ui/screens/TitleScreen';
import { MenuScreen } from '../ui/screens/MenuScreen';
import { CharacterSelectScreen } from '../ui/screens/CharacterSelectScreen';
import { StageSelectScreen } from '../ui/screens/StageSelectScreen';
import { StageResultScreen } from '../ui/screens/StageResultScreen';
import { DialogScreen } from '../ui/screens/DialogScreen';
import { SettingsScreen } from '../ui/screens/SettingsScreen';
import type { Screen } from '../ui/screens/Screen';
import { TouchControls, isTouchDevice } from '../ui/TouchControls';
import { QualityController } from './QualityController';

const FIXED_DT = 1 / 60;

export type GameScreen = 'title' | 'menu' | 'characters' | 'stages' | 'race' | 'tutorial' | 'result' | 'settings';

/**
 * 게임 최상위 오케스트레이터: 렌더러·루프·입력·저장을 소유하고 화면 흐름을 관리한다.
 * 타이틀 → (첫 실행: 튜토리얼) → 메뉴 → 캐릭터 선택 → 스테이지 선택 → 레이스 → 결과.
 *
 * 쿼리(디버그): ?race (빠른 레이스 바로), ?stage=N, ?tutorial, &char=kong&laps=3&bots=7&difficulty=1&items=0&seed=1&autopilot&debug&quality=low|mid|high
 */
export class Game {
  readonly renderer: WebGLRenderer;
  readonly qualityCtl: QualityController;
  readonly world: World;
  readonly input: Input;
  readonly save = new SaveData();
  race: Race | null = null;
  tutorial: Tutorial | null = null;
  screen: GameScreen = 'title';
  /** 현재 스테이지 (스테이지 레이스 중일 때) */
  stage: StageDef | null = null;
  characterId: CharacterId;
  autopilot: boolean;
  /** 마지막 결과 (스모크 확인용) */
  lastResult: { summary: RaceSummaryData; stars: number; stageId: number | null } | null = null;

  private readonly params: URLSearchParams;
  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay | null = null;
  private readonly hint: ControlsHint;
  readonly touch: TouchControls | null = null;
  readonly isTouch: boolean;
  private showcase: Showcase | null = null;
  private current: Screen | null = null;
  private busy = false;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly uiRoot: HTMLElement,
  ) {
    this.params = new URLSearchParams(location.search);
    const char = this.params.get('char') as CharacterId | null;
    this.characterId = char && CHARACTERS.some((c) => c.id === char) ? char : this.save.state.lastCharacter;
    this.autopilot = this.params.has('autopilot');
    this.input = new Input();
    this.isTouch = isTouchDevice();
    // 터치 기기 첫 실행: 자동 가속을 기본으로 켠다 (기획서 §4)
    if (this.isTouch && !this.save.state.touchInit) {
      this.save.state.touchInit = true;
      this.save.setSettings({ ...this.save.state.settings, autoAccelerate: true });
    }
    this.input.autoAccelerate = this.save.state.settings.autoAccelerate;

    const initialQuality = getQualitySettings();
    this.renderer = createRenderer(canvas, initialQuality);
    this.world = new World(initialQuality);
    this.qualityCtl = new QualityController(this.renderer, this.world, initialQuality, this.params.has('quality'));
    watchResize(this.renderer, (w, h) => this.world.resize(w, h));
    if (isDebugEnabled()) this.debug = new DebugOverlay(uiRoot);
    this.hint = new ControlsHint(uiRoot);
    this.hint.setVisible(false);
    if (this.isTouch) {
      document.body.classList.add('touch-mode');
      this.touch = new TouchControls(uiRoot, { mirror: this.save.state.settings.mirrorTouch, autoAccelerate: this.save.state.settings.autoAccelerate });
      this.touch.setVisible(false);
      this.input.touch = this.touch;
      const rotate = document.createElement('div');
      rotate.className = 'rotate-hint enabled';
      rotate.innerHTML = '<div><span class="phone"></span>가로로 돌려 주세요</div>';
      uiRoot.appendChild(rotate);
    }
    this.loop = new GameLoop(
      {
        update: (dt) => this.update(dt),
        render: (alpha, frameDt) => this.render(alpha, frameDt),
      },
      FIXED_DT,
    );
  }

  async start(): Promise<void> {
    const p = this.params;
    if (p.has('race')) await this.startQuickRace();
    else if (p.has('stage')) await this.startStage(Number(p.get('stage')));
    else if (p.has('tutorial')) await this.startTutorial();
    else this.showTitle();
    this.loop.start();
  }

  // ---------------------------------------------------------------- 화면 전환

  private clearScreen(): void {
    this.current?.dispose();
    this.current = null;
  }

  private ensureShowcase(): void {
    if (!this.showcase) this.showcase = new Showcase(this.world, this.quality);
  }

  private dropShowcase(): void {
    this.showcase?.dispose();
    this.showcase = null;
  }

  showTitle(): void {
    this.teardownPlay();
    this.ensureShowcase();
    this.clearScreen();
    this.screen = 'title';
    this.current = new TitleScreen(this.uiRoot, () => {
      if (!this.save.state.tutorialDone) this.showTutorialPrompt();
      else this.showMenu();
    });
  }

  private showTutorialPrompt(): void {
    this.clearScreen();
    this.current = new DialogScreen(this.uiRoot, '처음 오셨네요!', '짧은 튜토리얼로 드리프트와 아이템을 배워 볼까요? 끝내면 새 친구 토도가 열려요.', [
      { label: '튜토리얼 시작', primary: true, onClick: () => void this.startTutorial() },
      {
        label: '건너뛰기',
        onClick: () => {
          this.save.setTutorialDone();
          this.showMenu();
        },
      },
    ]);
  }

  showMenu(): void {
    this.teardownPlay();
    this.ensureShowcase();
    this.clearScreen();
    this.screen = 'menu';
    this.current = new MenuScreen(
      this.uiRoot,
      { totalStars: this.save.totalStars(), tutorialDone: this.save.state.tutorialDone, saveUnavailable: this.save.unavailable },
      {
        onTutorial: () => void this.startTutorial(),
        onSolo: () => this.showCharacterSelect(() => this.showStageSelect()),
        onQuickRace: () => this.showCharacterSelect(() => void this.startQuickRace()),
        onSettings: () => this.showSettings(),
        onReset: () => {
          this.save.reset();
          this.showMenu();
        },
      },
    );
  }

  showCharacterSelect(next: () => void): void {
    this.clearScreen();
    this.screen = 'characters';
    this.current = new CharacterSelectScreen(
      this.uiRoot,
      this.save.state.unlockedCharacters,
      this.characterId,
      (id) => {
        this.characterId = id;
        this.save.setLastCharacter(id);
        next();
      },
      () => this.showMenu(),
    );
  }

  showStageSelect(): void {
    this.teardownPlay();
    this.ensureShowcase();
    this.clearScreen();
    this.screen = 'stages';
    this.current = new StageSelectScreen(
      this.uiRoot,
      this.save.state.stages,
      (id) => void this.startStage(id),
      () => this.showMenu(),
    );
  }

  // ---------------------------------------------------------------- 플레이

  private get character(): CharacterDef {
    return getCharacter(this.characterId);
  }

  get quality() {
    return this.qualityCtl.settings;
  }

  private teardownPlay(): void {
    this.tutorial?.dispose();
    this.tutorial = null;
    this.race?.dispose();
    this.race = null;
    this.stage = null;
    this.hint.setVisible(false);
    this.touch?.setVisible(false);
  }

  private showPlayControls(): void {
    this.hint.setVisible(true);
    this.touch?.setVisible(true);
  }

  showSettings(): void {
    this.clearScreen();
    this.screen = 'settings';
    this.current = new SettingsScreen(
      this.uiRoot,
      this.save.state.settings,
      this.isTouch,
      (settings) => {
        this.save.setSettings(settings);
        this.input.autoAccelerate = settings.autoAccelerate;
        this.touch?.setMirror(settings.mirrorTouch);
        this.touch?.setAutoAccelerate(settings.autoAccelerate);
      },
      () => this.showMenu(),
    );
  }

  private raceOptionsFromQuery(base: Partial<RaceOptions>): RaceOptions {
    const p = this.params;
    const num = (k: string): number | undefined => (p.has(k) && Number.isFinite(Number(p.get(k))) ? Number(p.get(k)) : undefined);
    const bots = num('bots');
    const diff = num('difficulty');
    const laps = num('laps');
    const seed = num('seed');
    return {
      track: getTrack('practice'),
      character: this.character,
      autopilot: this.autopilot,
      botCount: bots !== undefined ? Math.max(0, Math.min(RACE_KART_COUNT - 1, Math.floor(bots))) : RACE_KART_COUNT - 1,
      botDifficulty: (diff !== undefined && diff >= 1 && diff <= 5 ? Math.floor(diff) : 1) as BotDifficulty,
      items: p.get('items') !== '0',
      steerAssist: this.save.state.settings.steerAssist,
      screenShake: this.save.state.settings.screenShake,
      ...(laps !== undefined && laps >= 1 ? { laps: Math.floor(laps) } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...base,
    };
  }

  /** 빠른 레이스 (연습 트랙, 쿼리로 조절) */
  async startQuickRace(): Promise<void> {
    await this.launchRace(this.raceOptionsFromQuery({}), null);
  }

  async startStage(stageId: number): Promise<void> {
    const stage = getStage(stageId);
    if (!stage.available) return this.showStageSelect();
    if (!isStageUnlocked(stage.id, this.save.starsByStage()) && !this.params.has('stage')) return this.showStageSelect();
    const base: Partial<RaceOptions> = {
      track: getTrack(stage.trackId),
      laps: stage.laps,
      botDifficulty: stage.botDifficulty,
      botCount: RACE_KART_COUNT - 1,
      items: true,
    };
    // 쿼리로 봇 수·랩을 줄여 테스트할 수 있게 (스테이지 기본값이 우선하되 명시 쿼리는 허용)
    const q = this.raceOptionsFromQuery({});
    if (this.params.has('bots')) base.botCount = q.botCount;
    if (this.params.has('laps') && q.laps !== undefined) base.laps = q.laps;
    if (this.params.has('seed') && q.seed !== undefined) base.seed = q.seed;
    await this.launchRace({ ...q, ...base }, stage);
  }

  private async launchRace(options: RaceOptions, stage: StageDef | null): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.teardownPlay();
      this.dropShowcase();
      this.clearScreen();
      this.screen = 'race';
      this.stage = stage;
      const race = await Race.create(
        this.world,
        this.uiRoot,
        this.quality,
        { ...options, onFinish: (summary) => this.onRaceFinish(summary) },
        FIXED_DT,
      );
      race.setRestartHandler(() => void this.restartRace());
      this.race = race;
      this.showPlayControls();
    } finally {
      this.busy = false;
    }
  }

  private async restartRace(): Promise<void> {
    if (this.stage) await this.startStage(this.stage.id);
    else await this.startQuickRace();
  }

  private onRaceFinish(summary: RaceSummaryData): void {
    const stage = this.stage;
    let stars = 0;
    let record = null;
    let unlocked: CharacterDef | null = null;
    let nextStageId: number | null = null;
    if (stage) {
      stars = computeStars(stage, {
        rank: summary.rank,
        totalTime: summary.totalTime,
        wallHits: summary.stats.wallHits,
        driftBoosts: summary.stats.driftBoosts,
        instantBoosts: summary.stats.instantBoosts,
        hitsTaken: summary.stats.hitsTaken,
        falls: summary.stats.falls,
        ledLastLap: summary.ledLastLap,
      });
      record = this.save.recordStage(stage.id, { stars, rank: summary.rank, time: summary.totalTime, bestLap: summary.bestLap });
      if (stars >= 1 && stage.unlockCharacter && this.save.unlockCharacter(stage.unlockCharacter)) unlocked = getCharacter(stage.unlockCharacter);
      const next = STAGES.find((s) => s.id === stage.id + 1);
      if (next && next.available && isStageUnlocked(next.id, this.save.starsByStage())) nextStageId = next.id;
    }
    this.lastResult = { summary, stars, stageId: stage?.id ?? null };
    this.screen = 'result';
    this.hint.setVisible(false);
    this.touch?.setVisible(false);
    this.clearScreen();
    this.current = new StageResultScreen(
      this.uiRoot,
      { stage, summary, stars, record, unlocked, nextStageId },
      {
        onRetry: () => void this.restartRace(),
        onNext: () => void (nextStageId ? this.startStage(nextStageId) : this.showStageSelect()),
        onExit: () => (stage ? this.showStageSelect() : this.showMenu()),
      },
    );
  }

  async startTutorial(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.teardownPlay();
      this.dropShowcase();
      this.clearScreen();
      this.screen = 'tutorial';
      const tutorial = new Tutorial(this.world, this.uiRoot, this.quality, this.character, FIXED_DT, this.autopilot, {
        onComplete: (skipped) => this.onTutorialComplete(skipped),
      });
      this.tutorial = tutorial;
      await tutorial.start();
      this.showPlayControls();
    } finally {
      this.busy = false;
    }
  }

  private onTutorialComplete(skipped: boolean): void {
    this.save.setTutorialDone();
    let unlockedName: string | null = null;
    if (!skipped && this.save.unlockCharacter(TUTORIAL_RULES.unlockCharacter)) unlockedName = getCharacter(TUTORIAL_RULES.unlockCharacter).name;
    this.tutorial?.dispose();
    this.tutorial = null;
    this.hint.setVisible(false);
    this.touch?.setVisible(false);
    this.clearScreen();
    this.screen = 'result';
    this.current = new DialogScreen(
      this.uiRoot,
      skipped ? '튜토리얼 건너뜀' : '튜토리얼 완료!',
      skipped ? '언제든 메뉴에서 다시 할 수 있어요.' : `${unlockedName ? `새 친구 ${unlockedName}가 열렸어요. ` : ''}이제 1인 모드로 달려 봐요!`,
      [{ label: '메뉴로', primary: true, onClick: () => this.showMenu() }],
    );
  }

  // ---------------------------------------------------------------- 루프

  private update(dt: number): void {
    const inp = this.input.sample();
    if (this.tutorial) {
      this.tutorial.update(dt, inp);
      return;
    }
    const race = this.race;
    if (race) {
      race.autopilot = this.autopilot;
      race.update(dt, inp);
      return;
    }
    if (this.showcase) this.showcase.update(dt);
    // 메뉴·타이틀에서 Enter 로 기본 버튼
    if (inp.confirmPressed && this.screen === 'title') {
      (this.current?.el.querySelector('.title-start') as HTMLButtonElement | null)?.click();
    }
  }

  private render(alpha: number, frameDt: number): void {
    // 레이스 중에만 FPS 를 재서 품질을 조절 (메뉴는 가볍다)
    if (this.race || this.tutorial) this.qualityCtl.update(frameDt);
    const q = `quality ${this.quality.level}${this.qualityCtl.auto ? ' (auto' + (this.qualityCtl.lastFps ? ` ${this.qualityCtl.lastFps.toFixed(0)}fps` : '') + ')' : ''}${this.isTouch ? ' touch' : ''}`;
    if (this.tutorial) {
      this.tutorial.render(alpha, frameDt);
      this.debug?.setExtra(`${q}\n${this.tutorial.debugText()}`);
    } else if (this.race) {
      this.race.render(alpha, frameDt);
      this.debug?.setExtra(`${q}\n${this.race.debugText()}`);
    } else {
      this.debug?.setExtra(`${q}\nscreen ${this.screen}`);
    }
    this.renderer.render(this.world.scene, this.world.camera);
    this.debug?.update(frameDt, this.renderer);
  }

  /** 스모크 테스트용 */
  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  get activeRace(): Race | null {
    return this.tutorial?.race ?? this.race;
  }

  get player() {
    return this.activeRace?.player ?? null;
  }

  get track() {
    const r = this.activeRace;
    return r ? { data: r.options.track, path: r.path } : null;
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.touch?.dispose();
    this.debug?.dispose();
    this.teardownPlay();
    this.dropShowcase();
    this.renderer.dispose();
  }
}
