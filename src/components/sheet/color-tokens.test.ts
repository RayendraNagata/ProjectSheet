import { describe, expect, it } from 'vitest';
import { COLOR_TOKENS } from '@/lib/sheet/types';
import {
  COLOR_TOKEN_CLASSES,
  GANTT_ALERT_STROKE_CLASSES,
  getColorTokenClasses,
  getFormatColorClasses,
  GRID_ALERT_CLASSES,
  KANBAN_ALERT_DATE_CLASSES,
} from './color-tokens';

// Official Tailwind v4 palette sRGB hex values for WCAG 2.1 contrast checks (NFR-6).
const TAILWIND_V4_HEX: Record<string, string> = {
  white: '#ffffff',
  'neutral-50': '#fafafa',
  'neutral-100': '#f5f5f5',
  'neutral-200': '#e5e5e5',
  'neutral-700': '#404040',
  'neutral-800': '#262626',
  'sky-50': '#f0f9ff',
  'sky-100': '#e0f2fe',
  'red-50': '#fef2f2',
  'red-100': '#ffe2e2',
  'red-700': '#c10007',
  'red-800': '#9f0712',
  'orange-50': '#fff7ed',
  'orange-100': '#ffedd4',
  'orange-900': '#7e2a0c',
  'amber-50': '#fffbeb',
  'amber-100': '#fef3c6',
  'amber-700': '#bb4d00',
  'amber-800': '#973c00',
  'amber-900': '#7b3306',
  'green-50': '#f0fdf4',
  'green-100': '#dcfce7',
  'green-700': '#008236',
  'green-800': '#016630',
  'teal-50': '#f0fdfa',
  'teal-100': '#cbfbf1',
  'teal-800': '#005f5a',
  'blue-50': '#eff6ff',
  'blue-100': '#dbeafe',
  'blue-800': '#193cb8',
  'indigo-50': '#eef2ff',
  'indigo-100': '#e0e7ff',
  'indigo-800': '#372aac',
  'purple-50': '#faf5ff',
  'purple-100': '#f3e8ff',
  'purple-800': '#6e11b0',
  'pink-50': '#fdf2f8',
  'pink-100': '#fce7f3',
  'pink-800': '#a3004c',
};

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((idx) => {
    const srgb = parseInt(hex.slice(idx, idx + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(fgToken: string, bgToken: string): number {
  const fgHex = TAILWIND_V4_HEX[fgToken];
  const bgHex = TAILWIND_V4_HEX[bgToken];
  if (!fgHex || !bgHex) {
    throw new Error(`Missing hex entry for "${fgToken}" or "${bgToken}".`);
  }
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractColorClass(classList: string, prefix: 'bg-' | 'text-'): string {
  const match = classList
    .split(/\s+/)
    .find((cls) => cls.startsWith(prefix) && !cls.includes(':'));
  if (!match) {
    throw new Error(`Missing "${prefix}" class in "${classList}".`);
  }
  return match.slice(prefix.length);
}

describe('color-tokens', () => {
  it('maps every ColorToken to non-empty badge, dot, and format classes', () => {
    for (const token of COLOR_TOKENS) {
      const classes = COLOR_TOKEN_CLASSES[token];
      expect(classes).toBeDefined();
      expect(classes.badge.trim().length).toBeGreaterThan(0);
      expect(classes.dot.trim().length).toBeGreaterThan(0);
      expect(classes.format.bg.trim().length).toBeGreaterThan(0);
      expect(classes.format.bgHover.trim().length).toBeGreaterThan(0);
      expect(classes.format.bgGroupHover.trim().length).toBeGreaterThan(0);
      expect(classes.format.text.trim().length).toBeGreaterThan(0);
      expect(getColorTokenClasses(token)).toBe(classes);
      expect(getFormatColorClasses(token)).toBe(classes.format);
    }
    expect(Object.keys(COLOR_TOKEN_CLASSES).sort()).toEqual([...COLOR_TOKENS].sort());
  });

  it('defines static non-empty alert classes for Grid, Gantt, and Kanban', () => {
    for (const alert of ['OVERDUE', 'DUE_SOON', 'COMPLETE'] as const) {
      expect(GRID_ALERT_CLASSES[alert].stripe.trim().length).toBeGreaterThan(0);
      expect(GRID_ALERT_CLASSES[alert].icon.trim().length).toBeGreaterThan(0);
      expect(GRID_ALERT_CLASSES[alert].dateText.trim().length).toBeGreaterThan(0);
      expect(GANTT_ALERT_STROKE_CLASSES[alert].trim().length).toBeGreaterThan(0);
      expect(KANBAN_ALERT_DATE_CLASSES[alert].trim().length).toBeGreaterThan(0);
    }
  });

  it('meets WCAG AA contrast for all badge, format, and alert combinations (NFR-6)', () => {
    for (const token of COLOR_TOKENS) {
      const classes = COLOR_TOKEN_CLASSES[token];
      const badgeFg = extractColorClass(classes.badge, 'text-');
      const badgeBg = extractColorClass(classes.badge, 'bg-');
      expect(contrastRatio(badgeFg, badgeBg)).toBeGreaterThanOrEqual(4.5);

      const fmtFg = extractColorClass(classes.format.text, 'text-');
      const fmtBg = extractColorClass(classes.format.bg, 'bg-');
      const fmtHoverBg = classes.format.bgHover.replace('hover:bg-', '');
      expect(contrastRatio(fmtFg, fmtBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(fmtFg, fmtHoverBg)).toBeGreaterThanOrEqual(4.5);
    }

    const rowBgs = ['white', 'neutral-50', 'sky-50', 'sky-100', 'red-50', 'amber-50', 'green-50'];
    for (const alert of ['OVERDUE', 'DUE_SOON', 'COMPLETE'] as const) {
      const gridText = extractColorClass(GRID_ALERT_CLASSES[alert].dateText, 'text-');
      const kanbanText = extractColorClass(KANBAN_ALERT_DATE_CLASSES[alert], 'text-');
      const iconColor = extractColorClass(GRID_ALERT_CLASSES[alert].icon, 'text-');

      for (const bg of rowBgs) {
        expect(contrastRatio(gridText, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(kanbanText, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(iconColor, bg)).toBeGreaterThanOrEqual(3.0);
      }
      // Icon UI contrast >= 3.0 even on strong tinted row hover backgrounds.
      expect(contrastRatio(iconColor, 'red-100')).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(iconColor, 'amber-100')).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(iconColor, 'green-100')).toBeGreaterThanOrEqual(3.0);
    }
  });
});
