import { CHARACTERS, type CharacterId } from '@shared/data/characters';
import type { KartSkin, SkinId } from '@shared/data/skins';
import { Screen } from './Screen';
import { portraitHtml } from '../characterPortraits';

export interface SkinChoice {
  skin: KartSkin;
  unlocked: boolean;
}

const STAT_LABELS: Array<[keyof (typeof CHARACTERS)[number]['stats'], string]> = [
  ['speed', '속도'],
  ['accel', '가속'],
  ['handling', '핸들링'],
  ['weight', '무게'],
  ['luck', '아이템운'],
];

export class CharacterSelectScreen extends Screen {
  private selected: CharacterId;
  private selectedSkin: SkinId;

  constructor(
    parent: HTMLElement,
    unlocked: readonly CharacterId[],
    initial: CharacterId,
    skins: { skins: SkinChoice[]; selected: SkinId },
    onConfirm: (id: CharacterId, skinId: SkinId) => void,
    onBack: () => void,
  ) {
    super(parent, 'character-screen');
    this.selected = unlocked.includes(initial) ? initial : (unlocked[0] ?? 'kong');
    this.selectedSkin = skins.selected;
    const cards = CHARACTERS.map((c) => {
      const locked = !unlocked.includes(c.id);
      const bars = STAT_LABELS.map(
        ([key, label]) => `<div class="stat"><span>${label}</span><i style="--v:${c.stats[key]}"></i></div>`,
      ).join('');
      return `
        <button class="char-card ${locked ? 'locked' : ''}" type="button" data-id="${c.id}" ${locked ? 'disabled' : ''}>
          ${portraitHtml(c.id, 72)}
          <b class="char-name">${c.name}</b>
          <span class="char-motif">${c.motif}</span>
          <div class="char-stats">${bars}</div>
          ${locked ? '<span class="char-lock">잠김</span>' : ''}
        </button>`;
    }).join('');
    this.el.innerHTML = `
      <div class="screen-head"><button class="link back" type="button">← 뒤로</button><h2>캐릭터 선택</h2><span></span></div>
      <div class="char-grid">${cards}</div>
      <div class="skin-row">
        <span class="skin-label">카트 스킨</span>
        ${skins.skins
          .map(
            ({ skin, unlocked: u }) =>
              `<button class="skin-chip ${u ? '' : 'locked'}" type="button" data-skin="${skin.id}" ${u ? '' : 'disabled'} title="${skin.description}">
                <i class="skin-swatch" style="--body:${skin.body ?? 'linear-gradient(135deg,#fff7f0,#ff8aa6)'};--accent:${skin.accent}"><b class="${skin.stripe ? 'stripe' : ''}"></b></i>
                <span>${skin.name}</span>${u ? '' : `<small>${skin.description}</small>`}
              </button>`,
          )
          .join('')}
      </div>
      <div class="screen-foot"><button class="btn confirm" type="button">이 친구로 달리기</button></div>
    `;
    this.el.querySelectorAll<HTMLButtonElement>('.skin-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.selectedSkin = chip.dataset.skin as SkinId;
        this.highlight();
      });
    });
    this.el.querySelectorAll<HTMLButtonElement>('.char-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.selected = card.dataset.id as CharacterId;
        this.highlight();
      });
      card.addEventListener('dblclick', () => onConfirm(this.selected, this.selectedSkin));
    });
    this.on('.confirm', () => onConfirm(this.selected, this.selectedSkin));
    this.on('.back', onBack);
    this.highlight();
  }

  private highlight(): void {
    this.el.querySelectorAll<HTMLButtonElement>('.char-card').forEach((card) => {
      card.classList.toggle('selected', card.dataset.id === this.selected);
    });
    this.el.querySelectorAll<HTMLButtonElement>('.skin-chip').forEach((chip) => {
      chip.classList.toggle('selected', chip.dataset.skin === this.selectedSkin);
    });
  }
}
