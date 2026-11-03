import { ACESFilmicToneMapping, PCFSoftShadowMap, SRGBColorSpace, WebGLRenderer } from 'three';
import type { QualitySettings } from './quality';

/** 품질 설정을 반영한 WebGLRenderer 생성 + 리사이즈 처리 */
export function createRenderer(canvas: HTMLCanvasElement, quality: QualitySettings): WebGLRenderer {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: quality.antialias,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = PCFSoftShadowMap;
  return renderer;
}

export function watchResize(renderer: WebGLRenderer, onResize: (w: number, h: number) => void): () => void {
  const handler = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    onResize(w, h);
  };
  window.addEventListener('resize', handler);
  window.addEventListener('orientationchange', handler);
  handler();
  return () => {
    window.removeEventListener('resize', handler);
    window.removeEventListener('orientationchange', handler);
  };
}
