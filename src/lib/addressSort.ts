// Urutan alamat alami berdasarkan kolom tersembunyi `address_sort`
// (rack * 1e8 + plong * 1e5 + level * 1e3 + subOrdinal). Lihat
// drizzle-manual/add_address_sort.sql. Alamat teks tetap sebagai pengenal yang
// dicetak/dipindai — kolom ini hanya untuk pengurutan.
//
// Baris tanpa address_sort (slot_id NULL) dianggap paling akhir; tie-break
// dengan natural compare supaya deterministik.

export const ADDRESS_SORT_MAX = Number.MAX_SAFE_INTEGER;

export function addressSortValue(row: any): number {
  const raw = row?.address_sort ?? row?.addressSort;
  if (raw == null) return ADDRESS_SORT_MAX;
  const n = Number(raw);
  return Number.isFinite(n) ? n : ADDRESS_SORT_MAX;
}

export function compareByAddressSort(a: any, b: any): number {
  const diff = addressSortValue(a) - addressSortValue(b);
  if (diff !== 0) return diff;
  return String(a?.address ?? '').localeCompare(
    String(b?.address ?? ''),
    undefined,
    { numeric: true, sensitivity: 'base' },
  );
}

// Fallback tanpa kolom (mis. baris lama / data historis): natural compare.
export function compareAddressNatural(a: string | null | undefined, b: string | null | undefined): number {
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}
