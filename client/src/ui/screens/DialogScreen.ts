import { Screen } from './Screen';

export interface DialogButton {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

/** 간단한 중앙 대화상자 (튜토리얼 안내·완료 등) */
export class DialogScreen extends Screen {
  constructor(parent: HTMLElement, title: string, body: string, buttons: DialogButton[]) {
    super(parent, 'dialog-screen');
    this.el.innerHTML = `
      <div class="panel panel-center dialog">
        <h1 class="title">${title}</h1>
        <p class="subtitle">${body}</p>
        <div class="dialog-buttons">${buttons.map((b, i) => `<button class="btn ${b.primary ? '' : 'secondary'}" type="button" data-i="${i}">${b.label}</button>`).join('')}</div>
      </div>
    `;
    this.el.querySelectorAll<HTMLButtonElement>('button[data-i]').forEach((btn) => {
      btn.addEventListener('click', () => buttons[Number(btn.dataset.i)]!.onClick());
    });
    const primary = buttons.findIndex((b) => b.primary);
    this.el.querySelector<HTMLButtonElement>(`button[data-i="${primary >= 0 ? primary : 0}"]`)?.focus();
  }
}
