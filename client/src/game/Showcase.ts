import { Color, Fog, Vector3 } from 'three';
import { TrackPath, getTrack } from '@shared/track';
import { buildTrack } from '../tracks/TrackBuilder';
import type { Decor } from '../tracks/Decor';
import type { World } from './World';
import type { QualitySettings } from './quality';

/** 타이틀·메뉴 뒤에서 트랙 위를 천천히 도는 카메라 배경 */
export class Showcase {
  private readonly group;
  private readonly decor: Decor;
  private time = 0;
  private readonly path: TrackPath;
  private t = 0;
  private readonly pose = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly target = new Vector3();

  constructor(
    private readonly world: World,
    quality: QualitySettings,
    trackId = 'picnic',
  ) {
    const data = getTrack(trackId);
    this.path = TrackPath.fromData(data, 1);
    const built = buildTrack(data, this.path, { shadows: quality.shadows, propDensity: quality.level === 'low' ? 0.5 : 1 });
    this.group = built.group;
    this.decor = built.decor;
    world.scene.add(this.group);
    const sky = new Color(data.colors.sky);
    world.scene.background = sky;
    world.scene.fog = new Fog(sky, quality.viewDistance * 0.55, quality.viewDistance);
    world.camera.fov = 55;
    world.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    this.t += dt * 6; // 6 m/s 로 트랙을 따라 흐른다
    this.time += dt;
    this.path.poseAt(this.t, this.pose);
    this.decor.update(dt, this.time, this.pose.x, this.pose.y, this.pose.z);
    const cam = this.world.camera;
    const fx = Math.sin(this.pose.heading);
    const fz = Math.cos(this.pose.heading);
    cam.position.set(this.pose.x - fx * 14, this.pose.y + 9, this.pose.z - fz * 14);
    this.target.set(this.pose.x + fx * 20, this.pose.y + 1, this.pose.z + fz * 20);
    cam.lookAt(this.target);
    this.world.sun.position.set(cam.position.x + 40, 70, cam.position.z + 30);
    this.world.sun.target.position.copy(this.target);
  }

  dispose(): void {
    this.world.scene.remove(this.group);
  }
}
