# Mochi Drift

작고 말랑한 친구들이 드리프트로 달리는 웹 캐주얼 카트 레이싱.

- 기획서: [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md)
- 작업 지침: [CLAUDE.md](CLAUDE.md)
- 진행 기록: [docs/PROGRESS.md](docs/PROGRESS.md)

## 시작하기

```bash
npm install
npm run dev          # 클라이언트 → http://localhost:5173  (?debug 로 FPS/드로우콜 표시)
npm run dev:server   # Colyseus 서버 → ws://localhost:2567
npm run build        # 타입체크 + 번들
npm test             # Vitest
npm run lint         # ESLint
npm run smoke        # 헤드리스 브라우저 실행 확인 (Playwright 필요)
npm run smoke:online # 멀티플레이 스모크: 서버 + 창 3개 + 봇 5 (Playwright 필요)
```

## 멀티플레이

```bash
npm run dev:server   # 터미널 1 — Colyseus 서버 (ws://localhost:2567)
npm run dev          # 터미널 2 — 클라이언트
```

브라우저 창 여러 개로 http://localhost:5173/ → 메뉴 → 멀티플레이. 한 창에서 "방 만들기" 후 코드를 다른 창에서 입력하거나, "빠른 매칭"으로 모인다.
다른 기기에서 접속할 때는 `?server=ws://<서버IP>:2567` 쿼리로 서버 주소를 지정한다.

## 구조

```
client/   Vite + Three.js 게임 (src/game, src/tracks, src/items, src/ai, src/ui)
server/   Colyseus 서버
shared/   클라이언트·서버 공용 타입과 게임 규칙 데이터
docs/     기획서·진행 기록
scripts/  스모크 테스트
```
