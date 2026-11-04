import type { WebGLRenderer } from 'three';
import { CHARACTERS, getCharacter, type CharacterDef, type CharacterId } from '@shared/data/characters';
import { getTrack } from '@shared/track';
import { RACE_KART_COUNT, type BotDifficulty } from '@shared/data/bots';
import { STAGES, computeStars, getStage, isStageUnlocked, type StageDef } from '@shared/data/stages';
import { KART_SKINS, getSkin, isSkinUnlocked, type KartSkin } from '@shared/data/skins';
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
import { audio } from '../audio';
import type { NetClient } from '../net/NetClient';
import { loadRapier } from './Physics';
import { LoadingOverlay } from '../ui/LoadingOverlay';
import { OnlineRace } from './OnlineRace';
import { MultiplayerScreen } from '../ui/screens/MultiplayerScreen';
import { LobbyScreen } from '../ui/screens/LobbyScreen';
import { OnlineResultScreen, type OnlineStanding } from '../ui/screens/OnlineResultScreen';

const FIXED_DT = 1 / 60;

export type GameScreen = 'title' | 'menu' | 'characters' | 'stages' | 'race' | 'tutorial' | 'result' | 'settings' | 'multiplayer' | 'lobby' | 'online';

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
  online: OnlineRace | null = null;
  net: NetClient | null = null;
  /** 멀티 닉네임 (저장) */
  nickname: string;
  private lobby: LobbyScreen | null = null;
  private lastStandings: OnlineStanding[] | null = null;
  private netUnsub: Array<() => void> = [];
  screen: GameScreen = 'title';
  /** 현재 스테이지 (스테이지 레이스 중일 때) */
  stage: StageDef | null = null;
  characterId: CharacterId;
  autopilot: boolean;
  /** 마지막 결과 (스모크 확인용) */
  lastResult: { summary: RaceSummaryData; stars: number; stageId: number | null; timeAttack?: { newRecord: boolean; bestTime: number } } | null = null;

  private readonly params: URLSearchParams;
  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay | null = null;
  private readonly hint: ControlsHint;
  readonly touch: TouchControls | null = null;
  readonly isTouch: boolean;
  private readonly loading: LoadingOverlay;
  /** 디버그·스모크용 오디오 엔진 접근 */
  readonly audio = audio;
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
    this.nickname = this.params.get('name') ?? this.save.state.nickname ?? '';
    this.input = new Input();
    this.isTouch = isTouchDevice();
    this.loading = new LoadingOverlay(uiRoot);
    // 오디오는 첫 입력 뒤에만 켤 수 있다
    audio.enabled = this.save.state.settings.sound;
    audio.bgmEnabled = this.save.state.settings.music;
    const unlock = (): void => {
      audio.unlock();
      if (this.screen === 'title' || this.screen === 'menu' || this.screen === 'characters' || this.screen === 'stages' || this.screen === 'settings' || this.screen === 'multiplayer' || this.screen === 'lobby') audio.playBgm('menu');
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    // 탭을 벗어나면 1인 레이스는 일시정지, 소리는 멈춤 (멀티는 서버 시간이 흐르므로 소리만)
    document.addEventListener('visibilitychange', () => {
      const hidden = document.hidden;
      audio.setSuspended(hidden);
      if (hidden && this.race && !this.race.paused && this.race.phase !== 'finished') this.race.togglePause();
    });
    uiRoot.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) audio.play('ui');
    });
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
    if (p.has('multi')) await this.showMultiplayer();
    else if (p.has('race')) await this.startQuickRace();
    else if (p.has('stage')) await this.startStage(Number(p.get('stage')), p.has('timeattack'));
    else if (p.has('tutorial')) await this.startTutorial();
    else this.showTitle();
    // 메뉴가 뜬 뒤 한가할 때 Rapier(.wasm)를 미리 받아 두면 첫 레이스가 바로 시작된다
    if (!this.race && !this.tutorial && !this.online) {
      const prefetch = (): void => void loadRapier().catch(() => undefined);
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(prefetch, { timeout: 4000 });
      else window.setTimeout(prefetch, 1500);
    }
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
    if (audio.ready) audio.playBgm('menu');
    this.clearScreen();
    this.screen = 'menu';
    this.current = new MenuScreen(
      this.uiRoot,
      { totalStars: this.save.totalStars(), tutorialDone: this.save.state.tutorialDone, saveUnavailable: this.save.unavailable },
      {
        onTutorial: () => void this.startTutorial(),
        onSolo: () => this.showCharacterSelect(() => this.showStageSelect()),
        onQuickRace: () => this.showCharacterSelect(() => void this.startQuickRace()),
        onMultiplayer: () => this.showCharacterSelect(() => void this.showMultiplayer()),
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
    const stars = this.save.totalStars();
    const special = Boolean(this.save.state.specialSkin);
    this.current = new CharacterSelectScreen(
      this.uiRoot,
      this.save.state.unlockedCharacters,
      this.characterId,
      {
        skins: KART_SKINS.map((sk) => ({ skin: sk, unlocked: isSkinUnlocked(sk, stars, special) })),
        selected: this.currentSkin().id,
      },
      (id, skinId) => {
        this.characterId = id;
        this.save.setLastCharacter(id);
        this.save.state.selectedSkin = skinId;
        this.save.save();
        if (this.net) this.net.skinId = skinId;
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
      {
        timeAttack: this.save.state.timeAttack ?? {},
        onTimeAttack: (id) => void this.startStage(id, true),
      },
    );
  }

  // ---------------------------------------------------------------- 플레이

  private get character(): CharacterDef {
    return getCharacter(this.characterId);
  }

  /** 선택한 스킨 (해금되지 않았으면 기본) */
  currentSkin(): KartSkin {
    // `?skin=` 쿼리는 디버그용 (해금 무시)
    const q = this.params.get('skin');
    if (q) return getSkin(q);
    const skin = getSkin(this.save.state.selectedSkin);
    return isSkinUnlocked(skin, this.save.totalStars(), Boolean(this.save.state.specialSkin)) ? skin : getSkin('classic');
  }

  get quality() {
    return this.qualityCtl.settings;
  }

  private teardownPlay(): void {
    this.tutorial?.dispose();
    this.tutorial = null;
    this.race?.dispose();
    this.race = null;
    this.online?.dispose();
    this.online = null;
    this.stage = null;
    this.hint.setVisible(false);
    this.touch?.setVisible(false);
  }

  // ---------------------------------------------------------------- 멀티플레이

  async showMultiplayer(): Promise<void> {
    this.teardownPlay();
    this.ensureShowcase();
    this.clearScreen();
    this.screen = 'multiplayer';
    let net = this.net;
    if (!net) {
      // Colyseus SDK(gzip 53 kB)는 멀티에 들어올 때만 받는다
      this.loading.show('멀티플레이 준비 중');
      try {
        const { NetClient } = await import('../net/NetClient');
        net = new NetClient();
      } finally {
        this.loading.hide();
      }
      if (this.screen !== 'multiplayer') return;
      this.net = net;
    }
    net.skinId = this.currentSkin().id;
    const screen = new MultiplayerScreen(this.uiRoot, this.nickname, net.url, {
      onCreate: (name) => void this.connect(screen, name, () => net.createRoom(name, this.characterId).then(() => undefined)),
      onJoin: (name, code) => void this.connect(screen, name, () => net.joinByCode(code, name, this.characterId)),
      onQuick: (name) => void this.connect(screen, name, () => net.quickMatch(name, this.characterId)),
      onBack: () => this.showMenu(),
    });
    this.current = screen;
  }

  private async connect(screen: MultiplayerScreen, name: string, action: () => Promise<void>): Promise<void> {
    if (!this.net) return;
    this.nickname = name;
    this.save.state.nickname = name;
    this.save.save();
    screen.setBusy(true);
    screen.setStatus('서버에 연결하는 중…');
    try {
      await action();
      await this.net.waitForState();
      this.subscribeNet();
      this.showLobby();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      screen.setBusy(false);
      screen.setStatus(/no rooms|not found|4212|locked|full/i.test(msg) ? '그 코드의 방을 찾지 못했어요' : `연결 실패: ${msg}`, true);
    }
  }

  private subscribeNet(): void {
    const net = this.net;
    if (!net) return;
    for (const u of this.netUnsub) u();
    this.netUnsub = [
      net.onLeave(() => {
        // 서버가 끊었거나 방이 사라짐
        if (this.screen === 'lobby' || this.screen === 'online' || this.screen === 'result') {
          this.teardownPlay();
          this.showMultiplayer();
          (this.current as MultiplayerScreen | null)?.setStatus('연결이 끊겼어요', true);
        }
      }),
    ];
  }

  showLobby(): void {
    const net = this.net;
    if (!net?.state) return void this.showMultiplayer();
    this.teardownPlay();
    this.ensureShowcase();
    this.clearScreen();
    this.screen = 'lobby';
    this.lobby = new LobbyScreen(this.uiRoot, {
      onReady: (ready) => net.send('ready', { ready }),
      onConfig: (cfg) => net.send('config', cfg),
      onFillBots: () => net.send('fillBots', {}),
      onClearBots: () => net.send('clearBots', {}),
      onStart: () => net.send('start', {}),
      onLeave: () => void this.leaveOnline(),
    });
    this.current = this.lobby;
    this.renderLobby();
  }

  private renderLobby(): void {
    const net = this.net;
    const st = net?.state;
    if (!net || !st || !this.lobby) return;
    const players = net.players();
    this.lobby.render({
      code: st.code,
      myId: net.sessionId,
      hostId: st.hostId,
      trackId: st.trackId,
      rules: st.rules,
      laps: st.laps,
      players,
      ...(this.lastStandings ? { lastStandings: this.lastStandings.map((s) => ({ name: s.name, rank: s.rank, time: s.time, isMe: s.isMe })) } : {}),
    });
  }

  async leaveOnline(): Promise<void> {
    await this.net?.leave();
    this.lastStandings = null;
    this.showMultiplayer();
  }

  private async startOnlineRace(): Promise<void> {
    const net = this.net;
    if (!net?.state || this.busy) return;
    this.busy = true;
    try {
      this.teardownPlay();
      this.dropShowcase();
      this.clearScreen();
      this.lobby = null;
      this.screen = 'online';
      this.lastStandings = null;
      const me = net.me();
      const character = getCharacter(me?.characterId ?? this.characterId);
      this.loading.show('트랙 준비 중');
      const online = await OnlineRace.create(this.world, this.uiRoot, this.quality, net, {
        character,
        autopilot: this.autopilot,
        steerAssist: this.save.state.settings.steerAssist,
        screenShake: this.save.state.settings.screenShake,
          playerSkin: this.currentSkin(),
        onRaceEnd: (standings) => this.onOnlineRaceEnd(standings),
      });
      this.online = online;
      audio.playBgm(online.track.theme);
      this.showPlayControls();
    } finally {
      this.busy = false;
    }
  }

  private onOnlineRaceEnd(standings: Array<{ id: string; rank: number; time: number | null }>): void {
    const net = this.net;
    if (!net) return;
    const rows: OnlineStanding[] = standings.map((s) => {
      const p = net.state?.players.get(s.id);
      return { id: s.id, name: p?.name ?? s.id, rank: s.rank, time: s.time, isMe: s.id === net.sessionId, isBot: p?.isBot ?? false };
    });
    this.lastStandings = rows;
    this.screen = 'result';
    this.hint.setVisible(false);
    this.touch?.setVisible(false);
    this.clearScreen();
    this.current = new OnlineResultScreen(this.uiRoot, rows, net.isHost, {
      onNext: () => net.send('next', {}),
      onLeave: () => void this.leaveOnline(),
    });
  }

  /** 매 스텝: 서버 phase 에 따라 로비 ↔ 레이스 전환 */
  private pollNet(): void {
    const st = this.net?.state;
    if (!st) return;
    if (this.screen === 'lobby') {
      this.renderLobby();
      if (st.phase === 'countdown' || st.phase === 'racing') void this.startOnlineRace();
    } else if (this.screen === 'result' && this.online && st.phase === 'lobby') {
      this.showLobby();
    } else if (this.screen === 'online' && st.phase === 'lobby') {
      // 레이스 중 방장이 떠나 방이 로비로 돌아간 경우
      this.showLobby();
    }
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
        audio.setEnabled(settings.sound);
        audio.setBgmEnabled(settings.music);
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
      playerSkin: this.currentSkin(),
      ...(laps !== undefined && laps >= 1 ? { laps: Math.floor(laps) } : {}),
      ...(seed !== undefined ? { seed } : {}),
      ...base,
    };
  }

  /** 빠른 레이스 (연습 트랙, 쿼리로 조절) */
  async startQuickRace(): Promise<void> {
    await this.launchRace(this.raceOptionsFromQuery({}), null);
  }

  /** 타임어택 모드로 들어간 스테이지 (결과 처리용) */
  private timeAttackMode = false;

  async startStage(stageId: number, timeAttack = false): Promise<void> {
    const stage = getStage(stageId);
    if (!stage.available) return this.showStageSelect();
    if (!isStageUnlocked(stage.id, this.save.starsByStage()) && !this.params.has('stage')) return this.showStageSelect();
    this.timeAttackMode = timeAttack;
    const base: Partial<RaceOptions> = {
      track: getTrack(stage.trackId),
      laps: stage.laps,
      botDifficulty: stage.botDifficulty,
      botCount: this.timeAttackMode ? 0 : RACE_KART_COUNT - 1,
      items: !this.timeAttackMode && stage.rules !== 'speed',
      gauge: !this.timeAttackMode && stage.rules === 'speed',
      ...(this.timeAttackMode ? { timeAttack: { ghost: this.save.state.timeAttack?.[stage.id]?.ghost ?? null } } : {}),
    };
    // 쿼리로 봇 수·랩을 줄여 테스트할 수 있게 (스테이지 기본값이 우선하되 명시 쿼리는 허용)
    const q = this.raceOptionsFromQuery({});
    if (this.params.has('bots') && !this.timeAttackMode) base.botCount = q.botCount;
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
      this.loading.show('트랙 준비 중');
      const race = await Race.create(
        this.world,
        this.uiRoot,
        this.quality,
        { ...options, onFinish: (summary) => this.onRaceFinish(summary) },
        FIXED_DT,
      );
      race.setRestartHandler(() => void this.restartRace());
      this.race = race;
      audio.playBgm(options.track.theme);
      this.showPlayControls();
    } finally {
      this.loading.hide();
      this.busy = false;
    }
  }

  private async restartRace(): Promise<void> {
    if (this.stage) await this.startStage(this.stage.id, this.timeAttackMode);
    else await this.startQuickRace();
  }

  private onRaceFinish(summary: RaceSummaryData): void {
    const stage = this.stage;
    let stars = 0;
    let record = null;
    let unlocked: CharacterDef | null = null;
    let nextStageId: number | null = null;
    let timeAttack: { newRecord: boolean; bestTime: number } | null = null;
    if (stage && this.timeAttackMode) {
      // 타임어택: 별·해금 없이 기록만
      const prevBest = this.save.state.timeAttack?.[stage.id]?.bestTime ?? Infinity;
      const newRecord = summary.ghost ? this.save.recordTimeAttack(stage.id, summary.totalTime, summary.ghost) : false;
      timeAttack = { newRecord, bestTime: Math.min(prevBest, summary.totalTime) };
    } else if (stage) {
      stars = computeStars(stage, {
        rank: summary.rank,
        totalTime: summary.totalTime,
        wallHits: summary.stats.wallHits,
        driftBoosts: summary.stats.driftBoosts,
        instantBoosts: summary.stats.instantBoosts,
        hitsTaken: summary.stats.hitsTaken,
        falls: summary.stats.falls,
        ledLastLap: summary.ledLastLap,
        pressHits: summary.pressHits,
        shortcutTaken: summary.shortcutTaken,
        gaugeBoosts: summary.gaugeBoosts,
        boostPads: summary.boostPads,
        bumperHits: summary.bumperHits,
        jumps: summary.jumps,
        cannons: summary.cannons,
      });
      if (stars >= 1 && stage.id === 10 && !this.save.state.specialSkin) {
        this.save.state.specialSkin = true;
        this.save.save();
      }
      record = this.save.recordStage(stage.id, { stars, rank: summary.rank, time: summary.totalTime, bestLap: summary.bestLap });
      if (stars >= 1 && stage.unlockCharacter && this.save.unlockCharacter(stage.unlockCharacter)) unlocked = getCharacter(stage.unlockCharacter);
      const next = STAGES.find((s) => s.id === stage.id + 1);
      if (next && next.available && isStageUnlocked(next.id, this.save.starsByStage())) nextStageId = next.id;
    }
    this.lastResult = { summary, stars, stageId: stage?.id ?? null, ...(timeAttack ? { timeAttack } : {}) };
    this.screen = 'result';
    this.hint.setVisible(false);
    this.touch?.setVisible(false);
    this.clearScreen();
    this.current = new StageResultScreen(
      this.uiRoot,
      { stage, summary, stars, record, unlocked, nextStageId, timeAttack },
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
      this.loading.show('연습장 준비 중');
      try {
        await tutorial.start();
      } finally {
        this.loading.hide();
      }
      audio.playBgm('field');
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
    if (this.net) this.pollNet();
    if (this.tutorial) {
      this.tutorial.update(dt, inp);
      return;
    }
    if (this.online) {
      this.online.autopilot = this.autopilot;
      this.online.update(dt, inp);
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
    if (this.race || this.tutorial || this.online) this.qualityCtl.update(frameDt);
    const q = `quality ${this.quality.level}${this.qualityCtl.auto ? ' (auto' + (this.qualityCtl.lastFps ? ` ${this.qualityCtl.lastFps.toFixed(0)}fps` : '') + ')' : ''}${this.isTouch ? ' touch' : ''}`;
    if (this.tutorial) {
      this.tutorial.render(alpha, frameDt);
      this.debug?.setExtra(`${q}\n${this.tutorial.debugText()}`);
    } else if (this.race) {
      this.race.render(alpha, frameDt);
      this.debug?.setExtra(`${q}\n${this.race.debugText()}`);
    } else if (this.online) {
      this.online.render(alpha, frameDt);
      this.debug?.setExtra(`${q}\n${this.online.debugText()}`);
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
    return this.online?.player ?? this.activeRace?.player ?? null;
  }

  get track() {
    if (this.online) return { data: this.online.track, path: this.online.path };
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
