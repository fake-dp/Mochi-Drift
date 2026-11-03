# 진행 기록

마일스톤별로 **무엇을 했는지**와 **확인 방법**을 남긴다. (기획서 §11 순서)

## 공통 확인 명령

| 명령 | 내용 |
|---|---|
| `npm install` | 워크스페이스(client/server/shared) 의존성 설치 |
| `npm run dev` | 클라이언트 실행 → http://localhost:5173 (`?debug` 로 FPS·드로우콜 오버레이, `?quality=low|mid|high` 로 품질 강제) |
| `npm run dev:server` | Colyseus 서버 실행 → ws://localhost:2567, `GET /health` |
| `npm run build` | 타입체크(shared/client/server) + 클라이언트 번들 |
| `npm run lint` | ESLint |
| `npm test` | Vitest (shared 로직 테스트) |
| `npm run smoke [시나리오]` | 빌드 결과를 헤드리스 크로미움으로 실행 확인 (Playwright 필요). 스크린샷은 `scripts/out/` |

---

## M0 — 프로젝트 뼈대 (완료)

### 한 일
- npm 워크스페이스로 `client/`(Vite + Three.js + Rapier), `server/`(Colyseus `@colyseus/core` + ws-transport), `shared/`(공용 타입·규칙 데이터) 구성. `@shared/*` 경로 별칭을 Vite·Vitest·tsc·tsx 모두에서 동일하게 사용.
- TypeScript strict(+`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESLint(typescript-eslint), Vitest 설정.
- 클라이언트: 고정 스텝 게임 루프(`GameLoop`), 품질 단계 자동 선택(`quality.ts`: 저/중/고 — 픽셀비율·그림자·파티클·시야거리), 렌더러·씬·조명(`Renderer.ts`, `World.ts`), `?debug` 오버레이(FPS·드로우콜·삼각형 수). 빈 씬에 바닥과 숨 쉬는 찹쌀떡 하나.
- 서버: `RaceRoom` 뼈대(입장/퇴장, 20Hz 틱 자리), `/health` 엔드포인트.
- shared: 캐릭터 8명 능력치 데이터(`data/characters.ts`) + 능력치→배율 변환(±8%), 네트워크 상수. 테스트 5개.
- 기획서 수정: 누룽 능력치 합계가 16이라(다른 캐릭터 15) 무게 3→2로 조정 (§3 표).
- 스모크 스크립트 `scripts/smoke.mjs`: preview 서버를 띄워 헤드리스 브라우저로 접속, 콘솔 오류 없음·드로우콜 1~150 확인·스크린샷 저장.

### 확인 방법
1. `npm install && npm run dev` → 브라우저에서 http://localhost:5173/?debug : 연두 바닥 위 하얀 찹쌀떡이 숨 쉬고, 좌상단에 FPS/드로우콜 표시.
2. `npm run dev:server` → `curl localhost:2567/health` 가 `{"ok":true,...}` 응답.
3. `npm run build && npm test && npm run lint` 모두 통과.
4. `npm run smoke` → `[smoke] boot ok { drawCalls: 3, ... }` 출력, `scripts/out/smoke-boot.png` 생성.

---

## M1 — 카트 주행 + 연습 트랙 (완료)

### 한 일
- **주행 모델 `shared/src/sim/KartSim.ts`** (Three.js 비의존, 서버·테스트 공용): 가속/브레이크/후진/관성, 속도 의존 조향, 트랙 밖 감속, 드리프트(방향 고정·조향으로 조임/풀기·슬립각), 충전 3단계(파랑→주황→보라) → 놓으면 0.6/1.0/1.5초 미니 부스트, 종료 후 0.25초 안에 가속 재입력 시 순간 부스터(+0.5초), 외부 부스트 API(`applyBoost`), 충돌 피드백. 수치는 전부 `shared/src/data/kart.ts`.
- 캐릭터 능력치 반영: 속도·가속·핸들링 ±8%, 토도는 드리프트 충전 +25%, 무게는 바디 질량.
- **트랙 시스템**: `shared/src/track/` — JSON 데이터 타입, 닫힌 Catmull-Rom 스플라인을 1 m 간격 호 길이 샘플로 만든 `TrackPath`(진행도·가장 가까운 샘플·좌우 거리·거리→포즈). 연습 트랙 `data/practice.json`(약 715 m, 출발 직선 + 우회전 스위퍼 + S자 + 헤어핀). 레지스트리 `TRACKS` 에 한 줄 추가하면 새 트랙.
- **지오메트리 생성 `client/src/tracks/TrackBuilder.ts`**: 도로 리본, 번갈아 색칠한 연석(정점색), 벽(InstancedMesh), 체커 출발선, 나무·꽃 소품(InstancedMesh, 결정적 난수). 트랙 전체 8 드로우콜, 카트 포함 약 31.
- **물리 `client/src/game/Physics.ts`** (Rapier, 충돌 전용): 벽은 트라이메시 solid, 도로·바닥은 sensor. 카트는 회전 고정 공 바디(중력 끔)이고 높이는 **지면 레이캐스트**로 붙인다(기획서 §5.1). 벽에 막히면 실제 속도를 주행 모델에 되돌려 감속. 낙하(y < −6) 시 1.5초 후 복귀, R 키로 즉시 복귀.
- **입력 `Input.ts`**: 키보드(기획서 §4 매핑) + 게임패드(좌스틱/RT/LT/RB/A/Y/Start). 가속 키 엣지 검출(순간 부스터).
- **카트 모델 `KartView.ts`**: 코드 생성 떡 카트 + 동글 캐릭터(큰 눈·볼터치), 바퀴 회전·앞바퀴 조향, 드리프트 시작 깡총, 코너 기울기, 부스트 불꽃, 고정 스텝↔렌더 보간.
- **카메라 `ChaseCamera.ts`**: 뒤따라가기(진행 방향 혼합), 부스트 시 FOV 확장, 충돌 흔들림, C 키 뒤보기.
- **드리프트 불꽃 `DriftSparks.ts`**: 단계별 색 파티클, 버퍼 재사용·품질별 상한.
- **자동 조향 `client/src/ai/Autopilot.ts`**: 중심선 추종 + 코너 드리프트/순간 부스터. 스모크 테스트와 M3 봇의 기초. `?autopilot` 로 켠다.
- 테스트 25개 추가(주행 모델 16, 트랙 경로 9). 스모크 시나리오 `drive`.
- 좌표 규약 고정: heading 0 = +Z, 오른쪽 회전 = heading 감소(Three.js rotation.y 와 동일), right = (−cos h, sin h).

### 확인 방법
1. `npm run dev` → http://localhost:5173/?debug : 연습 트랙 출발선 뒤에서 시작. ↑ 가속, ←→ 조향, **Shift 누른 채 코너 진입 → 뒷바퀴에서 파랑→주황→보라 불꽃 → 놓으면 불꽃 꼬리와 함께 부스트(FOV 확장)**, 놓은 직후 ↑ 를 다시 누르면 순간 부스터로 더 길게. 디버그 창에 속도·드리프트 단계·부스트 타이머·부스트 횟수 표시.
2. http://localhost:5173/?debug&autopilot : 자동 조향으로 코너마다 드리프트하며 도는 데모.
3. `npm run build && npm test && npm run lint` 통과 (테스트 30개).
4. `npm run smoke drive` → 키보드 가속 25 m/s·드리프트 시작 확인 후 자동 조향으로 한 바퀴: 드리프트 2단계 도달, 드리프트 부스트·순간 부스터 각 3회, 벽 강타 없음. 스크린샷 `scripts/out/smoke-drift.png`, `smoke-lap.png`.

### 메모
- 번들이 4.9 MB(gzip 1.8 MB)로 첫 로딩 목표(3 MB)를 넘는다. 원인은 `rapier3d-compat` 가 WASM 을 base64 로 내장하기 때문. M5(성능)에서 `@dimforge/rapier3d` + 별도 WASM 로딩으로 전환 예정.
- 헤드리스 스모크는 소프트웨어 렌더링이라 10~30 fps 이고 시뮬레이션이 실시간보다 느리게 돈다. 실제 성능 측정은 M5 에서 브라우저로.

---

## M2 — 랩·체크포인트·순위·HUD·카운트다운·결과 화면 (완료)

### 한 일
- **랩 판정 `shared/src/race/LapTracker.ts`**: 체크포인트 n개(출발선 포함, 트랙 길이 균등 분할)를 **순서대로** 통과해야 랩이 오른다. 역주행·도로 밖(반폭×1.35 초과) 통과·한 스텝 25 m 이상 점프(리스폰)는 무시. 랩 타임 기록, 완주 시각, 역주행 1초 이상이면 경고 플래그. 통과한 체크포인트가 복귀 지점이 된다.
- **순위 `ranking.ts`**: (완주·완주 시각) → 랩 → 통과 체크포인트 수 → 다음 체크포인트까지 거리 순, 안정 정렬. 지금은 플레이어 1대라 항상 1/1이지만 M3 봇·M6 서버가 그대로 쓴다.
- **카운트다운 `Countdown.ts`**: 0.8초 대기 → 3·2·1(각 1초) → GO. **출발 부스터**: GO 직전 0.35초 안에 가속을 누르기 시작하면 1초 부스트(너무 일찍부터 누르고 있으면 없음).
- 규칙 수치는 `shared/src/data/race.ts`(카운트다운·판정 허용치·결과 지연), `kart.ts`(출발 부스터)에만 둔다. 테스트 11개 추가(총 41개).
- **레이스 오케스트레이션 `client/src/game/Race.ts`**: 카운트다운(조작 잠금) → 주행(랩·순위·복귀 지점 갱신·HUD 알림) → 완주(자동 조향으로 계속 달리며 1.6초 뒤 결과 화면). 일시정지(Esc, 시간 정지, 계속/다시 시작), 다시 하기(Enter/Space/버튼 → 새 Race). `Game.ts` 는 렌더러·루프·입력만 소유하고 Race 를 교체한다.
- **HUD `ui/Hud.ts`**: 좌상단 순위(큰 숫자), 우상단 랩·레이스 타임·현재 랩·베스트 랩, 우하단 속도(km/h, 부스트 중 주황)와 3칸 드리프트 게이지(단계 색), 중앙 팝업(카운트다운·GO·출발 부스터·N랩/마지막 랩+랩 타임·완주), 역주행 경고. 값이 바뀔 때만 DOM 갱신.
- **결과 화면 `ui/ResultScreen.ts`**: 트랙·캐릭터, 순위, 총 시간, 랩 타임(베스트 표시), 드리프트 부스트·순간 부스터·벽 충돌 횟수, 다시 하기. **일시정지 `ui/PauseScreen.ts`**.
- 체크포인트 위치에 도로 양쪽 작은 기둥 표식(InstancedMesh, 1 드로우콜).
- 쿼리 옵션: `?laps=1` 로 랩 수 조절(테스트·데모용).
- 스모크 시나리오 `race` 추가, `drive` 는 카운트다운 이후를 기다리도록 수정.

### 확인 방법
1. `npm run dev` → http://localhost:5173/ : 카운트다운 3·2·1·GO (GO 직전에 ↑ 를 누르면 "출발 부스터!"). 달리면서 우상단 랩/시간, 우하단 속도·드리프트 게이지(파랑→주황→보라)가 차오르는 것, 결승선 통과 시 "2랩 / 랩 타임", 마지막 랩에 "마지막 랩!", 3랩 완주 시 "완주!" 뒤 결과 화면. Esc 일시정지, 결과 화면에서 Enter 로 다시 하기. 거꾸로 달리면 "반대 방향!".
2. 빠른 확인: http://localhost:5173/?laps=1&autopilot&debug — 자동 조향으로 1랩 완주 후 결과 화면.
3. `npm run build && npm test && npm run lint` 통과 (테스트 41개).
4. `npm run smoke race` → 출발 부스터 판정·적용, 일시정지 중 시간 정지, 자동 조향 3랩 완주(랩 타임 약 24초), 결과 화면 랩 3개·1위, Enter 로 재시작까지 자동 확인. 스크린샷 `scripts/out/smoke-go.png`, `smoke-lap2.png`, `smoke-lap3.png`, `smoke-pause.png`, `smoke-result.png`.
