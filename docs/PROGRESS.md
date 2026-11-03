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
