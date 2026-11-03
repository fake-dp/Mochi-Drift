import { formatRank, formatTime } from './format';

export interface ResultData {
  rank: number;
  total: number;
  characterName: string;
  trackName: string;
  totalTime: number;
  lapTimes: number[];
  driftBoosts: number;
  instantBoosts: number;
  wallHits: number;
}

/** 완주 결과 화면 (기획서 M2). 다시 하기 버튼 + Enter/Space 확인 */
export class ResultScreen {
  private readonly el: HTMLDivElement;

  constructor(parent: HTMLElement, data: ResultData, onRetry: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'panel panel-center result';
    const best = data.lapTimes.length ? Math.min(...data.lapTimes) : null;
    const laps = data.lapTimes
      .map((t, i) => `<li class="${t === best ? 'best' : ''}"><span>${i + 1}랩</span><b>${formatTime(t)}</b></li>`)
      .join('');
    this.el.innerHTML = `
      <p class="result-kicker">${data.trackName} · ${data.characterName}</p>
      <h1 class="title">완주!</h1>
      <div class="result-rank">${formatRank(data.rank)}<span>/ ${data.total}</span></div>
      <div class="result-total"><span>총 시간</span><b>${formatTime(data.totalTime)}</b></div>
      <ul class="result-laps">${laps}</ul>
      <div class="result-stats">
        <span>드리프트 부스트 <b>${data.driftBoosts}</b></span>
        <span>순간 부스터 <b>${data.instantBoosts}</b></span>
        <span>벽 충돌 <b>${data.wallHits}</b></span>
      </div>
      <button class="btn result-retry" type="button">다시 하기</button>
      <p class="result-hint">Enter 또는 Space</p>
    `;
    parent.appendChild(this.el);
    const btn = this.el.querySelector('.result-retry') as HTMLButtonElement;
    btn.addEventListener('click', onRetry);
    btn.focus();
  }

  dispose(): void {
    this.el.remove();
  }
}
