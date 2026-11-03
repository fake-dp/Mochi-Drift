import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
} from 'three';
import type { QualitySettings } from './quality';

/** 씬·카메라·조명 묶음. 파스텔 + 따뜻한 햇빛 톤 (기획서 §9) */
export class World {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly sun: DirectionalLight;

  constructor(quality: QualitySettings) {
    const sky = new Color('#bfe6fb');
    this.scene.background = sky;
    this.scene.fog = new Fog(sky, quality.viewDistance * 0.55, quality.viewDistance);

    this.camera = new PerspectiveCamera(60, 1, 0.1, quality.viewDistance);
    this.camera.position.set(0, 6, 12);
    this.camera.lookAt(0, 0, 0);

    const hemi = new HemisphereLight('#fff4de', '#9fd39a', 0.9);
    this.scene.add(hemi);
    this.scene.add(new AmbientLight('#ffffff', 0.25));

    this.sun = new DirectionalLight('#fff1d6', 2.2);
    this.sun.position.set(40, 70, 30);
    this.sun.castShadow = quality.shadows;
    this.sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 250;
    const s = 90;
    this.sun.shadow.camera.left = -s;
    this.sun.shadow.camera.right = s;
    this.sun.shadow.camera.top = s;
    this.sun.shadow.camera.bottom = -s;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }
}
