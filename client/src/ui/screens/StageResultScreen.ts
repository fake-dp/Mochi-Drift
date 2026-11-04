import type { CharacterDef } from '@shared/data/characters';
import type { StageDef } from '@shared/data/stages';
import type { RaceSummaryData } from '../../game/Race';
import type { StageRecord } from '../../save/SaveData';
import { formatRank, formatTime } from '../format';
import { Screen, starsHtml } from './Screen';

export interface StageResultInfo {
  stage: StageDef | null;
  summary: RaceSummaryData;
  stars: number;
  record: StageRecord | null;
  unlocked: CharacterDef | null;
  /** 다음 스테이지가 있고 열렸으면 */
  nextStageId: number | null;
  /** 타임어택 결과 */
  timeAttack?: { newRecord: boolean; bestTime: number } | null;
}

export interface StageResultHandlers {
  onRetry: () => void;
  onNext: () => void;
  onExit: () => void;
}

/** 스테이지(또는 빠른 레이스) 결과: 별·기록·해금·순위표 */
export class StageResultScreen extends Screen {
  constructor(parent: HTMLElement, info: StageResultInfo, h: StageResultHandlers) {
    super(parent, 'result-screen');
    const { summary: r, stage } = info;
    const best = r.lapTimes.length ? Math.min(...r.lapTimes) : null;
    const laps = r.lapTimes.map((t, i) => `<li class="${t === best ? 'best' : ''}"><span>${i + 1}랩</span><b>${formatTime(t)}</b></li>`).join('');
    const standings = `<ol class="result-standings">${r.standings
      .map((s) => `<li class="${s.isPlayer ? 'me' : ''}"><span>${s.rank}</span><span>${s.name}</span><span>${s.time === null ? '주행 중' : formatTime(s.time)}</span></li>`)
      .join('')}</ol>`;
    const starRow = stage
      ? `<div class="result-stars">${starsHtml(info.stars)}<div class="result-star-cond">
          <span class="${r.rank >= 1 ? 'ok' : ''}">완주</span>
          <span class="${r.rank <= 3 ? 'ok' : ''}">3위 이내</span>
          <span class="${info.stars === 3 ? 'ok' : ''}">1위 + ${stage.star3Text}</span>
        </div></div>`
      : '';
    const unlock = info.unlocked ? `<div class="result-unlock">새 친구 해금! <b>${info.unlocked.name}</b> (${info.unlocked.motif})</div>` : '';
    const ta = info.timeAttack
      ? `<div class="result-unlock ${info.timeAttack.newRecord ? '' : 'muted'}">${info.timeAttack.newRecord ? '신기록!' : '베스트'} ${formatTime(info.timeAttack.bestTime)}${info.timeAttack.newRecord ? ' · 고스트 저장' : ''}</div>`
      : '';
    const confetti = r.rank === 1 ? `<div class="confetti">${Array.from({ length: 24 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>` : '';
    const recordLine = info.record ? `<p class="result-record">최고 기록 ${info.record.bestRank}위 · ${formatTime(info.record.bestTime)} · 플레이 ${info.record.plays}회</p>` : '';
    this.el.innerHTML = `
      ${confetti}
      <div class="panel result result-stage">
        <p class="result-kicker">${stage ? `스테이지 ${stage.id} · ` : ''}${info.timeAttack ? '타임어택 · ' : ''}${r.trackName} · ${r.characterName}</p>
        <h1 class="title">${r.rank === 1 ? '1등!' : '완주!'}</h1>
        <div class="result-rank">${formatRank(r.rank)}<span>/ ${r.total}</span></div>
        ${info.timeAttack ? '' : starRow}
        ${unlock}
        ${ta}
        <div class="result-total"><span>총 시간</span><b>${formatTime(r.totalTime)}</b></div>
        <ul class="result-laps">${laps}</ul>
        ${standings}
        ${recordLine}
        <div class="result-stats">
          <span>드리프트 부스트 <b>${r.stats.driftBoosts}</b></span>
          <span>순간 부스터 <b>${r.stats.instantBoosts}</b></span>
          <span>아이템 <b>${r.stats.itemsUsed}</b></span>
          <span>피격 <b>${r.stats.hitsTaken}</b></span>
          <span>벽 충돌 <b>${r.stats.wallHits}</b></span>
        </div>
        <div class="result-buttons">
          <button class="btn secondary result-retry" type="button">다시 하기</button>
          ${info.nextStageId ? '<button class="btn result-next" type="button">다음 스테이지</button>' : ''}
          <button class="btn secondary result-exit" type="button">${stage ? '스테이지 선택' : '메뉴로'}</button>
        </div>
      </div>
    `;
    this.on('.result-retry', h.onRetry);
    this.on('.result-exit', h.onExit);
    if (info.nextStageId) {
      this.on('.result-next', h.onNext);
      this.q<HTMLButtonElement>('.result-next').focus();
    } else {
      this.q<HTMLButtonElement>('.result-retry').focus();
    }
  }
}
