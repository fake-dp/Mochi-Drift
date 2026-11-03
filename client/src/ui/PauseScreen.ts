/** 일시정지 오버레이 */
export class PauseScreen {
  private readonly el: HTMLDivElement;

  constructor(parent: HTMLElement, onResume: () => void, onRestart: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'panel panel-center pause';
    this.el.innerHTML = `
      <h1 class="title">일시정지</h1>
      <p class="subtitle">Esc 로 계속하기</p>
      <div class="pause-buttons">
        <button class="btn pause-resume" type="button">계속하기</button>
        <button class="btn secondary pause-restart" type="button">다시 시작</button>
      </div>
    `;
    parent.appendChild(this.el);
    (this.el.querySelector('.pause-resume') as HTMLButtonElement).addEventListener('click', onResume);
    (this.el.querySelector('.pause-restart') as HTMLButtonElement).addEventListener('click', onRestart);
  }

  dispose(): void {
    this.el.remove();
  }
}
