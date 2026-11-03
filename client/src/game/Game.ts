import { Clock, Mesh, MeshToonMaterial, PlaneGeometry, SphereGeometry } from 'three';
import type { WebGLRenderer } from 'three';
import { GameLoop } from './GameLoop';
import { createRenderer, watchResize } from './Renderer';
import { World } from './World';
import { getQualitySettings } from './quality';
import { DebugOverlay, isDebugEnabled } from '../ui/DebugOverlay';

/**
 * 게임 최상위 오케스트레이터.
 * M0: 빈 3D 씬(바닥 + 찹쌀떡 하나)을 띄우고 루프/리사이즈/디버그 오버레이를 연결한다.
 */
export class Game {
  readonly quality = getQualitySettings();
  readonly renderer: WebGLRenderer;
  readonly world: World;
  private readonly loop: GameLoop;
  private readonly debug: DebugOverlay | null = null;
  private readonly clock = new Clock();
  private mochi: Mesh | null = null;
  private elapsed = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly uiRoot: HTMLElement,
  ) {
    this.renderer = createRenderer(canvas, this.quality);
    this.world = new World(this.quality);
    watchResize(this.renderer, (w, h) => this.world.resize(w, h));
    if (isDebugEnabled()) {
      this.debug = new DebugOverlay(uiRoot);
      this.debug.setExtra(`quality ${this.quality.level}`);
    }
    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      render: (_alpha, frameDt) => this.render(frameDt),
    });
  }

  async start(): Promise<void> {
    this.buildPlaceholderScene();
    this.loop.start();
  }

  private buildPlaceholderScene(): void {
    const ground = new Mesh(new PlaneGeometry(200, 200), new MeshToonMaterial({ color: '#9fd39a' }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.world.scene.add(ground);

    this.mochi = new Mesh(new SphereGeometry(1, 24, 16), new MeshToonMaterial({ color: '#fff7f0' }));
    this.mochi.scale.set(1.2, 0.9, 1.2);
    this.mochi.position.y = 0.9;
    this.mochi.castShadow = true;
    this.world.scene.add(this.mochi);
  }

  private update(dt: number): void {
    this.elapsed += dt;
    if (this.mochi) {
      // 숨쉬는 듯한 말랑 애니메이션
      const s = 1 + Math.sin(this.elapsed * 3) * 0.05;
      this.mochi.scale.set(1.2 * s, 0.9 / s, 1.2 * s);
    }
  }

  private render(frameDt: number): void {
    this.renderer.render(this.world.scene, this.world.camera);
    this.debug?.update(frameDt, this.renderer);
  }

  /** 스모크 테스트용: 마지막 프레임의 드로우콜 수 */
  get drawCalls(): number {
    return this.renderer.info.render.calls;
  }

  dispose(): void {
    this.loop.stop();
    this.clock.stop();
    this.debug?.dispose();
    this.renderer.dispose();
  }
}
