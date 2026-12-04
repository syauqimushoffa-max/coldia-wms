import type { UnitConversion } from "@/types/index";

/**
 * Normalisasi nama produk untuk pencocokan (trim, lowercase, spasi rapat).
 * Dipakai sebagai fallback terakhir untuk resolve product_id dari baris
 * inventory legacy yang tidak punya product_id MAUPUN sku (cuma ada
 * product_name free-text) — pola yang sama dipakai di enrichment MPS.
 */
export function normalizeProductName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}


/**
 * Util konversi satuan berantai (mis. Karton -> Pack -> Pcs).
 *
 * Dipakai bareng di semua halaman (DO/Outbound, MPS, Inventory, dst) supaya
 * logika konversi cuma ada di satu tempat. Kalau data konversi untuk produk
 * tsb belum lengkap, semua fungsi di sini mengembalikan `null` (bukan 0),
 * supaya UI bisa membedakan "hasilnya nol" vs "datanya belum ada" — pola yang
 * sama dipakai di enrichment MPS/Quick Locate.
 */

export interface ConversionEdge {
  fromUnit: string;
  toUnit: string;
  factor: number;
}

/**
 * Bangun graph konversi dari baris unit_conversions (hasil GET /api/unit-conversions).
 * API sudah men-scope baris ke produk yang relevan (termasuk duplikat SKU-nya
 * dan baris default global) — di sini kita cukup percaya hasil itu, bukan
 * memfilter ulang secara ketat by product_id (baris duplikat produk yang sama
 * SKU-nya harus tetap dipakai, itu justru tujuannya).
 */
export function buildConversionGraph(
  rows: UnitConversion[],
  productId: string
): ConversionEdge[] {
  const byPair = new Map<string, ConversionEdge>();

  // Urutkan supaya default (product_id null) diproses dulu, baru baris milik
  // produk (termasuk duplikatnya) — baris produk akan menimpa default lewat
  // Map.set, dan baris exact product_id menimpa baris duplikat SKU-nya.
  const sorted = [...rows].sort((a, b) => {
    const rank = (r: UnitConversion) => (r.product_id === null ? 0 : r.product_id === productId ? 2 : 1);
    return rank(a) - rank(b);
  });

  for (const row of sorted) {
    const key = `${row.from_unit}->${row.to_unit}`;
    byPair.set(key, { fromUnit: row.from_unit, toUnit: row.to_unit, factor: row.factor });

    // Simpan juga arah sebaliknya (1 / factor) supaya konversi bisa dua arah.
    const reverseKey = `${row.to_unit}->${row.from_unit}`;
    if (!byPair.has(reverseKey) || row.product_id !== null) {
      byPair.set(reverseKey, { fromUnit: row.to_unit, toUnit: row.from_unit, factor: 1 / row.factor });
    }
  }

  return Array.from(byPair.values());
}

/**
 * Cari jalur konversi dari satu satuan ke satuan lain lewat BFS di atas graph,
 * lalu kalikan semua factor di sepanjang jalur. Mendukung chain berlevel
 * banyak (Karton -> Pack -> Pcs), bukan cuma 1 langkah.
 */
export function findConversionFactor(
  graph: ConversionEdge[],
  fromUnit: string,
  toUnit: string
): number | null {
  if (fromUnit === toUnit) return 1;

  const adjacency = new Map<string, ConversionEdge[]>();
  for (const edge of graph) {
    if (!adjacency.has(edge.fromUnit)) adjacency.set(edge.fromUnit, []);
    adjacency.get(edge.fromUnit)!.push(edge);
  }

  const visited = new Set<string>([fromUnit]);
  const queue: { unit: string; factor: number }[] = [{ unit: fromUnit, factor: 1 }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const edges = adjacency.get(current.unit) ?? [];
    for (const edge of edges) {
      if (visited.has(edge.toUnit)) continue;
      const nextFactor = current.factor * edge.factor;
      if (edge.toUnit === toUnit) return nextFactor;
      visited.add(edge.toUnit);
      queue.push({ unit: edge.toUnit, factor: nextFactor });
    }
  }

  return null; // tidak ada jalur konversi (data belum lengkap)
}

/**
 * Convert qty dari satu satuan ke satuan lain untuk sebuah produk.
 * Return null kalau jalur konversi tidak ditemukan (data belum lengkap),
 * bukan 0 — supaya UI tidak salah menampilkan "0" seolah itu hasil valid.
 */
export function convertQty(
  graph: ConversionEdge[],
  qty: number,
  fromUnit: string,
  toUnit: string
): number | null {
  const factor = findConversionFactor(graph, fromUnit, toUnit);
  if (factor === null) return null;
  return qty * factor;
}

/**
 * Daftar satuan yang tersedia untuk sebuah produk, urut dari terbesar ke
 * terkecil (mengikuti sort_order baris unit_conversions), dipakai untuk isi
 * dropdown pilihan satuan di form (DO, MPS, dst).
 */
/**
 * Daftar satuan yang tersedia untuk sebuah produk, urut dari terbesar ke
 * terkecil (mengikuti sort_order baris unit_conversions), dipakai untuk isi
 * dropdown pilihan satuan di form (DO, MPS, dst). rows di sini sudah di-scope
 * oleh API ke produk yang relevan (termasuk duplikat SKU-nya) — jadi semua
 * baris yang dikirim dianggap relevan, tidak difilter ulang di sini.
 */
export function getAvailableUnits(rows: UnitConversion[], productId: string, defaultUnit: string): string[] {
  const relevant = [...rows].sort((a, b) => a.sort_order - b.sort_order);

  const units = new Set<string>([defaultUnit]);
  for (const row of relevant) {
    units.add(row.from_unit);
    units.add(row.to_unit);
  }
  return Array.from(units);
}

/**
 * Cek apakah sebuah string satuan merujuk ke "Karton" (variasi penulisan yang
 * umum dipakai di data lama: CTN, Carton, dll). Dipakai di halaman yang belum
 * (atau tidak perlu) pakai unit_conversions penuh — cukup tahu qty itu sudah
 * dalam satuan carton atau bukan, untuk estimasi berat cepat.
 */
export function isCartonLikeUnit(unit: string | null | undefined): boolean {
  if (!unit) return false;
  const normalized = unit.trim().toLowerCase();
  return ["karton", "carton", "ctn", "krt"].includes(normalized);
}

/**
 * Estimasi berat total (kg) untuk sekumpulan baris { qty, unit, sku } memakai
 * peta berat_per_carton per SKU (product_key = sku lowercased & trimmed).
 * Baris dengan unit bukan carton, atau SKU tanpa berat_per_carton, dilewati
 * dan dihitung sebagai `incompleteCount` — supaya UI bisa menampilkan total
 * sebagai ESTIMASI PARSIAL, bukan angka final yang menyesatkan.
 */
export function estimateRowsWeightKg(
  rows: { qty: number; unit?: string | null; sku?: string | null }[],
  beratPerCartonBySku: Map<string, number>
): { totalKg: number; incompleteCount: number } {
  let totalKg = 0;
  let incompleteCount = 0;

  for (const row of rows) {
    const key = (row.sku || "").trim().toLowerCase();
    const berat = key ? beratPerCartonBySku.get(key) : undefined;
    if (!isCartonLikeUnit(row.unit) || berat === undefined) {
      incompleteCount++;
      continue;
    }
    totalKg += row.qty * berat;
  }

  return { totalKg, incompleteCount };
}

/**
 * Estimasi total berat (kg) untuk qty dalam satuan tertentu, berdasarkan
 * berat_per_carton di master produk. Return null kalau berat_per_carton
 * belum diisi atau qty tidak bisa dikonversi ke Karton.
 */
export function estimateWeightKg(
  graph: ConversionEdge[],
  qty: number,
  unit: string,
  beratPerCarton: number | null,
  cartonUnit: string = "Karton"
): number | null {
  if (beratPerCarton === null) return null;
  const qtyInCarton = convertQty(graph, qty, unit, cartonUnit);
  if (qtyInCarton === null) return null;
  return qtyInCarton * beratPerCarton;
}
