import { STAGES, isStageUnlocked } from '@shared/data/stages';
import type { StageRecord } from '../../save/SaveData';
import { formatTime } from '../format';
import { Screen, starsHtml } from './Screen';

export interface TimeAttackInfo {
  timeAttack: Readonly<Record<number, { bestTime: number }>>;
  onTimeAttack: (stageId: number) => void;
}

export class StageSelectScreen extends Screen {
  constructor(parent: HTMLElement, records: Readonly<Record<number, StageRecord>>, onPick: (stageId: number) => void, onBack: () => void, ta?: TimeAttackInfo) {
    super(parent, 'stage-screen');
    const stars: Record<number, number> = {};
    for (const [k, v] of Object.entries(records)) stars[Number(k)] = v.stars;
    const cards = STAGES.map((s) => {
      const unlocked = isStageUnlocked(s.id, stars) && s.available;
      const rec = records[s.id];
      const state = !s.available ? '준비 중' : !unlocked ? '잠김' : '';
      return `
        <button class="stage-card ${unlocked ? '' : 'locked'}" type="button" data-id="${s.id}" ${unlocked ? '' : 'disabled'}>
          <span class="stage-num">${s.id}</span>
          <b class="stage-name">${s.name}</b>
          <span class="stage-meta">${s.laps}랩 · 봇 ${'★'.repeat(s.botDifficulty)}${'☆'.repeat(5 - s.botDifficulty)}</span>
          <span class="stage-gimmick">${s.gimmick}</span>
          ${starsHtml(rec?.stars ?? 0)}
          <span class="stage-record">${rec ? `최고 ${rec.bestRank}위 · ${formatTime(rec.bestTime)}` : '기록 없음'}</span>
          <span class="stage-star3">별 3: ${s.star3Text}</span>
          ${rec && rec.stars >= 1 && ta ? `<span class="stage-ta" data-ta="${s.id}" role="button">타임어택${ta.timeAttack[s.id] ? ` · 베스트 ${formatTime(ta.timeAttack[s.id]!.bestTime)}` : ''}</span>` : ''}
          ${state ? `<span class="stage-lock">${state}</span>` : ''}
        </button>`;
    }).join('');
    this.el.innerHTML = `
      <div class="screen-head"><button class="link back" type="button">← 뒤로</button><h2>1인 모드</h2><span class="screen-sub">별 ${Object.values(stars).reduce((a, b) => a + b, 0)}</span></div>
      <div class="stage-grid">${cards}</div>
    `;
    this.el.querySelectorAll<HTMLButtonElement>('.stage-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        const taEl = (e.target as HTMLElement).closest('.stage-ta') as HTMLElement | null;
        if (taEl && ta) {
          e.stopPropagation();
          ta.onTimeAttack(Number(taEl.dataset.ta));
          return;
        }
        onPick(Number(card.dataset.id));
      });
    });
    this.on('.back', onBack);
    const first = this.el.querySelector<HTMLButtonElement>('.stage-card:not(.locked)');
    first?.focus();
  }
}
