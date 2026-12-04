// Warna pemilik barang. Bila owners.color kosong, warna dipilih otomatis dari
// palet berdasarkan kode pemilik (stabil: kode yang sama = warna yang sama).
export const OWNER_PALETTE = [
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#10b981',
  '#ef4444',
  '#3b82f6',
  '#14b8a6',
  '#f97316',
  '#84cc16',
  '#06b6d4',
];

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && HEX_COLOR_RE.test(v);
}

export function resolveOwnerColor(code?: string | null, color?: string | null): string {
  if (isHexColor(color)) return color.toLowerCase();
  const s = (code || '').toUpperCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return OWNER_PALETTE[h % OWNER_PALETTE.length];
}
