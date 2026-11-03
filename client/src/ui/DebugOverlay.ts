import type { WebGLRenderer } from 'three';

/**
 * `?debug` 쿼리로 켜지는 FPS·드로우콜 오버레이.
 */
export class DebugOverlay {
  private readonly el: HTMLDivElement;
  private frames = 0;
  private accum = 0;
  private fps = 0;
  private extra = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'debug-overlay';
    parent.appendChild(this.el);
  }

  /** 게임 쪽에서 추가 정보를 표시하고 싶을 때 */
  setExtra(text: string): void {
    this.extra = text;
  }

  update(dt: number, renderer: WebGLRenderer): void {
    this.frames += 1;
    this.accum += dt;
    if (this.accum >= 0.5) {
      this.fps = Math.round(this.frames / this.accum);
      this.frames = 0;
      this.accum = 0;
      const info = renderer.info;
      const lines = [
        `FPS ${this.fps}`,
        `draw calls ${info.render.calls}`,
        `triangles ${info.render.triangles}`,
        `geometries ${info.memory.geometries}  textures ${info.memory.textures}`,
      ];
      if (this.extra) lines.push(this.extra);
      this.el.textContent = lines.join('\n');
    }
  }

  dispose(): void {
    this.el.remove();
  }
}

export function isDebugEnabled(search: string = location.search): boolean {
  return new URLSearchParams(search).has('debug');
}
