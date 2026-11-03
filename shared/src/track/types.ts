/** 트랙 데이터(JSON) 타입 — 기획서 §8. 새 트랙은 JSON 추가만으로 만들 수 있어야 한다 */

export interface TrackPoint {
  x: number;
  y: number;
  z: number;
}

export type TrackTheme = 'field' | 'flower-hill' | 'factory' | 'snow' | 'toyroom' | 'storm' | 'rainbow';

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
  /** 색상 테마 (코드 생성 지오메트리용) */
  colors: {
    road: string;
    curbA: string;
    curbB: string;
    wall: string;
    ground: string;
    sky: string;
  };
}
