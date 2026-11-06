import { CHARACTERS, type CharacterId } from '@shared/data/characters';

/**
 * 캐릭터 초상 (UI): 3D 모델과 같은 모티브를 인라인 SVG 로 표현한다 (기획서 §9: 이모지 대신 캐릭터 얼굴 아이콘).
 * 100×100 좌표계. 얼굴은 중앙 타원, 모티브 파츠를 앞뒤로 덧붙인다.
 */
const INK = '#2d2330';
const PINK = '#ff9fb6';

function face(color: string, rx = 34, ry = 30, cy = 54): string {
  return `<ellipse cx="50" cy="${cy}" rx="${rx}" ry="${ry}" fill="${color}"/>`;
}

function eyes(dx = 12, y = 52, r = 4): string {
  return `<circle cx="${50 - dx}" cy="${y}" r="${r}" fill="${INK}"/><circle cx="${50 + dx}" cy="${y}" r="${r}" fill="${INK}"/>`;
}

function blush(y = 62): string {
  return `<ellipse cx="29" cy="${y}" rx="6" ry="3.5" fill="${PINK}"/><ellipse cx="71" cy="${y}" rx="6" ry="3.5" fill="${PINK}"/>`;
}

function mouth(y = 64): string {
  return `<path d="M45 ${y} q5 4 10 0" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
}

const DRAW: Record<CharacterId, (c: string) => string> = {
  kong: (c) =>
    `${face(c, 36, 29, 56)}${eyes()}${blush()}${mouth()}` +
    `<g transform="translate(66 26)">${[0, 72, 144, 216, 288].map((a) => `<ellipse cx="0" cy="-6" rx="3.2" ry="5" fill="${PINK}" transform="rotate(${a})"/>`).join('')}<circle r="2.4" fill="#ffd166"/></g>`,
  bori: (c) =>
    `<circle cx="24" cy="30" r="10" fill="${c}"/><circle cx="76" cy="30" r="10" fill="${c}"/><circle cx="24" cy="30" r="5" fill="${PINK}"/><circle cx="76" cy="30" r="5" fill="${PINK}"/>` +
    `${face(c, 36, 30, 56)}<ellipse cx="22" cy="62" rx="11" ry="9" fill="#fbe3bf"/><ellipse cx="78" cy="62" rx="11" ry="9" fill="#fbe3bf"/>${eyes(11, 52)}${mouth(63)}`,
  mongsil: (c) =>
    `${[
      [50, 24, 15],
      [30, 30, 12],
      [70, 30, 12],
      [18, 48, 11],
      [82, 48, 11],
      [22, 68, 10],
      [78, 68, 10],
    ]
      .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fbfcff"/>`)
      .join('')}${face(c, 30, 27, 56)}${eyes(11, 54)}${blush(64)}${mouth(66)}` +
    `<ellipse cx="18" cy="56" rx="6" ry="3" fill="#b9bfd6"/><ellipse cx="82" cy="56" rx="6" ry="3" fill="#b9bfd6"/>`,
  todo: (c) =>
    `<ellipse cx="78" cy="66" rx="14" ry="20" fill="${c}" opacity="0.9"/><ellipse cx="78" cy="62" rx="6" ry="12" fill="#e8c9a8"/>` +
    `<path d="M26 44 l-6 -16 l14 8 Z" fill="${c}"/><path d="M74 44 l6 -16 l-14 8 Z" fill="${c}"/>` +
    `${face(c, 34, 29, 56)}<path d="M16 40 q34 -26 68 0 q-6 6 -34 6 q-28 0 -34 -6 Z" fill="#7a4e2d"/><rect x="52" y="12" width="4" height="12" rx="2" fill="#7a4e2d"/>${eyes()}${blush()}${mouth()}`,
  bbojjak: (c) =>
    `<ellipse cx="18" cy="60" rx="6" ry="14" fill="#5c7a9c"/><ellipse cx="82" cy="60" rx="6" ry="14" fill="#5c7a9c"/>` +
    `${face(c, 34, 31, 56)}<ellipse cx="50" cy="66" rx="20" ry="16" fill="#fffdf7"/>${eyes(10, 48, 4)}` +
    `<path d="M44 58 l6 8 l6 -8 Z" fill="#ffa94d"/><ellipse cx="40" cy="86" rx="8" ry="3" fill="#ffa94d"/><ellipse cx="60" cy="86" rx="8" ry="3" fill="#ffa94d"/>`,
  nurung: (c) =>
    `<path d="M22 46 l-2 -22 l18 12 Z" fill="${c}"/><path d="M78 46 l2 -22 l-18 12 Z" fill="${c}"/><path d="M24 40 l-1 -10 l8 6 Z" fill="${PINK}"/><path d="M76 40 l1 -10 l-8 6 Z" fill="${PINK}"/>` +
    `${face(c, 35, 29, 56)}<path d="M38 32 q12 -4 24 0" stroke="#9c7a3c" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M30 38 q6 -3 12 0 M58 38 q6 -3 12 0" stroke="#9c7a3c" stroke-width="3.5" fill="none" stroke-linecap="round"/>` +
    `${eyes(12, 52)}${blush()}<path d="M44 63 q6 5 12 0" stroke="${INK}" stroke-width="2.4" fill="none"/>` +
    `<path d="M10 58 h16 M10 64 h16 M74 58 h16 M74 64 h16" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`,
  kkomul: (c) =>
    `<circle cx="84" cy="70" r="12" fill="#86c483"/><circle cx="70" cy="68" r="15" fill="${c}"/>` +
    `<path d="M40 32 q-4 -14 -10 -18 M60 32 q4 -14 10 -18" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="30" cy="14" r="4" fill="${PINK}"/><circle cx="70" cy="14" r="4" fill="${PINK}"/>` +
    `${face(c, 33, 30, 58)}${eyes(11, 54)}${blush(64)}${mouth(66)}`,
  bangul: (c) =>
    `<circle cx="34" cy="30" r="12" fill="${c}"/><circle cx="66" cy="30" r="12" fill="${c}"/><circle cx="34" cy="30" r="8" fill="#fffdf7"/><circle cx="66" cy="30" r="8" fill="#fffdf7"/><circle cx="35" cy="31" r="4" fill="${INK}"/><circle cx="65" cy="31" r="4" fill="${INK}"/>` +
    `<path d="M50 6 q8 10 0 18 q-8 -8 0 -18 Z" fill="#7fd4ff"/>` +
    `${face(c, 36, 27, 58)}${blush(64)}<path d="M36 64 q14 10 28 0" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
};

export function portraitHtml(id: CharacterId, size = 56): string {
  const c = CHARACTERS.find((x) => x.id === id);
  const color = c?.color ?? '#fff';
  const draw = DRAW[id];
  return `<span class="portrait" style="--size:${size}px"><svg viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">${draw ? draw(color) : face(color)}</svg></span>`;
}
