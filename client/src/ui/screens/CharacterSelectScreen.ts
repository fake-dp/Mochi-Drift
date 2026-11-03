import { CHARACTERS, type CharacterId } from '@shared/data/characters';
import { Screen, faceHtml } from './Screen';

const STAT_LABELS: Array<[keyof (typeof CHARACTERS)[number]['stats'], string]> = [
  ['speed', '속도'],
  ['accel', '가속'],
  ['handling', '핸들링'],
  ['weight', '무게'],
  ['luck', '아이템운'],
];

export class CharacterSelectScreen extends Screen {
  private selected: CharacterId;

  constructor(parent: HTMLElement, unlocked: readonly CharacterId[], initial: CharacterId, onConfirm: (id: CharacterId) => void, onBack: () => void) {
    super(parent, 'character-screen');
    this.selected = unlocked.includes(initial) ? initial : (unlocked[0] ?? 'kong');
    const cards = CHARACTERS.map((c) => {
      const locked = !unlocked.includes(c.id);
      const bars = STAT_LABELS.map(
        ([key, label]) => `<div class="stat"><span>${label}</span><i style="--v:${c.stats[key]}"></i></div>`,
      ).join('');
      return `
        <button class="char-card ${locked ? 'locked' : ''}" type="button" data-id="${c.id}" ${locked ? 'disabled' : ''}>
          ${faceHtml(c.color)}
          <b class="char-name">${c.name}</b>
          <span class="char-motif">${c.motif}</span>
          <div class="char-stats">${bars}</div>
          ${locked ? '<span class="char-lock">잠김</span>' : ''}
        </button>`;
    }).join('');
    this.el.innerHTML = `
      <div class="screen-head"><button class="link back" type="button">← 뒤로</button><h2>캐릭터 선택</h2><span></span></div>
      <div class="char-grid">${cards}</div>
      <div class="screen-foot"><button class="btn confirm" type="button">이 친구로 달리기</button></div>
    `;
    this.el.querySelectorAll<HTMLButtonElement>('.char-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.selected = card.dataset.id as CharacterId;
        this.highlight();
      });
      card.addEventListener('dblclick', () => onConfirm(this.selected));
    });
    this.on('.confirm', () => onConfirm(this.selected));
    this.on('.back', onBack);
    this.highlight();
  }

  private highlight(): void {
    this.el.querySelectorAll<HTMLButtonElement>('.char-card').forEach((card) => {
      card.classList.toggle('selected', card.dataset.id === this.selected);
    });
  }
}
