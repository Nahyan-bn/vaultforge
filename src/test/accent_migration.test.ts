import { describe, it, expect } from 'vitest';
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT_COLOR,
  migrateAccentColor
} from '../utils/accentTheme';

describe('Settings Accent Color Migration', () => {
  it('exposes the 4 obsidian-ash-gold presets', () => {
    expect(ACCENT_PRESETS.map((p) => p.hex)).toEqual([
      '#D4AF37',
      '#F2D272',
      '#B8922B',
      '#A1A9B8'
    ]);
  });

  it('migrates all legacy purple (and v1) preset colors to #D4AF37 case-insensitively', () => {
    const legacyPresets = [
      '#c06cff',
      '#C06CFF',
      '#8a5cf5',
      '#b99aff',
      '#7c4dff',
      '#a077ff',
      '#22E3FF',
      '#2F6BFF',
      '',
      null,
      undefined
    ];

    for (const old of legacyPresets) {
      expect(migrateAccentColor(old)).toBe(DEFAULT_ACCENT_COLOR);
    }
  });

  it('preserves custom non-preset user accent colors untouched', () => {
    expect(migrateAccentColor('#22C55E')).toBe('#22C55E');
    expect(migrateAccentColor('#FF637E')).toBe('#FF637E');
    expect(migrateAccentColor('#14B8A6')).toBe('#14B8A6');
  });
});
