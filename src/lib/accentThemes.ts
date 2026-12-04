// Palet aksen yang bisa dipilih user. Netral (bg/panel/border/teks) tidak
// berubah antar tema; hanya keluarga variabel --accent* yang berganti.
// Swatch menampilkan aksen mode gelap; di mode terang tiap tema memakai
// varian lebih gelap supaya kontras teks tetap >= WCAG AA 4.5:1.

export interface AccentTheme {
  id: string;
  label: string;
  description: string;
  swatch: string;
}

export const ACCENT_THEMES: AccentTheme[] = [
  { id: 'orange', label: 'Oranye Coldia', description: 'Bawaan, identitas utama WMS', swatch: '#fb923c' },
  { id: 'teal', label: 'Teal', description: 'Dingin dan segar, dekat dengan suasana cold storage', swatch: '#2dd4bf' },
  { id: 'blue', label: 'Biru', description: 'Tegas dan industrial', swatch: '#60a5fa' },
  { id: 'red', label: 'Merah', description: 'Waspada dan lugas', swatch: '#f87171' },
  { id: 'gold', label: 'Gold', description: 'Hangat dan berwibawa', swatch: '#fbbf24' },
  { id: 'cream', label: 'Cream', description: 'Lembut dan menenangkan', swatch: '#ecdcb9' },
  { id: 'pink', label: 'Pink', description: 'Ekspresif dan hangat', swatch: '#f472b6' },
  { id: 'burgundy', label: 'Burgundy', description: 'Dalam dan elegan', swatch: '#e0637c' },
  { id: 'purple', label: 'Deep Purple', description: 'Kreatif dan berani', swatch: '#c084fc' },
];

export const ACCENT_STORAGE_KEY = 'wms-accent';
export const ACCENT_CHANGE_EVENT = 'wms-accent-change';

export const DEFAULT_ACCENT = 'gold';

export function getStoredAccent(): string {
  try {
    return localStorage.getItem(ACCENT_STORAGE_KEY) || DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

export function applyAccent(id: string) {
  const valid = ACCENT_THEMES.some((t) => t.id === id) ? id : DEFAULT_ACCENT;
  document.documentElement.setAttribute('data-accent', valid);
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, valid);
  } catch {
    // private mode: preferensi tetap berlaku untuk sesi berjalan
  }
  window.dispatchEvent(new CustomEvent(ACCENT_CHANGE_EVENT, { detail: valid }));
}

// Script inline untuk <body> root layout: set data-accent SEBELUM paint agar
// tidak ada kedipan warna (FOUC). Hanya membaca localStorage, tidak menyentuh
// DOM lain. Harus sinkron dengan ACCENT_STORAGE_KEY di atas.
export const ACCENT_INIT_SCRIPT = `(function(){try{var a=localStorage.getItem('${ACCENT_STORAGE_KEY}');if(a){document.documentElement.setAttribute('data-accent',a);}}catch(e){}})();`;
