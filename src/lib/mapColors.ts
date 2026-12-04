// Warna peta gudang yang bisa diatur user lewat "Show Menu" di halaman Peta
// Gudang. Disimpan per akun di profiles.map_colors (jsonb) — tersinkron lintas
// perangkat. Dipetakan ke UI dengan kunci camelCase; di sisi API respons di-
// snake_case dulu oleh toSnake, jadi normalizeMapColors menerima keduanya.
//
// Warna default dipilih supaya tidak saling bertabrakan:
//   - slot terisi: orange
//   - slot floor: ungu
//   - hasil pencarian: biru (dulu orange-on-orange, sulit dibedakan)
//   - terpilih: merah
//   - dot multi-item: kuning

export interface MapColors {
  occupied: string;
  occupiedBorder: string;
  emptyBorder: string;
  floorOcc: string;
  floorOccBorder: string;
  floorEmpty: string;
  floorEmptyBorder: string;
  corridor: string;
  corridorText: string;
  highlight: string;
  highlightBorder: string;
  selected: string;
  selectedBorder: string;
  multiItem: string;
}

export const DEFAULT_MAP_COLORS: MapColors = {
  occupied: '#f97316',
  occupiedBorder: '#ea580c',
  emptyBorder: '#8f8f96',
  floorOcc: '#7c3aed',
  floorOccBorder: '#a78bfa',
  floorEmpty: '#2e1065',
  floorEmptyBorder: '#7c3aed',
  corridor: '#1b5e20',
  corridorText: '#a8a8ad',
  highlight: '#3b82f6',
  highlightBorder: '#60a5fa',
  selected: '#dc2626',
  selectedBorder: '#f87171',
  multiItem: '#facc15',
};

export const MAP_COLOR_LABELS: Record<keyof MapColors, string> = {
  occupied: 'Slot Terisi',
  occupiedBorder: 'Slot Terisi (border)',
  emptyBorder: 'Slot Kosong (border)',
  floorOcc: 'Slot Floor Terisi',
  floorOccBorder: 'Slot Floor Terisi (border)',
  floorEmpty: 'Slot Floor Kosong',
  floorEmptyBorder: 'Slot Floor Kosong (border)',
  corridor: 'Koridor (latar)',
  corridorText: 'Koridor (teks)',
  highlight: 'Hasil Pencarian / Highlight',
  highlightBorder: 'Highlight (border)',
  selected: 'Slot Terpilih',
  selectedBorder: 'Slot Terpilih (border)',
  multiItem: 'Dot Multi-Item (>1 barang)',
};

export const MAP_COLOR_GROUPS: { title: string; keys: (keyof MapColors)[] }[] = [
  { title: 'Slot Rak', keys: ['occupied', 'occupiedBorder', 'emptyBorder'] },
  { title: 'Slot Floor', keys: ['floorOcc', 'floorOccBorder', 'floorEmpty', 'floorEmptyBorder'] },
  { title: 'Koridor', keys: ['corridor', 'corridorText'] },
  { title: 'Highlight & Terpilih', keys: ['highlight', 'highlightBorder', 'selected', 'selectedBorder'] },
  { title: 'Lainnya', keys: ['multiItem'] },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function toSnakeKey(camel: string): string {
  return camel.replace(/([A-Z])/g, '_$1').toLowerCase();
}

// Terima objek (camelCase atau snake_case — respons API di-snake_case oleh
// toSnake) dan kembalikan MapColors yang valid. Key yang tidak valid diabaikan;
// nilainya jatuh ke default.
export function normalizeMapColors(input: unknown): MapColors {
  const out = { ...DEFAULT_MAP_COLORS };
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_MAP_COLORS) as (keyof MapColors)[]) {
    const raw = src[key] ?? src[toSnakeKey(key)];
    if (typeof raw === 'string' && HEX_RE.test(raw)) out[key] = raw.toLowerCase();
  }
  return out;
}
