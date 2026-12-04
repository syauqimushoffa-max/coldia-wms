import { apiGet, apiPost } from '@/lib/api';
import { parseAddress } from '@/lib/addressUtils';
import type { PalletSlot, Location, TransferReceivedLabel } from '@/types';

export function generateToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let token = '';
  for (let i = 0; i < 6; i++) {
    token += chars[Math.floor(Math.random() * chars.length)];
  }
  return token;
}

export function generateTransferCode(): string {
  const now = new Date();
  const date = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `TRF-${date}-${rand}`;
}

export function isCentralWarehouse(location: Location | null | undefined): boolean {
  if (!location) return false;
  const code = (location.code ?? '').trim().toUpperCase();
  const name = (location.name ?? '').trim().toLowerCase();
  return code === 'JBG' || name.includes('jombang');
}

export interface LevelRange {
  min: number | null;
  max: number | null;
  label: string;
}

// ── Aturan penempatan palet berdasarkan berat per karton, supaya sistem
// tidak asal pilih level rak — karton berat ditaruh di level bawah (aman
// diangkat/ditumpuk, mengurangi risiko rak jebol/karton pecah kalau
// ditumpuk di atas), karton ringan boleh naik ke level atas:
//   ≤ 5 kg        → level 4 ke atas
//   > 5 – < 10 kg → level 3-4
//   ≥ 10 kg       → level 1–3
// Kalau berat produk tidak diketahui (master belum lengkap), kembalikan
// null supaya pemanggil tahu untuk tidak membatasi level (fallback bebas). ──
export function levelRangeForWeight(weightKg: number | null | undefined): LevelRange | null {
  if (weightKg == null || !Number.isFinite(weightKg) || weightKg <= 0) return null;
  if (weightKg >= 10) return { min: 1, max: 3, label: 'Level 1–2 (karton berat, ≥10kg)' };
  if (weightKg > 5) return { min: 3, max: 4, label: 'Level 3 (karton sedang, 5–10kg)' };
  return { min: 4, max: null, label: 'Level 4 ke atas (karton ringan, ≤5kg)' };
}

// ── Ambil level dari sebuah alamat slot berdasarkan format alamat chamber,
// dipakai untuk mengecek apakah alamat yang diketik manual oleh user masih
// sesuai rentang level yang direkomendasikan untuk berat produk tsb. ──
export function getAddressLevel(
  address: string,
  addressFormat: string | null | undefined,
): number | null {
  if (!address || !addressFormat) return null;
  const parsed = parseAddress(address, addressFormat);
  const level = parseInt(parsed.level ?? '', 10);
  return Number.isFinite(level) ? level : null;
}

export function isLevelWithinRange(level: number | null, range: LevelRange | null): boolean {
  if (level == null || !range) return true; // tidak bisa/tidak perlu divalidasi → anggap ok
  if (range.min != null && level < range.min) return false;
  if (range.max != null && level > range.max) return false;
  return true;
}

export async function recommendSlots(
  chamberToId: string,
  itemCount: number,
  excludeAddresses: string[] = [],
  levelRange?: LevelRange | null,
): Promise<string[]> {
  // ── Ambil buffer lebih banyak dari kebutuhan supaya masih ada cukup slot
  // kosong tersisa setelah alamat yang sudah terpakai (excludeAddresses) di
  // grup produk lain pada penerimaan/token yang sama disaring keluar. ──
  const excludeSet = new Set(excludeAddresses.map((a) => a.trim().toUpperCase()).filter(Boolean));
  const slots = await apiGet<PalletSlot[]>(
    `/api/pallet-slots?chamber_id=${chamberToId}&limit=${(itemCount + excludeSet.size) * 2 + 10}`,
  );

  const emptySlots = (slots ?? [])
    .filter((s) => !s.is_occupied && (s.item_count ?? 0) === 0)
    .filter((s) => !excludeSet.has((s.address ?? '').trim().toUpperCase()))
    // ── Batasi ke level yang sesuai berat karton produk (kalau diketahui),
    // supaya sistem tidak asal pilih lokasi — karton berat tidak disarankan
    // ke level tinggi dan sebaliknya. ──
    .filter((s) => !levelRange || isLevelWithinRange(s.level, levelRange))
    .slice(0, itemCount)
    .map((s) => s.address);

  return emptySlots;
}

export async function confirmTransferOut(transferId: string): Promise<void> {
  await apiPost('/api/warehouse-transfers/confirm-out', { transfer_id: transferId });
}

// ── Ambil ulang daftar label barang hasil penerimaan transfer yang SUDAH
// berstatus "received" — dipakai untuk cetak ulang label dari Riwayat
// Penerimaan kalau printer error/macet saat cetak pertama kali. ──
export async function getReceiptLabels(transferId: string): Promise<TransferReceivedLabel[]> {
  const data = await apiGet<TransferReceivedLabel[]>('/api/warehouse-transfers/receipt-labels', {
    transfer_id: transferId,
  });
  return data ?? [];
}

export async function confirmTransferIn(
  transferId: string,
  itemsWithAllocations: Array<{
    id: string;
    chamber_to_id: string;
    /** Override pemilik barang dari penerima (opsional). NULL = ikut
     *  pemilik bawaan baris transfer → inventory asal → pemilik default. */
    owner_id?: string | null;

    allocations: Array<{ address_to: string; qty: number }>;
    // Temuan ketidaksesuaian barang diterima vs. surat jalan (opsional):
    // 'wrong_item' | 'qty_short' | 'qty_over' | 'qty_zero' | 'other'.
    discrepancy_type?: string | null;
    discrepancy_notes?: string | null;
  }>,
  receivingNotes?: string,
): Promise<{ labels: TransferReceivedLabel[] }> {
  const result = await apiPost('/api/warehouse-transfers/confirm-in', {
    transfer_id: transferId,
    items: itemsWithAllocations,
    receiving_notes: receivingNotes || null,
  });
  return { labels: (result?.labels ?? []) as TransferReceivedLabel[] };
}
