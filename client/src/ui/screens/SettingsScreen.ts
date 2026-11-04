import type { SaveState } from '../../save/SaveData';
import { Screen } from './Screen';

export type Settings = SaveState['settings'];

/** 설정: 자동 가속, 조향 보조, 화면 흔들림, 터치 좌우 반전 (기획서 §4 접근성) */
export class SettingsScreen extends Screen {
  constructor(parent: HTMLElement, settings: Settings, isTouch: boolean, onChange: (s: Settings) => void, onBack: () => void) {
    super(parent, 'settings-screen');
    const row = (key: keyof Settings, label: string, desc: string, hidden = false) =>
      hidden
        ? ''
        : `<label><span>${label}<small class="settings-desc">${desc}</small></span><input type="checkbox" data-key="${key}" ${settings[key] ? 'checked' : ''}></label>`;
    this.el.innerHTML = `
      <div class="panel dialog settings">
        <h1 class="title">설정</h1>
        <div class="settings-list">
          ${row('sound', '효과음', '엔진·드리프트·아이템 소리')}
          ${row('music', '배경 음악', '맵마다 다른 BGM')}
          ${row('autoAccelerate', '자동 가속', '가속을 누르지 않아도 달려요')}
          ${row('steerAssist', '조향 보조', '벽에 가까워지면 살짝 안쪽으로')}
          ${row('screenShake', '화면 흔들림', '충돌 시 카메라 흔들림')}
          ${row('mirrorTouch', '터치 좌우 반전', '스틱을 오른쪽, 버튼을 왼쪽에', !isTouch)}
        </div>
        <button class="btn back" type="button">돌아가기</button>
      </div>
    `;
    this.el.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.dataset.key as keyof Settings;
        onChange({ ...settings, [key]: input.checked });
        settings = { ...settings, [key]: input.checked };
      });
    });
    this.on('.back', onBack);
  }
}
