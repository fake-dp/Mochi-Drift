import { Game } from './game/Game';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const uiRoot = document.getElementById('ui-root');

if (!canvas || !uiRoot) {
  throw new Error('index.html에 #game-canvas / #ui-root 가 필요합니다.');
}

const game = new Game(canvas, uiRoot);
void game.start();

// 디버그·스모크 테스트용 노출
declare global {
  interface Window {
    __mochi?: Game;
  }
}
window.__mochi = game;
