import { Fonts } from '@/constants/Typography';

export const colors = {
  background: '#081233',
  backgroundDeep: '#050B22',
  surface: '#131F4A',
  surfaceElevated: '#1C2B63',
  glass: 'rgba(28, 43, 99, 0.72)',
  border: 'rgba(255, 255, 255, 0.16)',
  text: '#F5F7FF',
  textSecondary: '#A6B2D9',
  accent: '#3F7BFF',
  accentSky: '#63B3FF',
  success: '#34D399',
  danger: '#FF6B7A',
  accentSoft: '#263F9E',
  successSoft: '#17614A',
} as const;

export type CardTone = 'blue' | 'purple' | 'green' | 'coral' | 'amber' | 'teal' | 'indigo';

export const cardGradients: Record<CardTone, readonly [string, string]> = {
  blue: ['#3348B5', '#1A2A6E'],
  purple: ['#6B3FA0', '#2E1E62'],
  green: ['#2F7A4A', '#183F36'],
  coral: ['#A2454A', '#4F2135'],
  amber: ['#6E5A3A', '#332B1F'],
  teal: ['#1F6C7A', '#12304F'],
  indigo: ['#3F4FBF', '#201C5C'],
};

export const cardTones: CardTone[] = ['blue', 'purple', 'green', 'coral', 'amber', 'teal', 'indigo'];

export function toneFor(text: string): CardTone {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return cardTones[h % cardTones.length];
}

export const radius = { card: 22, button: 999, pill: 999 } as const;
export const space = 16;
export { Fonts };
