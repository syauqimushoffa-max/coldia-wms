'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useMemo, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { apiGet, apiPatch, apiDelete } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import type { MpsRow, Category, Owner } from '@/types';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import * as XLSX from 'xlsx';
import LoadingState from '@/components/LoadingState';

const STATUS_OPTIONS = [
  { value: 'release', label: 'Release' },
  { value: 'hold', label: 'Hold' },
  { value: 'damage', label: 'Damage' },
  { value: 'all', label: 'Semua' },
];

const DAYS_OPTIONS = [7, 14, 30, 60, 90];

type SortKey =
  | 'category_name'
  | 'sku'
  | 'product_name'
  | 'stock_qty'
  | 'transfer_qty'
  | 'avg_daily_sales'
  | 'final_stock'
  | 'estimated_final_stock'
  | 'safe_life_days';

type SortDir = 'asc' | 'desc';

type InTransitItem = {
  transfer_id: string;
  transfer_code: string;
  from_location_name: string | null;
  to_location_name: string | null;
  confirmed_at: string | null;
  full_tol: boolean;
  notes: string | null;
  unit: string | null;
  qty_transfer: number;
};

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  return (
    <span className="inline-flex flex-col ml-1" style={{ fontSize: 7, lineHeight: 1 }}>
      <span
        style={{
          color: active && dir === 'asc' ? 'var(--text2)' : 'var(--text2)',
          opacity: active && dir === 'asc' ? 1 : 0.35,
        }}
      >
        ▲
      </span>
      <span
        style={{
          color: active && dir === 'desc' ? 'var(--text2)' : 'var(--text2)',
          opacity: active && dir === 'desc' ? 1 : 0.35,
        }}
      >
        ▼
      </span>
    </span>
  );
}

function ThSort<K extends string>({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
}: {
  label: string;
  sortKey: K;
  activeKey: K;
  dir: SortDir;
  onSort: (k: K) => void;
}) {
  return (
    <th
      className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap cursor-pointer select-none"
      style={{ color: activeKey === sortKey ? 'var(--accent2)' : 'var(--text2)' }}
      onClick={() => onSort(sortKey)}
    >
      {label}
      <SortIcon active={activeKey === sortKey} dir={dir} />
    </th>
  );
}

function safeLifeColor(days: number | null) {
  if (days === null)
    return { bg: 'rgba(148,163,184,.12)', br: 'rgba(148,163,184,.35)', tc: 'var(--dim)' };
  if (days <= 7)
    return { bg: 'rgba(255,92,53,.14)', br: 'rgba(255,92,53,.4)', tc: 'var(--accent2)' };
  if (days <= 14)
    return { bg: 'rgba(255,194,53,.14)', br: 'rgba(255,194,53,.4)', tc: 'var(--warn)' };
  if (days <= 30)
    return { bg: 'rgb(var(--accent-rgb) / .12)', br: 'rgb(var(--accent-rgb) / .35)', tc: 'var(--accent)' };
  return { bg: 'rgba(0,255,157,.12)', br: 'rgba(0,255,157,.3)', tc: 'var(--accent3)' };
}

export default function MpsPage() {
  const { activeLocation, chambers, loading: chamberLoading } = useChamber();

  const [rows, setRows] = useState<MpsRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  // Kosong = stok semua pemilik (PBS + titipan) dijumlahkan.
  const [ownerId, setOwnerId] = useState('');
  const [owners, setOwners] = useState<Owner[]>([]);
  const [status, setStatus] = useState('release');
  const [days, setDays] = useState(30);
  const [sortKey, setSortKey] = useState<SortKey>('safe_life_days');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [criticalDays, setCriticalDays] = useState(14);
  // Tampilkan proyeksi stok dalam Pack (isi per carton) sebagai info tambahan
  // di bawah angka Karton — hanya untuk produk yang isi_per_carton-nya sudah
  // diisi di Master Produk; produk lain tetap tampil normal dalam Karton.
  const [showPcs, setShowPcs] = useState(false);

  const [wipDraft, setWipDraft] = useState<Record<string, string>>({});

  const [inTransitRow, setInTransitRow] = useState<MpsRow | null>(null);
  const [inTransitDetail, setInTransitDetail] = useState<InTransitItem[]>([]);
  const [inTransitLoading, setInTransitLoading] = useState(false);

  async function openInTransitDetail(row: MpsRow) {
    if (!activeLocation || row.transfer_qty <= 0) return;
    setInTransitRow(row);
    setInTransitDetail([]);
    setInTransitLoading(true);
    try {
      const data = await apiGet<InTransitItem[]>('/api/mps/in-transit', {
        location_id: activeLocation.id,
        product_key: row.product_key,
        owner_id: ownerId || undefined,
      });
      setInTransitDetail(data || []);
    } catch {
      alert('Gagal memuat rincian barang dalam perjalanan, coba lagi.');
      setInTransitRow(null);
    } finally {
      setInTransitLoading(false);
    }
  }

  function closeInTransitDetail() {
    setInTransitRow(null);
    setInTransitDetail([]);
  }

  const chamberCount = useMemo(
    () => (activeLocation ? chambers.filter((c) => c.location_id === activeLocation.id).length : 0),
    [chambers, activeLocation],
  );

  const loadCategories = useCallback(async () => {
    try {
      const data = await apiGet<Category[]>('/api/categories');
      setCategories(data || []);
    } catch {
      // non-fatal
    }
  }, []);

  const loadMps = useCallback(async () => {
    if (!activeLocation) return;
    setLoading(true);
    try {
      const params: Record<string, string> = {
        location_id: activeLocation.id,
        days: String(days),
        status,
      };
      if (categoryId) params.category_id = categoryId;
      if (ownerId) params.owner_id = ownerId;
      if (search.trim()) params.search = search.trim();
      if (onlyCritical) {
        params.only_critical = 'true';
        params.critical_days = String(criticalDays);
      }
      const data = await apiGet<MpsRow[]>('/api/mps', params);
      setRows(data || []);
      setWipDraft({});
    } finally {
      setLoading(false);
    }
  }, [activeLocation, days, status, categoryId, ownerId, search, onlyCritical, criticalDays]);

  useEffect(() => {
    apiGet<Owner[]>('/api/owners')
      .then((rows) => setOwners(rows || []))
      .catch((err) => console.warn('Gagal memuat pemilik barang:', err));
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    if (activeLocation) loadMps();
  }, [activeLocation]); // filter lain dijalankan manual lewat tombol "Tampilkan"

  const sortedRows = useMemo(() => {
    const list = [...rows];
    const dir = sortDir === 'asc' ? 1 : -1;

    const compareText = (a: string | null, b: string | null) =>
      String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base' });

    const compareNumber = (a: number | null, b: number | null) => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return a - b;
    };

    list.sort((a, b) => {
      let result = 0;

      switch (sortKey) {
        case 'category_name':
          result = compareText(a.category_name, b.category_name);
          break;
        case 'sku':
          result = compareText(a.sku, b.sku);
          break;
        case 'product_name':
          result = compareText(a.product_name, b.product_name);
          break;
        case 'stock_qty':
          result = a.stock_qty - b.stock_qty;
          break;
        case 'transfer_qty':
          result = a.transfer_qty - b.transfer_qty;
          break;
        case 'avg_daily_sales':
          result = a.avg_daily_sales - b.avg_daily_sales;
          break;
        case 'final_stock':
          result = a.final_stock - b.final_stock;
          break;
        case 'estimated_final_stock':
          result =
            a.final_stock - a.avg_daily_sales_rounded - (b.final_stock - b.avg_daily_sales_rounded);
          break;
        case 'safe_life_days':
          result = compareNumber(a.safe_life_days, b.safe_life_days);
          break;
      }

      return result * dir;
    });

    return list;
  }, [rows, sortKey, sortDir]);

  function recompute(row: MpsRow, newWip: number): MpsRow {
    // Stok Akhir = Jumlah Stok + Pindah Gudang (in_transit) + WIP (tanpa
    // dikurangi rata-rata penjualan — lihat penjelasan di API /api/mps).
    const finalStock = row.stock_qty + row.transfer_qty + newWip;
    let safeLifeDays: number | null;
    if (row.avg_daily_sales_rounded <= 0) safeLifeDays = null;
    else safeLifeDays = finalStock <= 0 ? 0 : finalStock / row.avg_daily_sales_rounded;
    const isi = row.isi_per_carton;
    return {
      ...row,
      wip_qty: newWip,
      final_stock: Math.round(finalStock * 100) / 100,
      safe_life_days: safeLifeDays === null ? null : Math.round(safeLifeDays * 10) / 10,
      wip_qty_pcs: isi != null ? newWip * isi : null,
      final_stock_pcs: isi != null ? Math.round(finalStock * isi * 100) / 100 : null,
    };
  }

  async function saveWip(row: MpsRow, value: string) {
    if (!activeLocation) return;
    const parsed = Math.max(0, parseInt(value || '0') || 0);
    if (parsed === row.wip_qty) return;
    setSavingKey(row.product_key);
    try {
      await apiPatch('/api/mps', {
        location_id: activeLocation.id,
        product_key: row.product_key,
        product_name: row.product_name,
        sku: row.sku,
        wip_qty: parsed,
      });
      setRows((prev) =>
        prev.map((r) => (r.product_key === row.product_key ? recompute(r, parsed) : r)),
      );
    } catch {
      alert('Gagal menyimpan WIP, coba lagi.');
    } finally {
      setSavingKey(null);
    }
  }

  async function resetWip(row: MpsRow) {
    if (!activeLocation) return;
    if (row.wip_qty === 0) return;
    if (!confirm(`Reset WIP "${row.product_name}" ke 0?`)) return;
    setSavingKey(row.product_key);
    try {
      await apiDelete('/api/mps', {
        location_id: activeLocation.id,
        product_key: row.product_key,
      });
      setRows((prev) => prev.map((r) => (r.product_key === row.product_key ? recompute(r, 0) : r)));
      setWipDraft((prev) => ({ ...prev, [row.product_key]: '0' }));
    } catch {
      alert('Gagal reset WIP, coba lagi.');
    } finally {
      setSavingKey(null);
    }
  }

  async function resetAllWip() {
    if (!activeLocation) return;
    if (!confirm('Reset SEMUA WIP di lokasi ini ke 0? Tindakan ini tidak bisa dibatalkan.')) return;
    setLoading(true);
    try {
      await apiDelete('/api/mps', { location_id: activeLocation.id, reset_all: true });
      setRows((prev) => prev.map((r) => recompute(r, 0)));
      setWipDraft({});
    } catch {
      alert('Gagal reset semua WIP, coba lagi.');
    } finally {
      setLoading(false);
    }
  }

  function exportExcel() {
    if (!sortedRows.length) {
      alert('Tidak ada data');
      return;
    }
    const data = sortedRows.map((r, idx) => ({
      No: idx + 1,
      SKU: r.sku || '—',
      'Nama Produk': r.product_name,
      Kategori: r.category_name || '—',
      'Jumlah Stok': r.stock_qty,
      'Jumlah Stok (Pack)': r.stock_qty_pcs ?? '',
      'Pindah Gudang': r.transfer_qty,
      'Pindah Gudang (Pack)': r.transfer_qty_pcs ?? '',
      WIP: r.wip_qty,
      'Stok Akhir': r.final_stock,
      'Stok Akhir (Pack)': r.final_stock_pcs ?? '',
      'ADS (Average Daily Sales)': r.avg_daily_sales_rounded,
      'Estimasi Stok Akhir': Math.round((r.final_stock - r.avg_daily_sales_rounded) * 100) / 100,
      'Safe Life (hari)': r.safe_life_days === null ? '∞' : r.safe_life_days,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const keys = Object.keys(data[0] || {});
    ws['!cols'] = keys.map((k) => ({
      wch: Math.max(k.length, ...data.map((r) => String((r as any)[k] ?? '').length)) + 2,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'MPS');
    XLSX.writeFile(
      wb,
      `mps_${activeLocation?.code || 'lokasi'}_${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`,
    );
  }

  if (chamberLoading) {
    return <LoadingState fullScreen />;
  }

  if (!activeLocation) {
    return (
      <LoadingState />
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            MPS{' '}
            <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
              / Management Pre Schedule
            </span>
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {activeLocation.name} — mencakup {chamberCount} chamber
          </div>
        </div>
      </div>

      {/* Filter MPS */}
      <div className="mb-4 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] shadow-sm">
        <div className="border-b border-[var(--border)] bg-[var(--header)] px-4 py-2.5 text-xs font-bold uppercase tracking-widest text-[var(--text2)]">
          Filter MPS
        </div>

        <div className="p-4 space-y-4">
          {/* Grid Filter Input (Seimbang 6 Kolom di layar besar) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 items-start">
            {/* 1. Owner */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] mb-1">
                Owner
              </label>
              <select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                className="form-input w-full text-xs"
              >
                <option value="">Semua owner</option>
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} — {o.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. Kategori */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] mb-1">
                Kategori
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="form-input w-full text-xs"
              >
                <option value="">Semua kategori</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Status Stok */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] mb-1">
                Status Stok
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="form-input w-full text-xs"
              >
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            {/* 4. Periode ADS */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] mb-1">
                Periode ADS
              </label>
              <select
                value={days}
                onChange={(e) => setDays(parseInt(e.target.value))}
                className="form-input w-full text-xs"
              >
                {DAYS_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d} hari terakhir
                  </option>
                ))}
              </select>
            </div>

            {/* 5. Safe Life */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] mb-1">
                Batas Safe Life
              </label>
              <input
                type="number"
                min={0}
                value={criticalDays}
                onChange={(e) => setCriticalDays(parseInt(e.target.value) || 0)}
                className="form-input w-full text-xs"
              />
            </div>

            {/* 6. Cari SKU */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-widest text-[var(--dim)] mb-1">
                Cari SKU / Produk
              </label>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Semua produk..."
                className="form-input w-full text-xs"
              />
            </div>
          </div>

          {/* Footer Filter: Note & Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
            <div>
              {ownerId ? (
                <p className="text-[11px] text-[var(--dim)]">
                  ⚠️ WIP manual tidak ikut dihitung saat filter pemilik aktif.
                </p>
              ) : (
                <span />
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadMps}
                className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--dim)] transition-colors hover:bg-white/5 hover:text-[var(--text)]"
              >
                🔍 Search
              </button>
              <button
                type="button"
                onClick={exportExcel}
                className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--dim)] transition-colors hover:bg-white/5 hover:text-[var(--text)]"
              >
                📊 .xlsx
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Hasil */}
      <div
        className="rounded-lg overflow-hidden"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-3"
          style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Management Inventory Pre Schedule And Average Daily Sales
          </span>
          <span className="font-sans text-[11px]" style={{ color: 'var(--text2)' }}>
            {sortedRows.length} produk
          </span>
        </div>
        {loading ? (
          <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
            <LoadingState small />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{ background: 'var(--header)', borderBottom: '2px solid var(--border)' }}
                >
                  <ThSort
                    label="Kategori"
                    sortKey="category_name"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="SKU"
                    sortKey="sku"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="Nama Produk"
                    sortKey="product_name"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="Jumlah Stok"
                    sortKey="stock_qty"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="In Transit"
                    sortKey="transfer_qty"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="Stok Akhir"
                    sortKey="final_stock"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="ADS (Average Daily Sales)"
                    sortKey="avg_daily_sales"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="Estimasi Stok Akhir"
                    sortKey="estimated_final_stock"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                  <ThSort
                    label="Safe Life"
                    sortKey="safe_life_days"
                    activeKey={sortKey}
                    dir={sortDir}
                    onSort={(key) => {
                      if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                      else {
                        setSortKey(key);
                        setSortDir('asc');
                      }
                    }}
                  />
                </tr>
              </thead>
              <tbody>
                {sortedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-3 py-8 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      Tidak ada data sesuai filter
                    </td>
                  </tr>
                ) : (
                  sortedRows.map((r) => {
                    const sl = safeLifeColor(r.safe_life_days);
                    const draft = wipDraft[r.product_key];
                    return (
                      <tr
                        key={r.product_key}
                        style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                      >
                        <td className="px-3 py-2">
                          {r.category_name ? (
                            <span
                              className="px-1.5 py-0.5 rounded-full text-[11px] font-bold font-sans whitespace-nowrap"
                              style={{
                                background: (r.category_color || '#888') + '22',
                                border: `1px solid ${r.category_color || '#888'}66`,
                                color: r.category_color || '#888',
                              }}
                            >
                              {r.category_name}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--dim)' }}>—</span>
                          )}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--dim)' }}
                        >
                          {r.sku || '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-bold *:text-[11px] whitespace-nowrap"
                          title={r.product_name}
                        >
                          {r.product_name}
                        </td>

                        <td className="px-3 py-2 font-semibold text-center">
                          {r.stock_qty}
                          {showPcs && r.stock_qty_pcs !== null && (
                            <div
                              className="text-[11px] font-normal font-sans"
                              style={{ color: 'var(--dim)' }}
                            >
                              ≈ {r.stock_qty_pcs.toLocaleString('id-ID')} Pack
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center" title="klik untuk lihat rincian">
                          {r.transfer_qty > 0 ? (
                            <button
                              type="button"
                              onClick={() => openInTransitDetail(r)}
                              className="font-semibold text-center underline decoration-dotted underline-offset-2"
                              style={{ color: 'var(--accent)' }}
                            >
                              {r.transfer_qty}
                            </button>
                          ) : (
                            <span style={{ color: 'var(--dim)' }}>0</span>
                          )}
                          {showPcs && r.transfer_qty_pcs !== null && r.transfer_qty_pcs !== 0 && (
                            <div
                              className="text-[11px] font-semibold font-sans"
                              style={{ color: 'var(--dim)' }}
                            >
                              ≈ {r.transfer_qty_pcs.toLocaleString('id-ID')} Pack
                            </div>
                          )}
                        </td>
                        {/* <td className="px-3 py-2">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              value={draft !== undefined ? draft : r.wip_qty}
                              onChange={(e) =>
                                setWipDraft((prev) => ({
                                  ...prev,
                                  [r.product_key]: e.target.value,
                                }))
                              }
                              onBlur={(e) => saveWip(r, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                              }}
                              disabled={savingKey === r.product_key}
                              className="form-input w-20 font-sans"
                              title="Input manual — data WIP belum tersedia otomatis"
                            />
                            {r.wip_qty > 0 && (
                              <button
                                onClick={() => resetWip(r)}
                                disabled={savingKey === r.product_key}
                                title="Reset WIP ke 0"
                                className="text-[11px] px-1 py-0.5 rounded"
                                style={{ color: 'var(--dim)' }}
                              >
                                ↺
                              </button>
                            )}
                          </div>
                        </td> */}

                        <td className="px-3 py-2 font-semibold text-center">
                          {r.final_stock}
                          {showPcs && r.final_stock_pcs !== null && (
                            <div
                              className="text-[11px] font-normal font-sans text-center"
                              style={{ color: 'var(--dim)' }}
                            >
                              ≈ {r.final_stock_pcs.toLocaleString('id-ID')} Pack
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 font-semibold text-center">
                          {r.avg_daily_sales_rounded}
                        </td>
                        <td
                          className="px-3 py-2 font-semibold text-center"
                          style={{
                            color:
                              r.final_stock - r.avg_daily_sales_rounded < 0 ? '#ff5c5c' : undefined,
                          }}
                        >
                          {Math.round((r.final_stock - r.avg_daily_sales_rounded) * 100) / 100}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px] font-bold font-sans whitespace-nowrap"
                            style={{
                              background: sl.bg,
                              border: `1px solid ${sl.br}`,
                              color: sl.tc,
                            }}
                          >
                            {r.safe_life_days === null
                              ? '∞ (belum ada tren keluar)'
                              : `${r.safe_life_days} hari`}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Modal rincian "In Transit" ────────────────────────────────── */}
      {inTransitRow &&
        typeof window !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            style={{ background: 'rgba(0,0,0,.7)' }}
            onClick={closeInTransitDetail}
          >
            <div
              className="rounded-xl w-full max-w-2xl max-h-[85vh] overflow-y-auto"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="px-5 py-4 flex items-start justify-between gap-3"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div>
                  <div className="text-sm font-bold font-sans" style={{ color: 'var(--accent)' }}>
                    Rincian Dalam Perjalanan
                  </div>
                  <div className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
                    {inTransitRow.product_name}
                    {inTransitRow.sku ? ` · ${inTransitRow.sku}` : ''}
                  </div>
                </div>
                <button
                  onClick={closeInTransitDetail}
                  className="text-xs px-2 py-1 rounded flex-shrink-0"
                  style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                >
                  ✕
                </button>
              </div>

              <div className="p-4">
                {inTransitLoading ? (
                  <div className="p-8 text-center text-xs" style={{ color: 'var(--dim)' }}>
                    <LoadingState small />
                  </div>
                ) : inTransitDetail.length === 0 ? (
                  <div className="p-8 text-center text-xs" style={{ color: 'var(--dim)' }}>
                    Tidak ada rincian transfer yang ditemukan.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {inTransitDetail.map((it) => (
                      <div
                        key={it.transfer_id}
                        className="rounded-lg p-3"
                        style={{ background: 'var(--panel2)', border: '1px solid var(--border)' }}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span
                            className="text-xs font-bold font-sans"
                            style={{ color: 'var(--accent)' }}
                          >
                            {it.from_location_name || '—'} → {it.to_location_name || '—'}
                          </span>
                          <span className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
                            {it.qty_transfer} {it.unit || ''}
                          </span>
                        </div>
                        <div
                          className="text-[11px] mt-1 flex items-center gap-3 flex-wrap"
                          style={{ color: 'var(--dim)' }}
                        >
                          <span>No. Kode: {it.transfer_code}</span>
                          <span>
                            Berangkat:{' '}
                            {it.confirmed_at
                              ? format(new Date(it.confirmed_at), 'dd MMM yyyy, HH:mm', {
                                  locale: idLocale,
                                })
                              : '—'}
                          </span>
                          <span>Tipe Jalur: {it.full_tol ? 'Full Tol' : 'Normal'}</span>
                        </div>
                        {it.notes && (
                          <div className="text-[11px] mt-1" style={{ color: 'var(--dim)' }}>
                            Catatan: {it.notes}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
