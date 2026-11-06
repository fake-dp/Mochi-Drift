import { TUTORIAL_STEPS, type TutorialStepDef } from '@shared/data/tutorial';

/** 튜토리얼 미션 패널 (상단 중앙): 단계·설명·진행도·건너뛰기 */
export class TutorialPanel {
  private readonly el: HTMLDivElement;
  private readonly title: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly dots: HTMLElement[] = [];
  private lastText = '';

  constructor(parent: HTMLElement, onSkip: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'tutorial-panel';
    this.el.innerHTML = `
      <div class="tutorial-dots">${TUTORIAL_STEPS.map(() => '<i></i>').join('')}</div>
      <b class="tutorial-title"></b>
      <p class="tutorial-hint"></p>
      <span class="tutorial-progress"></span>
      <button class="link tutorial-skip" type="button">튜토리얼 건너뛰기</button>
    `;
    parent.appendChild(this.el);
    this.title = this.el.querySelector('.tutorial-title') as HTMLElement;
    this.hint = this.el.querySelector('.tutorial-hint') as HTMLElement;
    this.progress = this.el.querySelector('.tutorial-progress') as HTMLElement;
    this.el.querySelectorAll('.tutorial-dots i').forEach((d) => this.dots.push(d as HTMLElement));
    (this.el.querySelector('.tutorial-skip') as HTMLButtonElement).addEventListener('click', onSkip);
  }

  setStep(index: number, step: TutorialStepDef): void {
    this.title.textContent = `${step.id} · ${step.title}`;
    this.hint.textContent = step.hint;
    this.dots.forEach((d, i) => {
      d.classList.toggle('done', i < index);
      d.classList.toggle('now', i === index);
    });
    this.el.classList.remove('success');
  }

  setProgress(done: number, goal: number): void {
    const text = goal > 1 ? `${done} / ${goal}` : done >= goal ? '완료' : '';
    if (text === this.lastText) return;
    this.lastText = text;
    this.progress.textContent = text;
  }

  flashSuccess(): void {
    this.el.classList.add('success');
    this.title.textContent = '성공!';
  }

  dispose(): void {
    this.el.remove();
  }
}
