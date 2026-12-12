import type { Tone } from './companionAdvice';

export type CompanionPrefs = {
  enabled: boolean;
  speech: boolean;
  role: 'auto' | 'female' | 'male';
  tone: Tone;
  nickname: string;
  instructions: string;
  size: number;
  interval: number;
  ai: boolean;
  shareSummary: boolean;
};

export const tones = { gentle: '温柔', strict: '严格', tease: '嘴硬心软', warm: '恋人陪伴' };
export const defaults: CompanionPrefs = {
  enabled: true, speech: true, role: 'auto', tone: 'tease', nickname: '', instructions: '',
  size: 136, interval: 120, ai: false, shareSummary: false,
};
export type Position = { x: number; y: number; folded: boolean };
const clamp = (v: number) => Math.min(1, Math.max(0, v));
export function loadPosition(): Position {
  try {
    const { x, y, folded } = JSON.parse(localStorage.getItem('zz:companion:position') || '{}');
    if (Number.isFinite(x) && Number.isFinite(y)) return { x: clamp(x), y: clamp(y), folded: folded === true };
  } catch { /* Position is optional. */ }
  return { x: .64, y: .76, folded: false };
}

export function loadCompanion(): CompanionPrefs {
  let s: Partial<CompanionPrefs>;
  try { s = JSON.parse(localStorage.getItem('zz:companion:v1') || '{}') || {}; }
  catch { return defaults; }
  return {
    enabled: s.enabled !== false, speech: s.speech !== false,
    role: s.role === 'female' || s.role === 'male' ? s.role : 'auto',
    tone: s.tone && Object.hasOwn(tones, s.tone) ? s.tone : defaults.tone,
    nickname: typeof s.nickname === 'string' ? s.nickname.slice(0, 40) : '',
    instructions: typeof s.instructions === 'string' ? s.instructions.slice(0, 1500) : '',
    size: s.size && [104, 136, 174].includes(s.size) ? s.size : defaults.size,
    interval: s.interval !== undefined && [0, 30, 120, 360].includes(s.interval) ? s.interval : defaults.interval,
    ai: s.ai === true, shareSummary: s.shareSummary === true,
  };
}

export function saveCompanion(value: CompanionPrefs) {
  localStorage.setItem('zz:companion:v1', JSON.stringify(value));
  window.dispatchEvent(new Event('zz:companion-change'));
}

export function movePartner(x: number, y: number, width: number, height: number, release: boolean): Position {
  const side = x < width / 2 ? 0 : 1;
  const folded = release && (x < -12 || x > width + 12);
  return { x: folded ? side : clamp(x / Math.max(1, width)), y: clamp(y / Math.max(1, height)), folded };
}

export function canNudge(now: Date, interval: number, last: number) {
  return interval > 0 && now.getHours() >= 8 && now.getHours() < 22 &&
    (!last || last > now.getTime() || now.getTime() - last >= interval * 60000);
}
