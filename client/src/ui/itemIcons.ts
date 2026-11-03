import type { ItemId } from '@shared/data/items';

/** 아이템 아이콘: 이모지 대신 간단한 인라인 SVG (기획서 §9) */
export const ITEM_ICONS: Record<ItemId, string> = {
  'cry-bomb':
    '<svg viewBox="0 0 40 40"><path d="M20 5 C 20 5, 8 18, 8 25 a12 12 0 0 0 24 0 C 32 18, 20 5, 20 5 Z" fill="#7fd4ff"/><circle cx="16" cy="25" r="2" fill="#2d2330"/><circle cx="24" cy="25" r="2" fill="#2d2330"/><path d="M15 31 q5 -3 10 0" stroke="#2d2330" stroke-width="2" fill="none"/></svg>',
  'snack-lure':
    '<svg viewBox="0 0 40 40"><ellipse cx="20" cy="22" rx="14" ry="10" fill="#fff7f0" stroke="#e8d8cc" stroke-width="2"/><circle cx="15" cy="21" r="1.8" fill="#2d2330"/><circle cx="25" cy="21" r="1.8" fill="#2d2330"/><circle cx="12" cy="25" r="2" fill="#ff9fb6"/><circle cx="28" cy="25" r="2" fill="#ff9fb6"/></svg>',
  'bubble-shield':
    '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="14" fill="#b9f0ff" fill-opacity="0.6" stroke="#6fc9e8" stroke-width="2"/><path d="M12 14 q3 -5 9 -5" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>',
  'courage-boost':
    '<svg viewBox="0 0 40 40"><path d="M20 4 C 26 12, 32 16, 32 25 a12 12 0 0 1 -24 0 c0 -6 4 -9 6 -13 c0 5 3 7 6 7 c0 -4 -1 -8 0 -15 Z" fill="#ffa94d"/><path d="M20 20 c3 3 5 5 5 8 a5 5 0 0 1 -10 0 c0 -3 2 -5 5 -8 Z" fill="#fff1b8"/></svg>',
  blanket: '<svg viewBox="0 0 40 40"><rect x="6" y="12" width="28" height="18" rx="6" fill="#f3c98b"/></svg>',
  hug: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="12" fill="#ff9fb6"/></svg>',
  'nap-cloud': '<svg viewBox="0 0 40 40"><ellipse cx="20" cy="22" rx="14" ry="8" fill="#c9c3e6"/></svg>',
  'friend-call': '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="12" fill="#9fd39a"/></svg>',
};
