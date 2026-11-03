import { Screen } from './Screen';

export interface MenuHandlers {
  onTutorial: () => void;
  onSolo: () => void;
  onQuickRace: () => void;
  onMultiplayer: () => void;
  onSettings: () => void;
  onReset: () => void;
}

export class MenuScreen extends Screen {
  constructor(parent: HTMLElement, info: { totalStars: number; tutorialDone: boolean; saveUnavailable: boolean }, h: MenuHandlers) {
    super(parent, 'menu-screen');
    this.el.innerHTML = `
      <div class="menu-block">
        <h1 class="logo small">Mochi<span>Drift</span></h1>
        <p class="menu-stars">모은 별 <b>${info.totalStars}</b></p>
        <div class="menu-buttons">
          <button class="btn menu-solo" type="button">1인 모드</button>
          <button class="btn secondary menu-tutorial" type="button">튜토리얼${info.tutorialDone ? '' : ' (처음이라면 여기부터)'}</button>
          <button class="btn secondary menu-quick" type="button">빠른 레이스</button>
          <button class="btn secondary menu-multi" type="button">멀티플레이</button>
          <button class="btn secondary menu-settings" type="button">설정</button>
        </div>
        ${info.saveUnavailable ? '<p class="menu-warn">이 브라우저에서는 진행도를 저장할 수 없어요 (사생활 보호 모드?)</p>' : ''}
        <button class="link menu-reset" type="button">진행도 초기화</button>
      </div>
    `;
    this.on('.menu-solo', h.onSolo);
    this.on('.menu-tutorial', h.onTutorial);
    this.on('.menu-quick', h.onQuickRace);
    this.on('.menu-multi', h.onMultiplayer);
    this.on('.menu-settings', h.onSettings);
    this.on('.menu-reset', () => {
      if (window.confirm('저장된 진행도(별·해금)를 모두 지울까요?')) h.onReset();
    });
    this.q<HTMLButtonElement>('.menu-solo').focus();
  }
}
