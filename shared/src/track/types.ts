/** 트랙 데이터(JSON) 타입 — 기획서 §8. 새 트랙은 JSON 추가만으로 만들 수 있어야 한다 */

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
}

export type TrackTheme = 'field' | 'flower-hill' | 'factory' | 'snow' | 'toyroom' | 'storm' | 'rainbow' | 'farm' | 'harbor' | 'volcano' | 'sky' | 'cave';

export interface TrackData {
  id: string;
  name: string;
  theme: TrackTheme;
  /** 기본 랩 수 */
  laps: number;
  /** 도로 폭 (m) */
  width: number;
  /** 닫힌 Catmull-Rom 스플라인의 제어점. 첫 점 근처가 출발선 */
  points: TrackPoint[];
  /** 체크포인트 개수 (출발선 포함, 트랙 길이를 균등 분할) */
  checkpointCount: number;
  /** 출발 그리드: 출발선에서 뒤로 얼마나 떨어뜨려 시작할지 (m) */
  gridStartOffset: number;
  /** 트랙 밖 바닥 높이 (낙하 판정과 잔디 평면에 사용) */
  groundY: number;
  /** 벽 높이 (0이면 벽 없음) */
  wallHeight: number;
  /** 아이템 상자 줄: 트랙 길이 비율(0~1) 위치에 count 개를 가로로 배치 (기획서 §8: 3~4곳) */
  itemRows: Array<{ at: number; count: number }>;
  /** 점프대: 트랙 길이 비율 위치, 수직 발사 속도(m/s). 도로 전체 폭에 걸친다 */
  jumpPads?: Array<{ at: number; strength: number }>;
  /** 소품 테마 색 (없으면 기본 나무·꽃) */
  props?: { canopy?: string; trunk?: string; flowers?: string[] };
  /** 지붕 구간 (낮잠 구름 해제). 진행 비율 */
  roofs?: Array<{ from: number; to: number }>;
  /** 컨베이어 벨트: 구간 + 트랙 방향 속도 (음수면 역방향) */
  conveyors?: Array<{ from: number; to: number; speed: number; side?: -1 | 0 | 1 }>;
  /** 감속 웅덩이 (초콜릿 등): 위치 비율·좌우 오프셋·반지름 */
  puddles?: Array<{ at: number; lateral: number; radius: number }>;
  /** 프레스: 주기적으로 내려와 눌리면 멈춤 */
  presses?: Array<{ at: number; period: number; downSec: number; phase?: number }>;
  /** 빙판 구간: 그립 배율 */
  ice?: Array<{ from: number; to: number; grip: number }>;
  /** 굴러오는 눈덩이: 시작 위치·속도(역방향)·주기 */
  snowballs?: Array<{ at: number; period: number; speed: number; lateral: number }>;
  /** 벽이 없는 구간 (절벽) */
  wallGaps?: Array<{ from: number; to: number; side: -1 | 1 | 0 }>;
  /** 움직이는 블록: 위치·좌우 진폭·주기·크기 */
  movingBlocks?: Array<{ at: number; amplitude: number; period: number; size: number; kind?: 'block' | 'minicar' }>;
  /** 바람 구간: 측면 밀림 속도 (왼쪽 +) */
  wind?: Array<{ from: number; to: number; lateral: number }>;
  /** 번개: 위치·주기·반경 */
  lightning?: Array<{ at: number; period: number; radius: number; phase?: number }>;
  /** 중력 반전 구간 (연출: 화면·카트 뒤집힘) */
  gravityFlip?: Array<{ from: number; to: number }>;
  /** 지름길: 도로 옆 흙길 구간 (이 안에서는 트랙 밖 감속 없음, 벽 없음) */
  shortcuts?: Array<{ from: number; to: number; side: -1 | 1; offset: number; width: number }>;
  /** 부스트 패드: 밟으면 짧은 부스트. lateral(좌 +)·width 로 도로 일부에만 둘 수 있다 (기본: 폭 전체) */
  boostPads?: Array<{ at: number; lateral?: number; width?: number }>;
  /** 젤리 범퍼: 부딪히면 통통 튕겨 나간다 (정지 없음) */
  bumpers?: Array<{ at: number; lateral: number; radius?: number }>;
  /** 코너 뱅킹 최대 경사각 (rad). 곡률에 비례해 바깥쪽이 올라간다 */
  banking?: number;
  /** 다리 구간: 흙 비탈 대신 기둥으로 받친다 (다른 도로 위를 지나는 교차로) */
  bridges?: Array<{ from: number; to: number }>;
  /** 도로가 끊긴 구간: 점프대로 넘어야 한다 (떨어지면 복귀) */
  roadGaps?: Array<{ from: number; to: number }>;
  /** 대포: at 선을 지나면 to 지점까지 포물선으로 날아간다 */
  cannons?: Array<{ at: number; to: number; height?: number }>;
  /** 회전 바: 기둥을 중심으로 도는 막대, 맞으면 잠깐 멈추고 밀린다 */
  spinners?: Array<{ at: number; lateral: number; length: number; period: number; phase?: number }>;
  /** 터널 구간 (지붕 취급 + 벽·천장 표시) */
  tunnels?: Array<{ from: number; to: number }>;
  /** 장식 조절 (기본은 테마별 세트 + 출발 게이트·관중석·풍선) */
  decor?: { density?: number; crowd?: boolean; balloons?: boolean; lamps?: boolean };
  /** 색상 테마 (코드 생성 지오메트리용) */
  colors: {
    road: string;
    curbA: string;
    curbB: string;
    wall: string;
    ground: string;
    sky: string;
    /** 웅덩이 색 (기본 초콜릿색, 화산은 용암색) */
    puddle?: string;
  };
}
