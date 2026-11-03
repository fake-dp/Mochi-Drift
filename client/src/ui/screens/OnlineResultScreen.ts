import { formatRank, formatTime } from '../format';
import { Screen } from './Screen';
import { escapeHtml } from './MultiplayerScreen';

export interface OnlineStanding {
  id: string;
  name: string;
  rank: number;
  time: number | null;
  isMe: boolean;
  isBot: boolean;
}

export interface OnlineResultHandlers {
  onNext: () => void;
  onLeave: () => void;
}

/** 멀티 레이스 결과: 전체 순위표, 방장은 "다음 판", 나머지는 대기 */
export class OnlineResultScreen extends Screen {
  constructor(parent: HTMLElement, standings: OnlineStanding[], isHost: boolean, h: OnlineResultHandlers) {
    super(parent, 'result-screen');
    const me = standings.find((s) => s.isMe);
    const rows = standings
      .map((s) => `<li class="${s.isMe ? 'me' : ''}"><span>${s.rank}</span><span>${escapeHtml(s.name)}${s.isBot ? ' <small>봇</small>' : ''}</span><span>${s.time === null ? '미완주' : formatTime(s.time)}</span></li>`)
      .join('');
    this.el.innerHTML = `
      <div class="panel result result-stage">
        <p class="result-kicker">멀티플레이</p>
        <h1 class="title">${me && me.rank === 1 ? '1등!' : '레이스 끝!'}</h1>
        <div class="result-rank">${me ? formatRank(me.rank) : '-'}<span>/ ${standings.length}</span></div>
        <ol class="result-standings online">${rows}</ol>
        <div class="result-buttons">
          ${isHost ? '<button class="btn result-next" type="button">다음 판</button>' : '<span class="lobby-wait">방장이 다음 판을 시작하면 로비로 돌아가요</span>'}
          <button class="btn secondary result-exit" type="button">나가기</button>
        </div>
      </div>
    `;
    if (isHost) this.on('.result-next', h.onNext);
    this.on('.result-exit', h.onLeave);
  }
}
