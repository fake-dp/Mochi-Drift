import { createServer } from 'node:http';
import { Server } from '@colyseus/core';
import { ROOM_NAME } from '@shared/net/messages';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { RaceRoom } from './rooms/RaceRoom';

const port = Number(process.env.PORT ?? 2567);

// HTTP 라우트(/matchmake 등)는 Colyseus 가 이 서버에 직접 붙인다.
// 상태 확인: GET / 가 200 이면 살아 있는 것.
const httpServer = createServer();

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

// quick: 빠른 매칭 방끼리, code: 방 코드가 같은 방에만 입장 (클라이언트가 코드를 만들어 보낸다)
gameServer.define(ROOM_NAME, RaceRoom).filterBy(['quick', 'code']);

gameServer.listen(port).then(() => {
  console.log(`[mochi-drift] 서버 실행 중: ws://localhost:${port}`);
});
