export interface AccentPreset {
  hex: string;
  label: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { hex: '#D4AF37', label: 'Base Gold' },
  { hex: '#F2D272', label: 'Light Gold' },
  { hex: '#B8922B', label: 'Deep Gold' },
  { hex: '#A1A9B8', label: 'Blended Ash' }
];

export const DEFAULT_ACCENT_COLOR = '#D4AF37';

const LEGACY_PRESET_ACCENTS = new Set([
  '#c06cff',
  '#8a5cf5',
  '#b99aff',
  '#7c4dff',
  '#a077ff',
  '#22e3ff',
  '#2f6bff'
]);

/**
 * Migrates previously stored legacy purple (or v1 cyan/blue) preset accent values
 * to Base Gold (#D4AF37), while leaving any custom non-preset user color intact.
 */
export function migrateAccentColor(storedColor?: string | null): string {
  if (!storedColor || !storedColor.trim()) {
    return DEFAULT_ACCENT_COLOR;
  }
  const normalized = storedColor.trim().toLowerCase();
  if (LEGACY_PRESET_ACCENTS.has(normalized)) {
    return DEFAULT_ACCENT_COLOR;
  }
  return storedColor;
}
