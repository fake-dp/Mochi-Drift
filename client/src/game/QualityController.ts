import type { WebGLRenderer } from 'three';
import { Fog, type Color } from 'three';
import { getQualitySettings, type QualityLevel, type QualitySettings } from './quality';
import type { World } from './World';

const LEVELS: QualityLevel[] = ['low', 'mid', 'high'];

export const QUALITY_AUTO = {
  /** 측정 창 (초) */
  windowSec: 3,
  /** 이 FPS 아래로 떨어지면 한 단계 내린다 */
  downBelowFps: 27,
  /** 이 FPS 위로 이 시간(초) 동안 유지되면 한 단계 올린다 (최대 자동 감지 단계까지) */
  upAboveFps: 56,
  upHoldSec: 12,
  /** 바꾼 뒤 재측정까지 쉬는 시간 */
  cooldownSec: 4,
} as const;

/**
 * 실행 중 FPS 를 재서 품질 단계를 자동으로 올리고 내린다 (기획서 §10.4).
 * 적용 항목: 픽셀 비율, 그림자, 그림자 맵 크기, 시야 거리(안개·카메라 far). 파티클 상한은 다음 레이스부터.
 */
export class QualityController {
  settings: QualitySettings;
  /** 자동 조절 켜기 (?quality= 로 강제하면 꺼진다) */
  auto: boolean;
  private readonly maxLevelIndex: number;
  private frames = 0;
  private accum = 0;
  private goodTime = 0;
  private cooldown = 2;
  /** 마지막 측정 FPS */
  lastFps = 0;
  changes = 0;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly world: World,
    initial: QualitySettings,
    forced: boolean,
  ) {
    this.settings = initial;
    this.auto = !forced;
    this.maxLevelIndex = LEVELS.indexOf(initial.level);
  }

  get level(): QualityLevel {
    return this.settings.level;
  }

  /** 렌더 프레임마다 호출 */
  update(frameDt: number): void {
    if (!this.auto) return;
    this.frames += 1;
    this.accum += frameDt;
    if (this.cooldown > 0) {
      this.cooldown -= frameDt;
      if (this.cooldown <= 0) {
        this.frames = 0;
        this.accum = 0;
      }
      return;
    }
    if (this.accum < QUALITY_AUTO.windowSec) return;
    const fps = this.frames / this.accum;
    this.lastFps = fps;
    this.frames = 0;
    this.accum = 0;
    const idx = LEVELS.indexOf(this.settings.level);
    if (fps < QUALITY_AUTO.downBelowFps && idx > 0) {
      this.apply(LEVELS[idx - 1]!);
      this.goodTime = 0;
    } else if (fps > QUALITY_AUTO.upAboveFps && idx < this.maxLevelIndex) {
      this.goodTime += QUALITY_AUTO.windowSec;
      if (this.goodTime >= QUALITY_AUTO.upHoldSec) {
        this.apply(LEVELS[idx + 1]!);
        this.goodTime = 0;
      }
    } else {
      this.goodTime = 0;
    }
  }

  /** 단계 적용 (수동 호출도 가능) */
  apply(level: QualityLevel): void {
    if (level === this.settings.level) return;
    this.settings = getQualitySettings(level);
    const q = this.settings;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.maxPixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = q.shadows;
    this.world.sun.castShadow = q.shadows;
    this.world.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    this.world.sun.shadow.map?.dispose();
    this.world.sun.shadow.map = null;
    this.world.camera.far = q.viewDistance;
    this.world.camera.updateProjectionMatrix();
    const bg = this.world.scene.background as Color | null;
    if (bg && 'isColor' in bg) this.world.scene.fog = new Fog(bg, q.viewDistance * 0.55, q.viewDistance);
    // 그림자 켜고 끌 때 머티리얼 재컴파일
    this.world.scene.traverse((obj) => {
      const mesh = obj as { material?: { needsUpdate?: boolean } | Array<{ needsUpdate?: boolean }> };
      if (!mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) m.needsUpdate = true;
    });
    this.cooldown = QUALITY_AUTO.cooldownSec;
    this.changes += 1;
  }
}
