import { ConeGeometry, InstancedMesh, MeshToonMaterial, Object3D } from 'three';
import type { CharacterDef } from '@shared/data/characters';
import { TUTORIAL_RULES, TUTORIAL_STEPS, type TutorialStepDef } from '@shared/data/tutorial';
import { getTrack } from '@shared/track';
import { TutorialPanel } from '../ui/screens/TutorialPanel';
import { Race, type RaceSummaryData } from './Race';
import type { World } from './World';
import type { QualitySettings } from './quality';

export interface TutorialHandlers {
  /** T6 완주 또는 건너뛰기 */
  onComplete: (skipped: boolean) => void;
}

/**
 * 튜토리얼 T1~T6 (기획서 §6.1).
 * T1~T5 는 연습 트랙 자유 주행에서 미션을 순서대로, T6 는 봇 3명과 1랩 미니 레이스.
 */
export class Tutorial {
  race: Race | null = null;
  stepIndex = 0;
  /** 현재 단계 진행 수 */
  done = 0;
  private readonly panel: TutorialPanel;
  private successTimer = 0;
  private finished = false;
  // T1
  private gateDists: number[] = [];
  private readonly gatesPassed = new Set<number>();
  private cones: InstancedMesh | null = null;
  // T2
  private cornerZone = -1;
  private cornerHit = false;
  private readonly cornersDone = new Set<number>();
  // T5
  private targetId = -1;
  private targetDist = 0;
  private bombPending = false;

  constructor(
    private readonly world: World,
    private readonly uiRoot: HTMLElement,
    private readonly quality: QualitySettings,
    private readonly character: CharacterDef,
    private readonly fixedDt: number,
    private readonly autopilot: boolean,
    private readonly handlers: TutorialHandlers,
  ) {
    this.panel = new TutorialPanel(uiRoot, () => this.skip());
  }

  get step(): TutorialStepDef {
    return TUTORIAL_STEPS[this.stepIndex]!;
  }

  async start(): Promise<void> {
    this.race = await Race.create(
      this.world,
      this.uiRoot,
      this.quality,
      {
        track: getTrack('practice'),
        character: this.character,
        laps: 99,
        autopilot: this.autopilot,
        botCount: 0,
        botDifficulty: 1,
        items: true,
        mode: 'free',
        onStep: (race, dt) => this.onStep(race, dt),
      },
      this.fixedDt,
    );
    this.race.setRestartHandler(() => {});
    this.setupStep();
  }

  private setupStep(): void {
    const race = this.race!;
    this.done = 0;
    this.panel.setStep(this.stepIndex, this.step);
    this.panel.setProgress(0, this.step.goal);
    switch (this.step.id) {
      case 'T1': {
        // 출발 직선에 콘 게이트
        const L = race.path.totalLength;
        this.gateDists = [];
        this.gatesPassed.clear();
        const pose = { x: 0, y: 0, z: 0, heading: 0 };
        const geom = new ConeGeometry(0.45, 1.2, 8);
        geom.translate(0, 0.6, 0);
        const cones = new InstancedMesh(geom, new MeshToonMaterial({ color: '#ff8aa6' }), TUTORIAL_RULES.coneGates * 2);
        const d = new Object3D();
        let k = 0;
        for (let g = 0; g < TUTORIAL_RULES.coneGates; g++) {
          const dist = race.path.wrapDist(12 + g * TUTORIAL_RULES.coneGateSpacing);
          this.gateDists.push(dist);
          race.path.poseAt(dist, pose);
          const nx = Math.cos(pose.heading);
          const nz = -Math.sin(pose.heading);
          for (const side of [1, -1]) {
            d.position.set(pose.x + nx * side * TUTORIAL_RULES.coneGateHalfWidth, pose.y, pose.z + nz * side * TUTORIAL_RULES.coneGateHalfWidth);
            d.updateMatrix();
            cones.setMatrixAt(k++, d.matrix);
          }
        }
        cones.instanceMatrix.needsUpdate = true;
        this.cones = cones;
        this.world.scene.add(cones);
        void L;
        break;
      }
      case 'T2':
        this.cornersDone.clear();
        this.cornerZone = -1;
        this.cornerHit = false;
        break;
      case 'T5':
        this.placeTarget();
        break;
      default:
        break;
    }
  }

  private placeTarget(): void {
    const race = this.race!;
    if (!race.items) return;
    if (this.targetId >= 0) race.items.removeTarget(this.targetId);
    const pose = { x: 0, y: 0, z: 0, heading: 0 };
    this.targetDist = race.path.wrapDist(race.player.progress + TUTORIAL_RULES.targetAhead);
    race.path.poseAt(this.targetDist, pose);
    this.targetId = race.items.addTarget(pose.x, pose.y, pose.z);
    race.items.grant(race.player, 'cry-bomb');
    this.bombPending = false;
  }

  private onStep(race: Race, dt: number): void {
    if (this.finished) return;
    if (this.successTimer > 0) {
      this.successTimer -= dt;
      if (this.successTimer <= 0) this.advance();
      return;
    }
    const player = race.player;
    switch (this.step.id) {
      case 'T1': {
        // 게이트를 앞으로 지나면서 중심선 ±폭 안이면 통과
        const L = race.path.totalLength;
        let d = player.progress - player.prevProgress;
        if (d > L / 2) d -= L;
        if (d < -L / 2) d += L;
        if (d > 0 && d < 20) {
          const lateral = race.path.lateralOffset(player.sim.x, player.sim.z, player.pathIndex);
          this.gateDists.forEach((g, i) => {
            if (this.gatesPassed.has(i)) return;
            const ahead = race.path.wrapDist(g - player.prevProgress);
            if (ahead <= d && Math.abs(lateral) < TUTORIAL_RULES.coneGateHalfWidth) this.gatesPassed.add(i);
          });
        }
        this.done = this.gatesPassed.size;
        break;
      }
      case 'T2': {
        const frac = player.progress / race.path.totalLength;
        let zone = -1;
        TUTORIAL_RULES.cornerZones.forEach(([a, b], i) => {
          if (frac >= a && frac < b) zone = i;
        });
        if (zone !== this.cornerZone) {
          // 구간을 벗어났고 벽에 안 닿았으면 성공
          if (this.cornerZone >= 0 && !this.cornerHit && zone === -1) this.cornersDone.add(this.cornerZone);
          this.cornerZone = zone;
          this.cornerHit = false;
        }
        if (zone >= 0 && player.lastImpact > TUTORIAL_RULES.wallHitImpact) this.cornerHit = true;
        this.done = this.cornersDone.size;
        break;
      }
      case 'T3':
        if (player.sim.drifting && player.sim.driftLevel >= 2) this.done = 1;
        break;
      case 'T4':
        if (player.stats.instantBoosts > 0) this.done = 1;
        break;
      case 'T5': {
        if (!race.items) break;
        for (const ev of race.lastItemEvents) {
          if (ev.kart !== player) continue;
          if (ev.type === 'target-hit' && ev.targetId === this.targetId) this.done = 1;
          if (ev.type === 'use' && ev.item === 'cry-bomb') this.bombPending = true;
          if (ev.type === 'projectile-gone' && ev.item === 'cry-bomb' && this.bombPending && this.done === 0) {
            // 빗나감 → 폭탄을 다시 주고 표적을 앞에 다시 놓는다
            this.placeTarget();
          }
        }
        // 폭탄을 잃었으면(상자로 다른 아이템을 먹는 등) 다시 지급
        if (this.done === 0 && !this.bombPending && race.items.heldItem(player) !== 'cry-bomb' && race.items.activeProjectiles === 0) {
          race.items.grant(player, 'cry-bomb');
        }
        // 표적은 앞서 달린다: 던지기 전에 너무 가까워지면 다시 앞으로
        if (this.done === 0 && !this.bombPending && this.targetId >= 0) {
          const ahead = race.path.wrapDist(this.targetDist - player.progress);
          if (ahead < 12 || ahead > race.path.totalLength / 2) this.placeTarget();
        }
        break;
      }
      default:
        break;
    }
    this.panel.setProgress(this.done, this.step.goal);
    if (this.done >= this.step.goal) {
      this.successTimer = 1.4;
      this.panel.flashSuccess();
      race.hud.showCenter('성공!', this.step.title, `tut-${this.step.id}`, 1.4, 'go');
    }
  }

  private cleanupStepObjects(): void {
    if (this.cones) {
      this.world.scene.remove(this.cones);
      this.cones = null;
    }
    if (this.targetId >= 0) {
      this.race?.items?.removeTarget(this.targetId);
      this.targetId = -1;
    }
  }

  private advance(): void {
    this.cleanupStepObjects();
    this.stepIndex += 1;
    if (this.stepIndex >= TUTORIAL_STEPS.length) return;
    if (this.step.id === 'T6') {
      void this.startMiniRace();
      return;
    }
    this.setupStep();
  }

  private async startMiniRace(): Promise<void> {
    const free = this.race;
    this.race = null;
    free?.dispose();
    this.panel.setStep(this.stepIndex, this.step);
    this.panel.setProgress(0, 1);
    this.race = await Race.create(
      this.world,
      this.uiRoot,
      this.quality,
      {
        track: getTrack('practice'),
        character: this.character,
        laps: TUTORIAL_RULES.miniRaceLaps,
        autopilot: this.autopilot,
        botCount: TUTORIAL_RULES.miniRaceBots,
        botDifficulty: 1,
        items: true,
        mode: 'race',
        onFinish: (summary) => this.onMiniRaceFinish(summary),
      },
      this.fixedDt,
    );
    this.race.setRestartHandler(() => {});
  }

  private onMiniRaceFinish(_summary: RaceSummaryData): void {
    if (this.finished) return;
    this.finished = true;
    this.handlers.onComplete(false);
  }

  /** 디버그·스모크: 현재 단계를 강제로 성공 처리 */
  forceStep(): void {
    if (this.finished || this.successTimer > 0) return;
    if (this.step.id === 'T6') {
      this.finished = true;
      this.handlers.onComplete(false);
      return;
    }
    this.done = this.step.goal;
    this.successTimer = 0.3;
    this.panel.flashSuccess();
  }

  skip(): void {
    if (this.finished) return;
    this.finished = true;
    this.handlers.onComplete(true);
  }

  update(dt: number, input: Parameters<Race['update']>[1]): void {
    this.race?.update(dt, input);
  }

  render(alpha: number, frameDt: number): void {
    this.race?.render(alpha, frameDt);
  }

  debugText(): string {
    return `tutorial ${this.step?.id ?? '-'} ${this.done}/${this.step?.goal ?? 0}\n${this.race?.debugText() ?? ''}`;
  }

  dispose(): void {
    this.cleanupStepObjects();
    this.panel.dispose();
    this.race?.dispose();
    this.race = null;
  }
}
