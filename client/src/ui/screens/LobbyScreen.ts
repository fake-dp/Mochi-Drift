import { CHARACTERS } from '@shared/data/characters';
import { TRACKS } from '@shared/track';
import type { RaceRules } from '@shared/net/messages';
import type { NetPlayer } from '../../net/NetClient';
import { portraitHtml } from '../characterPortraits';
import { Screen } from './Screen';
import { escapeHtml } from './MultiplayerScreen';

export interface LobbyHandlers {
  onReady: (ready: boolean) => void;
  onConfig: (cfg: { trackId?: string; rules?: RaceRules; laps?: number }) => void;
  onFillBots: () => void;
  onClearBots: () => void;
  onStart: () => void;
  onLeave: () => void;
}

export interface LobbyInfo {
  code: string;
  myId: string;
  hostId: string;
  trackId: string;
  rules: RaceRules;
  laps: number;
  players: NetPlayer[];
  /** 레이스가 끝나고 돌아온 로비면 마지막 순위표 */
  lastStandings?: Array<{ name: string; rank: number; time: number | null; isMe: boolean }>;
}

/** 방 로비: 코드, 참가자, 방장 설정(트랙·규칙·랩·봇 채우기·시작), 준비 */
export class LobbyScreen extends Screen {
  private lastKey = '';

  constructor(
    parent: HTMLElement,
    private readonly h: LobbyHandlers,
  ) {
    super(parent, 'lobby-screen');
    this.el.innerHTML = '<div class="panel dialog lobby"></div>';
  }

  /** 상태가 바뀔 때마다 호출 (내용이 같으면 다시 그리지 않는다) */
  render(info: LobbyInfo): void {
    const key = JSON.stringify(info);
    if (key === this.lastKey) return;
    this.lastKey = key;
    const isHost = info.myId === info.hostId;
    const me = info.players.find((p) => p.id === info.myId);
    const humans = info.players.filter((p) => !p.isBot);
    const allReady = humans.every((p) => p.ready || p.id === info.hostId);
    const rows = info.players
      .map((p) => {
        const c = CHARACTERS.find((ch) => ch.id === p.characterId);
        const tags = [p.id === info.hostId ? '방장' : '', p.isBot ? '봇' : '', !p.connected ? '재접속 중' : '', p.ready && !p.isBot ? '준비' : ''].filter(Boolean);
        return `<li class="${p.id === info.myId ? 'me' : ''}">${c ? portraitHtml(c.id, 30) : ''}<span class="lobby-name">${escapeHtml(p.name)}</span><span class="lobby-char">${c?.name ?? ''}</span><span class="lobby-tags">${tags.map((t) => `<i>${t}</i>`).join('')}</span></li>`;
      })
      .join('');
    const trackOptions = Object.values(TRACKS)
      .map((t) => `<option value="${t.id}" ${t.id === info.trackId ? 'selected' : ''}>${t.name}</option>`)
      .join('');
    const standings = info.lastStandings
      ? `<ol class="result-standings lobby-standings">${info.lastStandings.map((s) => `<li class="${s.isMe ? 'me' : ''}"><span>${s.rank}</span><span>${escapeHtml(s.name)}</span><span>${s.time === null ? '미완주' : formatT(s.time)}</span></li>`).join('')}</ol>`
      : '';
    const panel = this.q('.lobby');
    panel.innerHTML = `
      <div class="lobby-head">
        <div><p class="result-kicker">방 코드</p><b class="lobby-code">${info.code || '빠른 매칭'}</b></div>
        <div class="lobby-count">${info.players.length} / 8</div>
      </div>
      <ul class="lobby-players">${rows}</ul>
      ${standings}
      <div class="lobby-config">
        <label>트랙 <select class="lobby-track" ${isHost ? '' : 'disabled'}>${trackOptions}</select></label>
        <label>규칙 <select class="lobby-rules" ${isHost ? '' : 'disabled'}><option value="items" ${info.rules === 'items' ? 'selected' : ''}>아이템전</option><option value="speed" ${info.rules === 'speed' ? 'selected' : ''}>스피드전</option></select></label>
        <label>랩 <select class="lobby-laps" ${isHost ? '' : 'disabled'}>${[1, 2, 3].map((n) => `<option value="${n}" ${n === info.laps ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="lobby-buttons">
        ${
          isHost
            ? `<button class="btn secondary lobby-bots" type="button">${info.players.some((p) => p.isBot) ? '봇 빼기' : '봇으로 채우기'}</button>
               <button class="btn lobby-start" type="button" ${allReady ? '' : 'disabled'}>시작!</button>`
            : `<button class="btn lobby-ready ${me?.ready ? 'secondary' : ''}" type="button">${me?.ready ? '준비 취소' : '준비 완료'}</button>
               <span class="lobby-wait">방장이 시작하면 출발해요</span>`
        }
        <button class="link lobby-leave" type="button">나가기</button>
      </div>
    `;
    const h = this.h;
    panel.querySelector('.lobby-track')?.addEventListener('change', (e) => h.onConfig({ trackId: (e.target as HTMLSelectElement).value }));
    panel.querySelector('.lobby-rules')?.addEventListener('change', (e) => h.onConfig({ rules: (e.target as HTMLSelectElement).value as RaceRules }));
    panel.querySelector('.lobby-laps')?.addEventListener('change', (e) => h.onConfig({ laps: Number((e.target as HTMLSelectElement).value) }));
    panel.querySelector('.lobby-bots')?.addEventListener('click', () => (info.players.some((p) => p.isBot) ? h.onClearBots() : h.onFillBots()));
    panel.querySelector('.lobby-start')?.addEventListener('click', h.onStart);
    panel.querySelector('.lobby-ready')?.addEventListener('click', () => h.onReady(!me?.ready));
    panel.querySelector('.lobby-leave')?.addEventListener('click', h.onLeave);
  }
}

function formatT(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const c = Math.floor((sec * 100) % 100);
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}
