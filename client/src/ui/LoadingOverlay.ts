/** 레이스 시작 전(Rapier·트랙 생성) 잠깐 보이는 로딩 표시. 0.25초 안에 끝나면 아예 보이지 않는다 */
export class LoadingOverlay {
  private readonly el: HTMLDivElement;
  private readonly label: HTMLElement;
  private timer: number | null = null;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'loading-overlay';
    this.el.innerHTML = '<div class="loading-box"><div class="loading-dots"><i></i><i></i><i></i></div><span class="loading-label"></span></div>';
    this.label = this.el.querySelector('.loading-label') as HTMLElement;
    parent.appendChild(this.el);
  }

  show(text: string): void {
    this.label.textContent = text;
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.el.classList.add('show');
    }, 250);
  }

  hide(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.el.classList.remove('show');
  }
}
