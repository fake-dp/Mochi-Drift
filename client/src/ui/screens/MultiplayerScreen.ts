import { Screen } from './Screen';

export interface MultiplayerHandlers {
  onCreate: (name: string) => void;
  onJoin: (name: string, code: string) => void;
  onQuick: (name: string) => void;
  onBack: () => void;
}

/** 멀티플레이 입구: 닉네임 + 방 만들기 / 방 코드 입장 / 빠른 매칭 (기획서 §6.3) */
export class MultiplayerScreen extends Screen {
  constructor(parent: HTMLElement, initialName: string, serverUrl: string, h: MultiplayerHandlers) {
    super(parent, 'multi-screen');
    this.el.innerHTML = `
      <div class="panel dialog multi">
        <h1 class="title">멀티플레이</h1>
        <label class="field"><span>닉네임</span><input class="multi-name" maxlength="12" value="${escapeHtml(initialName)}" placeholder="이름"></label>
        <div class="multi-actions">
          <button class="btn multi-create" type="button">방 만들기</button>
          <button class="btn secondary multi-quick" type="button">빠른 매칭</button>
        </div>
        <div class="multi-join">
          <input class="multi-code" maxlength="4" placeholder="방 코드" autocapitalize="characters" spellcheck="false">
          <button class="btn secondary multi-join-btn" type="button">코드로 입장</button>
        </div>
        <p class="multi-status"></p>
        <p class="multi-server">서버 ${escapeHtml(serverUrl)}</p>
        <button class="link back" type="button">← 메뉴로</button>
      </div>
    `;
    const name = (): string => (this.q<HTMLInputElement>('.multi-name').value.trim() || '친구').slice(0, 12);
    this.on('.multi-create', () => h.onCreate(name()));
    this.on('.multi-quick', () => h.onQuick(name()));
    this.on('.multi-join-btn', () => h.onJoin(name(), this.q<HTMLInputElement>('.multi-code').value));
    this.q<HTMLInputElement>('.multi-code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') h.onJoin(name(), this.q<HTMLInputElement>('.multi-code').value);
    });
    this.on('.back', h.onBack);
    this.q<HTMLInputElement>('.multi-name').focus();
  }

  setStatus(text: string, error = false): void {
    const el = this.q('.multi-status');
    el.textContent = text;
    el.classList.toggle('error', error);
  }

  setBusy(busy: boolean): void {
    this.el.querySelectorAll<HTMLButtonElement>('.btn').forEach((b) => (b.disabled = busy));
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}
