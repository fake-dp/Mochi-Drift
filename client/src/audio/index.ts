import { AudioEngine } from './AudioEngine';

/** 앱 전체가 공유하는 오디오 엔진 */
export const audio = new AudioEngine();
export type { Sfx } from './AudioEngine';
