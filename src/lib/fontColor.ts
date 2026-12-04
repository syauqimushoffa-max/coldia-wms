// Preferensi warna font pengguna. Disimpan di akun (profiles.font_color) dan
// dicerminkan di localStorage agar berlaku sebelum profil selesai dimuat.

export interface FontColorOption {
  id: string;
  label: string;
  /** Warna hex mode gelap. */
  dark: string;
  /** Warna hex mode terang. */
  light: string;
}

export const FONT_COLOR_OPTIONS: FontColorOption[] = [
  { id: 'default',  label: 'Default',      dark: '#ededf0', light: '#1c1c20' },
  { id: 'warm',     label: 'Warm White',    dark: '#f5e6d3', light: '#3b2f1e' },
  { id: 'cool',     label: 'Cool Gray',     dark: '#cdd5de', light: '#2d3748' },
  { id: 'green',    label: 'Mint',          dark: '#a7f3d0', light: '#065f46' },
  { id: 'amber',    label: 'Amber',         dark: '#fde68a', light: '#78350f' },
  { id: 'blue',     label: 'Ice Blue',      dark: '#bfdbfe', light: '#1e3a5f' },
  { id: 'rose',     label: 'Rose',          dark: '#fecdd3', light: '#881337' },
  { id: 'lavender', label: 'Lavender',      dark: '#ddd6fe', light: '#4c1d95' },
];

export const FONT_COLOR_STORAGE_KEY = 'wms-font-color';
export const FONT_COLOR_CHANGE_EVENT = 'wms-font-color-change';

export const DEFAULT_FONT_COLOR = 'default';

export function getStoredFontColor(): string {
  try {
    return localStorage.getItem(FONT_COLOR_STORAGE_KEY) || DEFAULT_FONT_COLOR;
  } catch {
    return DEFAULT_FONT_COLOR;
  }
}

export function applyFontColor(id: string) {
  const option = FONT_COLOR_OPTIONS.find((o) => o.id === id);
  const valid = option ? id : DEFAULT_FONT_COLOR;
  const resolved = option ?? FONT_COLOR_OPTIONS[0];

  document.documentElement.setAttribute('data-font-color', valid);
  document.documentElement.style.setProperty('--user-text', resolved.dark);
  document.documentElement.style.setProperty('--user-text-light', resolved.light);

  try {
    localStorage.setItem(FONT_COLOR_STORAGE_KEY, valid);
  } catch {
    // private mode: preferensi tetap berlaku untuk sesi berjalan
  }
  window.dispatchEvent(new CustomEvent(FONT_COLOR_CHANGE_EVENT, { detail: valid }));
}

// Script inline untuk root layout: set warna font SEBELUM paint agar
// tidak ada kedipan warna (FOUC).
export const FONT_COLOR_INIT_SCRIPT = `(function(){try{var k='${FONT_COLOR_STORAGE_KEY}';var opts=${JSON.stringify(FONT_COLOR_OPTIONS.map((o) => ({ id: o.id, dark: o.dark, light: o.light })))};var id=localStorage.getItem(k)||'${DEFAULT_FONT_COLOR}';var o=opts.find(function(x){return x.id===id})||opts[0];document.documentElement.setAttribute('data-font-color',o.id);document.documentElement.style.setProperty('--user-text',o.dark);document.documentElement.style.setProperty('--user-text-light',o.light);}catch(e){}})();`;
