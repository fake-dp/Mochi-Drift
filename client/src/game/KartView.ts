import type {
  BufferGeometry} from 'three';
import {
  BoxGeometry,
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshToonMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CharacterDef, CharacterId } from '@shared/data/characters';
import type { KartSim } from '@shared/sim/KartSim';
import { getSkin, type KartSkin } from '@shared/data/skins';
import { ITEM_RULES } from '@shared/data/items';

/**
 * 코드 생성 카트 + 캐릭터 모델 (떡 모양 카트 위의 동글한 친구).
 * 기획서 §3: 2~2.5등신, 큰 눈 + 볼터치, 툰 셰이딩.
 * 드로우콜: 차체(병합) 1 + 캐릭터(병합) 1 + 바퀴(Instanced) 1 + 불꽃(부스트 중) 1 + 보호막(켜질 때) 1
 */

// 공유 지오메트리·머티리얼 (카트 8대가 같이 쓴다)
let sharedWheelGeom: CylinderGeometry | null = null;
let sharedWheelMat: MeshToonMaterial | null = null;
let sharedFlameGeom: BufferGeometry | null = null;
let sharedFlameMat: MeshToonMaterial | null = null;
let sharedShieldGeom: SphereGeometry | null = null;
let sharedShieldMat: MeshToonMaterial | null = null;
let sharedBodyMat: MeshToonMaterial | null = null;
const bodyGeomCache = new Map<string, BufferGeometry>();
const mochiGeomCache = new Map<string, BufferGeometry>();

function colored(geom: BufferGeometry, color: Color): BufferGeometry {
  const n = geom.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  geom.setAttribute('color', new BufferAttribute(arr, 3));
  return geom;
}

function bodyGeometry(kartColor: Color, accent: Color, stripe: boolean): BufferGeometry {
  const key = `${kartColor.getHexString()}-${accent.getHexString()}-${stripe ? 1 : 0}`;
  const cached = bodyGeomCache.get(key);
  if (cached) return cached;
  const chassis = new BoxGeometry(1.5, 0.45, 2.1);
  chassis.translate(0, 0.45, 0);
  const bumper = new SphereGeometry(0.55, 12, 8);
  bumper.scale(1.4, 0.6, 0.8);
  bumper.translate(0, 0.42, 1.0);
  const seat = new BoxGeometry(1.1, 0.35, 0.9);
  seat.translate(0, 0.75, -0.35);
  const parts = [colored(chassis, kartColor), colored(bumper, kartColor), colored(seat, accent)];
  if (stripe) {
    // 차체 가운데 세로 줄무늬 + 뒤 스포일러 띠
    const band = new BoxGeometry(0.42, 0.47, 2.12);
    band.translate(0, 0.45, 0);
    parts.push(colored(band, accent));
    const tail = new BoxGeometry(1.5, 0.12, 0.3);
    tail.translate(0, 0.72, -1.0);
    parts.push(colored(tail, accent));
  }
  const merged = mergeGeometries(parts, false);
  bodyGeomCache.set(key, merged);
  return merged;
}

/** 캐릭터별 외형 (기획서 §3 모티브): 눈 위치와 모티브 파츠. 전부 정점 색으로 한 지오메트리에 병합한다 */
interface Look {
  /** 몸통 비율 */
  body: [number, number, number];
  eyeX: number;
  eyeY: number;
  eyeZ: number;
  eyeR: number;
  /** 입 Y (기본 -0.12) */
  mouthY: number;
  parts: (c: Color) => BufferGeometry[];
}

const INK = new Color('#2d2330');
const PINK = new Color('#ff9fb6');
const WHITE = new Color('#fffdf7');

function sphere(r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, seg = 10): SphereGeometry {
  const g = new SphereGeometry(r, seg, Math.max(6, seg - 2));
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

function cone(r: number, h: number, x: number, y: number, z: number, rx = 0, rz = 0): ConeGeometry {
  const g = new ConeGeometry(r, h, 8);
  g.rotateX(rx);
  g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): BoxGeometry {
  const g = new BoxGeometry(w, h, d);
  g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

const DEFAULT_LOOK: Omit<Look, 'parts'> = { body: [1.05, 0.95, 1], eyeX: 0.22, eyeY: 0.12, eyeZ: 0.55, eyeR: 0.09, mouthY: -0.12 };

const LOOKS: Record<CharacterId, Look> = {
  // 콩이: 찹쌀떡 — 조금 납작하고 머리에 벚꽃 한 송이, 떡가루 점
  kong: {
    ...DEFAULT_LOOK,
    body: [1.1, 0.9, 1.05],
    parts: () => {
      const petals: BufferGeometry[] = [];
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        petals.push(colored(sphere(0.09, 0.3 + Math.cos(a) * 0.12, 0.62, -0.05 + Math.sin(a) * 0.12, 1, 0.5, 1, 8), PINK));
      }
      petals.push(colored(sphere(0.05, 0.3, 0.66, -0.05, 1, 1, 1, 8), new Color('#ffd166')));
      return petals;
    },
  },
  // 보리: 햄스터 — 둥근 귀, 볼주머니, 작은 꼬리
  bori: {
    ...DEFAULT_LOOK,
    body: [1.12, 0.92, 1],
    parts: (c) => [
      colored(sphere(0.2, -0.42, 0.5, -0.05), c),
      colored(sphere(0.2, 0.42, 0.5, -0.05), c),
      colored(sphere(0.11, -0.42, 0.5, 0.03, 1, 1, 0.5, 8), PINK),
      colored(sphere(0.11, 0.42, 0.5, 0.03, 1, 1, 0.5, 8), PINK),
      colored(sphere(0.24, -0.5, -0.14, 0.32, 1, 0.85, 0.8), c.clone().lerp(WHITE, 0.35)),
      colored(sphere(0.24, 0.5, -0.14, 0.32, 1, 0.85, 0.8), c.clone().lerp(WHITE, 0.35)),
      colored(sphere(0.1, 0, -0.3, -0.62, 1, 1, 1, 8), c),
    ],
  },
  // 몽실: 구름 양 — 머리 위·뒤를 둘러싼 뭉게 털, 작은 귀
  mongsil: {
    ...DEFAULT_LOOK,
    eyeZ: 0.56,
    parts: (c) => {
      const wool = c.clone().lerp(WHITE, 0.5);
      const out: BufferGeometry[] = [];
      const spots: Array<[number, number, number, number]> = [
        [0, 0.6, -0.1, 0.3],
        [-0.3, 0.52, -0.2, 0.26],
        [0.3, 0.52, -0.2, 0.26],
        [-0.5, 0.3, -0.3, 0.24],
        [0.5, 0.3, -0.3, 0.24],
        [-0.15, 0.62, 0.22, 0.22],
        [0.15, 0.62, 0.22, 0.22],
        [0, 0.35, -0.55, 0.3],
        [-0.42, 0.05, -0.5, 0.24],
        [0.42, 0.05, -0.5, 0.24],
      ];
      for (const [x, y, z, r] of spots) out.push(colored(sphere(r, x, y, z), wool));
      out.push(colored(sphere(0.1, -0.55, 0.2, 0.1, 1.4, 0.7, 0.6, 8), c.clone().lerp(INK, 0.35)));
      out.push(colored(sphere(0.1, 0.55, 0.2, 0.1, 1.4, 0.7, 0.6, 8), c.clone().lerp(INK, 0.35)));
      return out;
    },
  },
  // 토도: 도토리 다람쥐 — 도토리 모자, 뾰족 귀, 큰 꼬리
  todo: {
    ...DEFAULT_LOOK,
    parts: (c) => {
      const brown = new Color('#7a4e2d');
      const cap = new CylinderGeometry(0.5, 0.56, 0.22, 12);
      cap.translate(0, 0.56, -0.05);
      const stem = new CylinderGeometry(0.05, 0.07, 0.22, 6);
      stem.translate(0.1, 0.76, -0.05);
      const tail = sphere(0.36, 0, -0.05, -0.8, 0.75, 1.1, 1);
      return [
        colored(cap, brown),
        colored(stem, brown),
        colored(cone(0.12, 0.28, -0.36, 0.6, 0.05, 0, 0.3), c),
        colored(cone(0.12, 0.28, 0.36, 0.6, 0.05, 0, -0.3), c),
        colored(tail, c.clone().lerp(WHITE, 0.15)),
        colored(sphere(0.2, 0, 0.32, -0.75, 0.6, 1, 0.8), c.clone().lerp(WHITE, 0.4)),
      ];
    },
  },
  // 뽀짝: 아기 펭귄 — 하얀 배, 주황 부리, 날개
  bbojjak: {
    ...DEFAULT_LOOK,
    body: [1.0, 1.05, 1],
    eyeX: 0.2,
    eyeY: 0.18,
    eyeZ: 0.56,
    mouthY: -0.3,
    parts: (c) => {
      const orange = new Color('#ffa94d');
      return [
        colored(sphere(0.42, 0, -0.12, 0.3, 1, 1, 0.65), WHITE),
        colored(cone(0.11, 0.3, 0, 0.0, 0.7, Math.PI / 2, 0), orange),
        colored(sphere(0.18, -0.62, -0.1, 0, 0.5, 1.2, 0.8), c.clone().lerp(INK, 0.2)),
        colored(sphere(0.18, 0.62, -0.1, 0, 0.5, 1.2, 0.8), c.clone().lerp(INK, 0.2)),
        colored(sphere(0.13, -0.22, -0.6, 0.3, 1.2, 0.5, 1.4, 8), orange),
        colored(sphere(0.13, 0.22, -0.6, 0.3, 1.2, 0.5, 1.4, 8), orange),
      ];
    },
  },
  // 누룽: 누룽지 고양이 — 고양이 귀, 줄무늬, 수염, 말린 꼬리
  nurung: {
    ...DEFAULT_LOOK,
    eyeY: 0.1,
    parts: (c) => {
      const dark = c.clone().lerp(INK, 0.45);
      const tail = new TorusGeometry(0.3, 0.08, 6, 12, Math.PI * 1.4);
      tail.rotateY(Math.PI / 2);
      tail.translate(0.1, 0.05, -0.75);
      return [
        colored(cone(0.15, 0.3, -0.34, 0.6, 0, 0, 0.25), c),
        colored(cone(0.15, 0.3, 0.34, 0.6, 0, 0, -0.25), c),
        colored(cone(0.07, 0.16, -0.34, 0.58, 0.03, 0, 0.25), PINK),
        colored(cone(0.07, 0.16, 0.34, 0.58, 0.03, 0, -0.25), PINK),
        colored(box(0.32, 0.05, 0.1, 0, 0.42, 0.36), dark),
        colored(box(0.22, 0.05, 0.1, -0.2, 0.47, 0.2), dark),
        colored(box(0.22, 0.05, 0.1, 0.2, 0.47, 0.2), dark),
        colored(box(0.3, 0.02, 0.02, -0.48, -0.08, 0.42, 0.25), INK),
        colored(box(0.3, 0.02, 0.02, 0.48, -0.08, 0.42, -0.25), INK),
        colored(tail, c),
      ];
    },
  },
  // 꼬물: 애벌레 — 뒤로 이어지는 몸마디, 더듬이
  kkomul: {
    ...DEFAULT_LOOK,
    body: [1.0, 0.95, 1.05],
    parts: (c) => {
      const seg = c.clone().lerp(new Color('#4caf6a'), 0.3);
      return [
        colored(sphere(0.5, 0, -0.12, -0.72), seg),
        colored(sphere(0.42, 0, -0.2, -1.3), c),
        colored(sphere(0.34, 0, -0.26, -1.8), seg),
        colored(new CylinderGeometry(0.03, 0.03, 0.4, 5).translate(-0.2, 0.75, 0.1), INK),
        colored(new CylinderGeometry(0.03, 0.03, 0.4, 5).translate(0.2, 0.75, 0.1), INK),
        colored(sphere(0.08, -0.2, 0.95, 0.1, 1, 1, 1, 8), PINK),
        colored(sphere(0.08, 0.2, 0.95, 0.1, 1, 1, 1, 8), PINK),
      ];
    },
  },
  // 방울: 물방울 개구리 — 머리 위 튀어나온 눈, 머리의 물방울
  bangul: {
    ...DEFAULT_LOOK,
    eyeX: 0.3,
    eyeY: 0.52,
    eyeZ: 0.32,
    eyeR: 0.12,
    mouthY: -0.1,
    parts: (c) => {
      const drop = sphere(0.14, 0, 0.72, -0.18, 1, 1.4, 1, 8);
      return [
        colored(sphere(0.22, -0.3, 0.5, 0.26), c),
        colored(sphere(0.22, 0.3, 0.5, 0.26), c),
        colored(sphere(0.17, -0.3, 0.52, 0.34, 1, 1, 0.7), WHITE),
        colored(sphere(0.17, 0.3, 0.52, 0.34, 1, 1, 0.7), WHITE),
        colored(drop, new Color('#7fd4ff')),
      ];
    },
  },
};

export function lookOf(id: CharacterId): Look {
  return LOOKS[id];
}

function mochiGeometry(character: CharacterDef): BufferGeometry {
  const cached = mochiGeomCache.get(character.id);
  if (cached) return cached;
  const color = new Color(character.color);
  const look = LOOKS[character.id];
  const parts: BufferGeometry[] = [];
  const body = new SphereGeometry(0.62, 18, 14);
  body.scale(look.body[0], look.body[1], look.body[2]);
  parts.push(colored(body, color));
  for (const sx of [-look.eyeX, look.eyeX]) parts.push(colored(sphere(look.eyeR, sx, look.eyeY, look.eyeZ, 1, 1, 1, 8), INK));
  for (const sx of [-0.38, 0.38]) parts.push(colored(sphere(0.1, sx, look.mouthY + 0.07, 0.48, 1.2, 0.7, 0.4, 8), PINK));
  parts.push(...look.parts(color));
  const merged = mergeGeometries(parts, false);
  mochiGeomCache.set(character.id, merged);
  return merged;
}

export type Expression = 'idle' | 'boost' | 'hit' | 'overtake' | 'first' | 'last';

export class KartView {
  readonly root = new Group();
  /** 기울기·점프·말랑 애니메이션용 */
  private readonly body = new Group();
  private readonly wheels: InstancedMesh;
  private readonly flames: Mesh;
  private readonly mochi: Mesh;
  private readonly shield: Mesh;
  private readonly tears: Mesh;
  private readonly blanket: Mesh;
  private readonly zz: Mesh;
  private readonly mouth: Mesh;
  private readonly lids: Mesh;
  private readonly floatBubble: Mesh;
  private readonly honeyDrips: Mesh;
  private readonly rainDrops: Mesh;
  private readonly magnetMark: Mesh;
  /** 표정: 대기/부스트/피격/역전/1등/꼴찌 (기획서 §3) */
  expression: Expression = 'idle';
  private expressionTimer = 0;
  private bounce = 0;
  private readonly mouthBaseY: number;
  private readonly wheelDummy = new Object3D();
  private readonly wheelMatrix = new Matrix4();
  private wheelSpin = 0;
  private hopY = 0;
  private hopVel = 0;
  private squash = 0;
  private roll = 0;
  private prevX = 0;
  private prevZ = 0;
  private prevY = 0;
  private prevHeading = 0;
  private curX = 0;
  private curZ = 0;
  private curY = 0;
  private curHeading = 0;
  private steerVisual = 0;
  private slopePitch = 0;
  private slopeRoll = 0;
  /** 중력 반전 구간 (천천히 뒤집힌다) */
  flipped = false;
  private flipAmount = 0;
  private time = Math.random() * 10;

  constructor(character: CharacterDef, shadows: boolean, skin: KartSkin = getSkin('classic')) {
    const tone = new Color(character.color);
    const kartColor = skin.body ? new Color(skin.body) : tone.clone().lerp(new Color('#ff8aa6'), 0.35);
    const accent = new Color(skin.accent);

    sharedBodyMat ??= new MeshToonMaterial({ vertexColors: true });
    const bodyMesh = new Mesh(bodyGeometry(kartColor, accent, skin.stripe), sharedBodyMat);
    bodyMesh.castShadow = shadows;

    const look = LOOKS[character.id];
    this.mochi = new Mesh(mochiGeometry(character), sharedBodyMat);
    this.mochi.position.set(0, 1.35, -0.25);
    this.mochi.castShadow = shadows;

    // 눈물 (울음 상태에서만 보임)
    const tearGeom = mergeGeometries(
      [-look.eyeX, look.eyeX].map((sx) => {
        const t = new SphereGeometry(0.07, 6, 5);
        t.scale(0.7, 1.6, 0.7);
        t.translate(sx, look.eyeY - 0.2, look.eyeZ + 0.03);
        return t;
      }),
      false,
    );
    this.tears = new Mesh(tearGeom, new MeshToonMaterial({ color: '#7fd4ff' }));
    this.tears.visible = false;
    this.mochi.add(this.tears);

    // 바퀴 4개 (Instanced)
    sharedWheelGeom ??= (() => {
      const g = new CylinderGeometry(0.32, 0.32, 0.3, 12);
      g.rotateZ(Math.PI / 2);
      return g;
    })();
    sharedWheelMat ??= new MeshToonMaterial({ color: '#3b2f3f' });
    this.wheels = new InstancedMesh(sharedWheelGeom, sharedWheelMat, 4);
    this.wheels.castShadow = shadows;
    this.updateWheels(0, 0);

    // 부스트 불꽃 (뒤쪽 2개를 하나로 병합)
    sharedFlameGeom ??= (() => {
      const parts = [-0.45, 0.45].map((x) => {
        const f = new ConeGeometry(0.22, 1.2, 8);
        f.rotateX(Math.PI / 2);
        f.translate(x, 0.45, -1.6);
        return f;
      });
      return mergeGeometries(parts, false);
    })();
    sharedFlameMat ??= new MeshToonMaterial({ color: '#ffb347', emissive: new Color('#ff7a1a'), emissiveIntensity: 1 });
    this.flames = new Mesh(sharedFlameGeom, sharedFlameMat);
    this.flames.visible = false;

    // 비눗방울 보호막
    sharedShieldGeom ??= new SphereGeometry(1.9, 20, 14);
    sharedShieldMat ??= new MeshToonMaterial({ color: '#b9f0ff', transparent: true, opacity: 0.35, depthWrite: false });
    this.shield = new Mesh(sharedShieldGeom, sharedShieldMat);
    this.shield.position.y = 0.9;
    this.shield.visible = false;

    // 이불 (덮였을 때), 졸음 표시 (낮잠 구름)
    this.blanket = new Mesh(new BoxGeometry(2.0, 0.14, 2.3), new MeshToonMaterial({ color: '#f3c98b' }));
    this.blanket.position.set(0, 1.0, -0.1);
    this.blanket.visible = false;
    const zzGeom = new BoxGeometry(0.3, 0.3, 0.08);
    this.zz = new Mesh(zzGeom, new MeshToonMaterial({ color: '#c9c3e6' }));
    this.zz.position.set(0.5, 2.0, -0.2);
    this.zz.visible = false;
    // 입·눈꺼풀 (표정용). 눈은 병합 지오메트리라 눈꺼풀을 덮어 감은 눈을 표현
    this.mouth = new Mesh(new BoxGeometry(0.16, 0.05, 0.05), new MeshToonMaterial({ color: '#2d2330' }));
    this.mouth.position.set(0, look.mouthY, 0.62);
    this.mouthBaseY = look.mouthY;
    this.mochi.add(this.mouth);
    const lidGeom = mergeGeometries(
      [-look.eyeX, look.eyeX].map((sx) => {
        const g = new BoxGeometry(look.eyeR * 2.4, 0.05, 0.08);
        g.translate(sx, look.eyeY, look.eyeZ + 0.05);
        return g;
      }),
      false,
    );
    this.lids = new Mesh(lidGeom, new MeshToonMaterial({ color: character.color }));
    this.lids.visible = false;
    this.mochi.add(this.lids);
    // 새 아이템 상태 표시: 둥둥 비눗방울 / 꿀 방울 / 빗방울 / 자석
    this.floatBubble = new Mesh(sharedShieldGeom, new MeshToonMaterial({ color: '#d6f4ff', transparent: true, opacity: 0.4, depthWrite: false }));
    this.floatBubble.position.y = 0.9;
    this.floatBubble.scale.setScalar(0.85);
    this.floatBubble.visible = false;
    const drips = mergeGeometries(
      [
        [-0.7, 0.15, 0.5],
        [0.75, 0.1, -0.3],
        [0.1, 0.12, -0.8],
      ].map(([x, y, z]) => {
        const g = new SphereGeometry(0.16, 8, 6);
        g.translate(x!, y!, z!);
        return g;
      }),
      false,
    );
    this.honeyDrips = new Mesh(drips, new MeshToonMaterial({ color: '#ffc14d' }));
    this.honeyDrips.visible = false;
    const rain = mergeGeometries(
      Array.from({ length: 6 }, (_, i) => {
        const g = new BoxGeometry(0.06, 0.3, 0.06);
        g.translate(Math.cos(i * 1.05) * 0.9, 2.1 + (i % 3) * 0.35, Math.sin(i * 1.05) * 0.9);
        return g;
      }),
      false,
    );
    this.rainDrops = new Mesh(rain, new MeshToonMaterial({ color: '#8ec5ff' }));
    this.rainDrops.visible = false;
    const magnetGeom = new TorusGeometry(0.32, 0.1, 8, 14, Math.PI);
    magnetGeom.rotateZ(Math.PI);
    this.magnetMark = new Mesh(magnetGeom, new MeshToonMaterial({ color: '#ff6b6b' }));
    this.magnetMark.position.set(0, 2.1, 0);
    this.magnetMark.visible = false;
    this.body.add(bodyMesh, this.mochi, this.wheels, this.flames, this.blanket, this.zz, this.honeyDrips, this.rainDrops, this.magnetMark);
    this.root.add(this.body, this.shield, this.floatBubble);
    this.root.rotation.order = 'YXZ';
  }

  /** 드리프트 시작 시 깡총 */
  hop(): void {
    this.hopVel = 3.2;
  }

  /** 일시적 표정 (역전·1등·꼴찌·피격). 지속 후 자동 복귀 */
  setExpression(e: Expression, duration = 1.5): void {
    this.expression = e;
    this.expressionTimer = duration;
    if (e === 'overtake' || e === 'first') this.bounce = 1;
  }

  /** 고정 스텝 후 호출: 보간용 이전/현재 상태 저장 */
  syncFromSim(sim: KartSim, steer: number): void {
    this.prevX = this.curX;
    this.prevY = this.curY;
    this.prevZ = this.curZ;
    this.prevHeading = this.curHeading;
    this.curX = sim.x;
    this.curY = sim.y;
    this.curZ = sim.z;
    this.curHeading = sim.heading;
    this.steerVisual = steer;
  }

  /** 순간이동(리스폰) 시 보간이 튀지 않게 */
  snap(sim: KartSim): void {
    this.curX = this.prevX = sim.x;
    this.curY = this.prevY = sim.y;
    this.curZ = this.prevZ = sim.z;
    this.curHeading = this.prevHeading = sim.heading;
  }

  private updateWheels(spin: number, steerAngle: number): void {
    const d = this.wheelDummy;
    const positions = [
      [-0.85, 0.7],
      [0.85, 0.7],
      [-0.85, -0.75],
      [0.85, -0.75],
    ] as const;
    for (let i = 0; i < 4; i++) {
      const [x, z] = positions[i]!;
      d.position.set(x, 0.32, z);
      d.rotation.set(spin, z > 0 ? steerAngle : 0, 0, 'YXZ');
      d.updateMatrix();
      this.wheelMatrix.copy(d.matrix);
      this.wheels.setMatrixAt(i, this.wheelMatrix);
    }
    this.wheels.instanceMatrix.needsUpdate = true;
  }

  /** 렌더 프레임마다 호출. groundNormal 이 있으면 경사에 맞춰 차체를 기울인다 */
  update(sim: KartSim, alpha: number, dt: number, groundNormal?: { x: number; y: number; z: number }): void {
    this.time += dt;
    this.root.position.set(lerp(this.prevX, this.curX, alpha), lerp(this.prevY, this.curY, alpha), lerp(this.prevZ, this.curZ, alpha));
    const heading = lerpAngle(this.prevHeading, this.curHeading, alpha);
    this.root.rotation.y = heading;
    if (groundNormal) {
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      const rx = -fz;
      const rz = fx;
      // 오르막이면 코가 들리고(pitch < 0), 왼쪽이 높으면 왼쪽이 올라간다(roll > 0)
      const pitchTarget = Math.atan2(groundNormal.x * fx + groundNormal.z * fz, Math.max(0.2, groundNormal.y));
      const rollTarget = Math.atan2(groundNormal.x * rx + groundNormal.z * rz, Math.max(0.2, groundNormal.y));
      const k = Math.min(1, dt * 10);
      this.slopePitch += (pitchTarget - this.slopePitch) * k;
      this.slopeRoll += (rollTarget - this.slopeRoll) * k;
    }
    this.root.rotation.x = this.slopePitch;
    this.flipAmount += ((this.flipped ? 1 : 0) - this.flipAmount) * Math.min(1, dt * 3);
    this.root.rotation.z = this.slopeRoll + this.flipAmount * Math.PI;
    // 뒤집힌 만큼 위로 띄워 바닥을 뚫지 않게
    this.root.position.y += this.flipAmount * 2.2;

    // 깡총
    if (this.hopVel !== 0 || this.hopY > 0) {
      this.hopVel -= 18 * dt;
      this.hopY += this.hopVel * dt;
      if (this.hopY <= 0) {
        this.hopY = 0;
        this.hopVel = 0;
        this.squash = 0.35;
      }
    }
    // 착지 말랑
    this.squash = Math.max(0, this.squash - dt * 2.5);
    const sq = 1 - this.squash * 0.35;
    this.body.position.y = this.hopY;

    // 기울기: 드리프트 슬립 + 조향 (rotation.z > 0 이면 윗부분이 오른쪽으로 기움 = 코너 안쪽으로)
    const targetRoll = (sim.slip * 0.35 + this.steerVisual * 0.06) * Math.min(1, Math.abs(sim.speed) / 10);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 8);
    this.body.rotation.z = this.roll;
    this.body.rotation.x = -this.hopVel * 0.03;

    // 바퀴
    this.wheelSpin += (sim.speed / 0.32) * dt;
    this.updateWheels(this.wheelSpin, -this.steerVisual * 0.45);

    // 캐릭터 말랑: 부스트 중엔 뒤로 쭉, 착지 땐 납작, 울 땐 떨림, 냠냠 땐 통통
    const stretch = sim.boosting ? 1.12 : 1;
    let wob = 1 + Math.sin(this.bounce * Math.PI * 3) * this.bounce * 0.12;
    if (sim.stunned) wob = 1 + Math.abs(Math.sin(this.time * 14)) * 0.12;
    else if (sim.crying) wob = 1 + Math.sin(this.time * 30) * 0.03;
    this.mochi.scale.set(sq * wob, (1 / sq) * (sim.stunned ? 1 / wob : 1), stretch);
    this.mochi.rotation.x = sim.boosting ? -0.15 : 0;
    this.mochi.rotation.z = sim.crying ? Math.sin(this.time * 20) * 0.08 : 0;
    this.tears.visible = sim.crying;

    // 표정
    if (this.expressionTimer > 0) {
      this.expressionTimer -= dt;
      if (this.expressionTimer <= 0) this.expression = 'idle';
    }
    const auto: Expression = sim.crying || sim.stunned ? 'hit' : sim.boosting ? 'boost' : this.expression;
    const m = this.mouth;
    const lidsOn = auto === 'hit' || (auto === 'last' && Math.sin(this.time * 2) > 0.6);
    this.lids.visible = lidsOn;
    switch (auto) {
      case 'boost':
        m.scale.set(1.3, 3.2, 1); // 입 크게 "오"
        m.rotation.z = 0;
        break;
      case 'hit':
        m.scale.set(1.8, 1.2 + Math.abs(Math.sin(this.time * 24)) * 1.2, 1); // 엉엉
        m.rotation.z = Math.sin(this.time * 18) * 0.25;
        break;
      case 'overtake':
      case 'first':
        m.scale.set(2.4, 1.4, 1); // 활짝
        m.rotation.z = 0;
        m.position.y = this.mouthBaseY + 0.02;
        break;
      case 'last':
        m.scale.set(1.4, 0.8, 1); // 시무룩
        m.rotation.z = Math.PI;
        m.position.y = this.mouthBaseY - 0.04;
        break;
      default:
        m.scale.set(1, 1, 1);
        m.rotation.z = 0;
        m.position.y = this.mouthBaseY;
        break;
    }
    this.bounce = Math.max(0, this.bounce - dt * 2.2);
    this.blanket.visible = sim.blanketed;
    if (sim.blanketed) this.blanket.rotation.y = Math.sin(this.time * 6) * 0.1;
    this.zz.visible = sim.napping;
    if (sim.napping) {
      this.zz.position.y = 2.0 + ((this.time * 0.8) % 0.6);
      this.zz.rotation.y += dt * 2;
    }

    // 둥둥: 카트가 떠오르고 비눗방울에 싸인다
    const lift = sim.floating ? ITEM_RULES.floatHeight * Math.min(1, sim.floatTimer / 0.3 + 0.2) + Math.sin(this.time * 5) * 0.12 : 0;
    this.body.position.y = lift;
    this.floatBubble.visible = sim.floating;
    if (sim.floating) {
      this.floatBubble.position.y = 0.9 + lift;
      const w = 1 + Math.sin(this.time * 7) * 0.05;
      this.floatBubble.scale.set(0.85 * w, 0.85 / w, 0.85 * w);
    }
    this.honeyDrips.visible = sim.sticky;
    if (sim.sticky) this.honeyDrips.position.y = -0.1 + Math.sin(this.time * 3) * 0.05;
    this.rainDrops.visible = sim.wet;
    if (sim.wet) this.rainDrops.position.y = -((this.time * 2.5) % 0.6);
    this.magnetMark.visible = sim.magnetActive;
    if (sim.magnetActive) this.magnetMark.rotation.y = this.time * 4;

    // 불꽃
    this.flames.visible = sim.boosting;
    if (sim.boosting) {
      const flicker = 0.8 + Math.random() * 0.4;
      this.flames.scale.set(flicker, flicker, 1 + Math.random() * 0.5);
    }

    // 보호막
    this.shield.visible = sim.shielded;
    if (sim.shielded) {
      const pulse = 1 + Math.sin(this.time * 6) * 0.04;
      // 사라지기 1.5초 전부터 깜빡임
      const blink = sim.shieldTimer < 1.5 ? (Math.sin(this.time * 18) > 0 ? 1 : 0.5) : 1;
      this.shield.scale.setScalar(pulse * blink);
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
