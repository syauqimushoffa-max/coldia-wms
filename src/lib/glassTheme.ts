// Preferensi tema kaca. Disimpan ke akun (profiles.glass_theme) dan
// dicerminkan di localStorage agar berlaku sebelum profil selesai dimuat.

export const GLASS_STORAGE_KEY = 'wms-glass-theme';
export const GLASS_CHANGE_EVENT = 'wms-glass-theme-change';

export function getStoredGlassTheme(): boolean {
  try {
    const raw = localStorage.getItem(GLASS_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function applyGlassTheme(enabled: boolean) {
  const root = document.documentElement;
  if (enabled) root.setAttribute('data-glass-theme', '1');
  else root.removeAttribute('data-glass-theme');
  try {
    localStorage.setItem(GLASS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // private mode: preferensi tetap berlaku untuk sesi berjalan
  }
  window.dispatchEvent(new CustomEvent(GLASS_CHANGE_EVENT, { detail: enabled }));
}

// Dipasang di root layout sebelum paint supaya tidak kedip saat reload.
export const GLASS_INIT_SCRIPT = `(function(){try{if(localStorage.getItem('${GLASS_STORAGE_KEY}')!=='0')document.documentElement.setAttribute('data-glass-theme','1');}catch(e){document.documentElement.setAttribute('data-glass-theme','1');}})();`;
