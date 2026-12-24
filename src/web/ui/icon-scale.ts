export const iconSizes = {
  xs: 12,
  sm: 14,
  nav: 16,
  md: 20,
  lg: 24,
  xl: 32,
  '2xl': 48,
} as const;

export type IconSize = keyof typeof iconSizes;

export const iconWeights = ['regular', 'bold'] as const;

export type IconWeight = (typeof iconWeights)[number];

export const defaultIconWeight: IconWeight = 'regular';
