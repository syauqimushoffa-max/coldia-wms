export type FontCategory = 'Sans' | 'Serif' | 'Display' | 'Mono';

export interface FontOption {
  id: string;
  label: string;
  stack: string;
  category: FontCategory;
}

export const DEFAULT_FONT = 'Montserrat';

export const FONT_OPTIONS: FontOption[] = [
  { id: 'Fraunces', label: 'Fraunces', stack: "'Fraunces', ui-serif, Georgia, serif", category: 'Serif' },
  // Sans
  { id: 'Inter', label: 'Inter', stack: "'Inter', sans-serif", category: 'Sans' },
  { id: 'Manrope', label: 'Manrope', stack: "'Manrope', sans-serif", category: 'Sans' },
  { id: 'DM Sans', label: 'DM Sans', stack: "'DM Sans', sans-serif", category: 'Sans' },
  { id: 'Source Sans 3', label: 'Source Sans 3', stack: "'Source Sans 3', sans-serif", category: 'Sans' },
  { id: 'Nunito', label: 'Nunito', stack: "'Nunito', sans-serif", category: 'Sans' },
  { id: 'Rubik', label: 'Rubik', stack: "'Rubik', sans-serif", category: 'Sans' },
  { id: 'Public Sans', label: 'Public Sans', stack: "'Public Sans', sans-serif", category: 'Sans' },
  { id: 'Open Sans', label: 'Open Sans', stack: "'Open Sans', sans-serif", category: 'Sans' },
  { id: 'Lato', label: 'Lato', stack: "'Lato', sans-serif", category: 'Sans' },
  { id: 'Work Sans', label: 'Work Sans', stack: "'Work Sans', sans-serif", category: 'Sans' },
  // Serif
  { id: 'Playfair Display', label: 'Playfair Display', stack: "'Playfair Display', serif", category: 'Serif' },
  { id: 'Merriweather', label: 'Merriweather', stack: "'Merriweather', serif", category: 'Serif' },
  { id: 'Lora', label: 'Lora', stack: "'Lora', serif", category: 'Serif' },
  { id: 'Source Serif 4', label: 'Source Serif 4', stack: "'Source Serif 4', serif", category: 'Serif' },
  { id: 'Spectral', label: 'Spectral', stack: "'Spectral', serif", category: 'Serif' },
  { id: 'Libre Baskerville', label: 'Libre Baskerville', stack: "'Libre Baskerville', serif", category: 'Serif' },
  { id: 'Cormorant Garamond', label: 'Cormorant Garamond', stack: "'Cormorant Garamond', serif", category: 'Serif' },
  // Display
  { id: 'Oswald', label: 'Oswald', stack: "'Oswald', sans-serif", category: 'Display' },
  { id: 'Montserrat', label: 'Montserrat (Default)', stack: "'Montserrat', sans-serif", category: 'Display' },
  { id: 'Poppins', label: 'Poppins', stack: "'Poppins', sans-serif", category: 'Display' },
  { id: 'Bebas Neue', label: 'Bebas Neue', stack: "'Bebas Neue', sans-serif", category: 'Display' },
  // Mono
  { id: 'JetBrains Mono', label: 'JetBrains Mono', stack: "'JetBrains Mono', monospace", category: 'Mono' },
  { id: 'IBM Plex Mono', label: 'IBM Plex Mono', stack: "'IBM Plex Mono', monospace", category: 'Mono' },
  { id: 'Fira Code', label: 'Fira Code', stack: "'Fira Code', monospace", category: 'Mono' },
];

export function getFontById(id?: string | null): FontOption {
  return FONT_OPTIONS.find((f) => f.id === id) ?? FONT_OPTIONS[0];
}

export function fontToCssStack(family?: string | null): string {
  return getFontById(family).stack;
}

export function applyUserFont(family?: string | null) {
  if (typeof document === 'undefined') return;
  const css = fontToCssStack(family ?? DEFAULT_FONT);
  document.documentElement.style.setProperty('--user-font', css);
  // Untuk antialiasing kondisional: font yang lebih terang butuh grayscale quality halus
  document.documentElement.dataset.font = family ?? DEFAULT_FONT;
}

const FONT_WEIGHTS: Record<FontCategory, string> = {
  Sans: 'wght@400..800',
  Serif: 'wght@400..800',
  Display: 'wght@400..800',
  Mono: 'wght@400..700',
};

export const GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?' +
  FONT_OPTIONS.map((f) => {
    if (f.id === 'Fraunces') {
      return 'Fraunces:opsz,wght@9..144,400..800';
    }
    if (f.id === 'Source Serif 4') {
      return 'Source+Serif+4:opsz,wght@8..60,400..800';
    }
    if (f.id === 'Bebas Neue') {
      return 'Bebas+Neue';
    }
    return `${f.id.replace(/ /g, '+')}:${FONT_WEIGHTS[f.category]}`;
  }).join('&') +
  '&display=swap';
