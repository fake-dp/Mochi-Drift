import { Screen } from './Screen';

export class TitleScreen extends Screen {
  constructor(parent: HTMLElement, onStart: () => void) {
    super(parent, 'title-screen');
    this.el.innerHTML = `
      <div class="title-block">
        <p class="title-kicker">작고 말랑한 친구들의 드리프트 레이싱</p>
        <h1 class="logo">Mochi<span>Drift</span></h1>
        <button class="btn title-start" type="button">시작하기</button>
        <p class="title-hint">Enter 또는 클릭</p>
      </div>
    `;
    this.on('.title-start', onStart);
    this.q<HTMLButtonElement>('.title-start').focus();
  }
}
