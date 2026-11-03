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
```

## 구조

```
client/   Vite + Three.js 게임 (src/game, src/tracks, src/items, src/ai, src/ui)
server/   Colyseus 서버
shared/   클라이언트·서버 공용 타입과 게임 규칙 데이터
docs/     기획서·진행 기록
scripts/  스모크 테스트
```
