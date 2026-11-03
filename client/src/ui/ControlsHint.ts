/** 화면 하단 조작 안내 (PC 키보드) */
export class ControlsHint {
  private readonly el: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'controls-hint';
    this.el.innerHTML = [
      '<span><b>↑/W</b> 가속</span>',
      '<span><b>↓/S</b> 브레이크</span>',
      '<span><b>←→/AD</b> 조향</span>',
      '<span><b>Shift/Space</b> 드리프트</span>',
      '<span><b>Ctrl/E</b> 아이템</span>',
      '<span><b>C</b> 뒤보기</span>',
      '<span><b>R</b> 되돌리기</span>',
    ].join('');
    parent.appendChild(this.el);
  }

  setVisible(v: boolean): void {
    this.el.style.display = v ? '' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}
