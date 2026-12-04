// Preferensi latar pengguna: warna solid atau gambar/wallpaper.
// Nilai disimpan di CSS variable pada <html>, dipakai oleh body di globals.css.

export type BackgroundMode = 'color' | 'wallpaper';

export interface UserBackground {
  mode: BackgroundMode;
  /** Warna hex, dipakai saat mode = color. */
  color: string;
  /** Nilai CSS background-image lengkap, dipakai saat mode = wallpaper. */
  image: string;
}

export const BG_STORAGE_KEY = 'wms-background';
export const BG_CHANGE_EVENT = 'wms-background-change';

export const DEFAULT_BACKGROUND: UserBackground = {
  mode: 'wallpaper',
  color: '',
  image: 'url("https://4kwallpapers.com/images/walls/thumbs_3t/497.jpg")',
};

export function normalizeBackground(value: unknown): UserBackground | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<UserBackground>;
  if (v.mode !== 'color' && v.mode !== 'wallpaper') return null;
  return {
    mode: v.mode,
    color: typeof v.color === 'string' ? v.color : '',
    image: typeof v.image === 'string' ? v.image : DEFAULT_BACKGROUND.image,
  };
}

export function getStoredBackground(): UserBackground {
  try {
    const raw = localStorage.getItem(BG_STORAGE_KEY);
    if (!raw) return DEFAULT_BACKGROUND;
    const parsed = JSON.parse(raw) as Partial<UserBackground>;
    return {
      mode: parsed.mode === 'wallpaper' ? 'wallpaper' : 'color',
      color: typeof parsed.color === 'string' ? parsed.color : DEFAULT_BACKGROUND.color,
      image: typeof parsed.image === 'string' ? parsed.image : DEFAULT_BACKGROUND.image,
    };
  } catch {
    return DEFAULT_BACKGROUND;
  }
}

export function applyBackground(bg: UserBackground) {
  const root = document.documentElement;
  const body = document.body;
  if (bg.mode === 'color') {
    root.setAttribute('data-user-bg', 'color');
    if (bg.color) root.style.setProperty('--user-bg-color', bg.color);
    else root.style.removeProperty('--user-bg-color');
    root.style.removeProperty('--user-bg-image');
    // Inline di body menang atas background elemen pembungkus apa pun.
    body.style.backgroundColor = bg.color;
    body.style.backgroundImage = 'none';
  } else {
    root.setAttribute('data-user-bg', 'wallpaper');
    root.style.removeProperty('--user-bg-color');
    // Tolak karakter yang bisa memutus deklarasi CSS.
    const image = bg.image.includes('}') ? DEFAULT_BACKGROUND.image : bg.image;
    root.style.setProperty('--user-bg-image', image);
    body.style.backgroundColor = '';
    body.style.backgroundImage = image;
  }
  try {
    localStorage.setItem(BG_STORAGE_KEY, JSON.stringify(bg));
  } catch {
    // private mode: preferensi tetap berlaku untuk sesi berjalan
  }
  window.dispatchEvent(new CustomEvent(BG_CHANGE_EVENT, { detail: bg }));
}

// Dipakai di root layout sebelum paint supaya tidak kedip saat reload.
export const BG_INIT_SCRIPT = `(function(){try{var d=${JSON.stringify(DEFAULT_BACKGROUND)};var b=d;var raw=localStorage.getItem('${BG_STORAGE_KEY}');if(raw){var p=JSON.parse(raw);b={mode:p.mode==='wallpaper'?'wallpaper':'color',color:typeof p.color==='string'?p.color:d.color,image:typeof p.image==='string'?p.image:d.image};}var r=document.documentElement;var el=document.body;r.setAttribute('data-user-bg',b.mode);if(b.mode==='wallpaper'){if(b.image.indexOf('}')<0){r.style.setProperty('--user-bg-image',b.image);el.style.backgroundImage=b.image;el.style.backgroundColor='';}}else{if(b.color)r.style.setProperty('--user-bg-color',b.color);el.style.backgroundColor=b.color;el.style.backgroundImage='none';}}catch(e){}})();`;
