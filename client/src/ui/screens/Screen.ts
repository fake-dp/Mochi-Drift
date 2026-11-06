/** 전체 화면 DOM 패널의 공통 뼈대 */
export abstract class Screen {
  readonly el: HTMLDivElement;

  constructor(parent: HTMLElement, className: string) {
    this.el = document.createElement('div');
    this.el.className = `screen ${className}`;
    parent.appendChild(this.el);
  }

  protected q<T extends HTMLElement = HTMLElement>(sel: string): T {
    const el = this.el.querySelector(sel);
    if (!el) throw new Error(`화면 요소를 찾을 수 없음: ${sel}`);
    return el as T;
  }

  protected on(sel: string, handler: () => void): void {
    this.q(sel).addEventListener('click', handler);
  }

  dispose(): void {
    this.el.remove();
  }
}

/** 별 아이콘 (SVG, 이모지 대신) */
export function starSvg(filled: boolean): string {
  return `<svg class="star ${filled ? 'on' : ''}" viewBox="0 0 24 24"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z"/></svg>`;
}

export function starsHtml(count: number, max = 3): string {
  let s = '';
  for (let i = 0; i < max; i++) s += starSvg(i < count);
  return `<span class="stars">${s}</span>`;
}

/** 캐릭터 얼굴 (CSS 도형) */
export function faceHtml(color: string, size = 56): string {
  return `<span class="face" style="--face:${color};--size:${size}px"><i class="eye l"></i><i class="eye r"></i><i class="blush l"></i><i class="blush r"></i></span>`;
}
