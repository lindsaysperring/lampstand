// Small fixed light palette — warm paper/ink with a lampstand gold accent.
export const colors = {
  background: '#F8F5EF',
  surface: '#FFFFFF',
  surfaceMuted: '#F1ECE3',
  border: '#E3DBCC',
  text: '#2B2620',
  muted: '#7A7166',
  accent: '#8A5A2B',
  accentSoft: '#F1E2CF',
  onAccent: '#FFFFFF',
  complete: '#2F7D4F',
  completeSoft: '#E2F1E7',
  partial: '#A86400',
  partialSoft: '#FBEFD9',
  none: '#B4AA9B',
  danger: '#B3261E',
  dangerSoft: '#FBE6E4',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
} as const;
