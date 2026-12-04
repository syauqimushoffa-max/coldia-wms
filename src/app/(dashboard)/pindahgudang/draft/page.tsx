'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { apiGet, apiPatch, apiDelete } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import { confirmTransferOut, isCentralWarehouse } from '@/lib/transferUtils';
import { addMonths, format, differenceInDays, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import type { Inventory, Location, Product, Chamber, WarehouseTransfer, Owner } from '@/types';
import LoadingState from '@/components/LoadingState';

// ── Helper tampilan tgl expired di hasil pencarian — disamakan dengan
// pencarian barang di halaman DO/Job Order ──
function getRemainingDays(expDate: string | null | undefined): number | null {
  if (!expDate) return null;
  try {
    return differenceInDays(parseISO(expDate), new Date());
  } catch (err) {
    console.error('Invalid exp_date format:', expDate, err);
    return null;
  }
}

function formatExpDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  try {
    return format(parseISO(dateStr), 'dd/MM/yy', { locale: idLocale });
  } catch (err) {
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return '—';
      return format(date, 'dd/MM/yy', { locale: idLocale });
    } catch (e) {
      return '—';
    }
  }
}

function getExpColor(remaining: number | null): string {
  if (remaining === null) return 'var(--dim)';
  if (remaining < 0) return 'var(--accent3)';
  if (remaining <= 30) return '#f97316';
  if (remaining <= 90) return 'var(--warn)';
  return 'var(--accent2)';
}

// ── Satu baris barang di draft — bisa berasal dari stok sistem (inventory_id
// terisi) atau Input Manual (inventory_id null, khusus gudang pusat). Dipakai
// sebagai representasi TUNGGAL baik untuk item yang sudah ada di draft maupun
// yang baru ditambahkan saat mengedit ──
interface DraftItem {
  clientId: string;
  inventory_id: string | null;
  serial_no: string | null;
  product_id: string | null;
  product_name: string;
  sku: string | null;
  category_id: string | null;
  qty_transfer: number;
  unit: string;
  exp_date: string | null;
  batch_no: string | null;
  address_from: string | null;
  owner_id: string | null; // hanya dipakai server untuk item Input Manual
  owner_code: string | null;
  maxQty?: number; // hanya ada untuk item stok sistem yang baru ditambah di sesi edit ini
}

const EXP_QUICK_MONTHS = [8, 9, 10, 11, 12];

function EditDraftPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data: session } = useSession();
  const { chambers, userRole, loading: chamberLoading } = useChamber();

  const transferId = searchParams.get('id');

  const [loadingTransfer, setLoadingTransfer] = useState(true);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<WarehouseTransfer | null>(null);

  const [allLocations, setAllLocations] = useState<Location[]>([]);
  const [toLocationId, setToLocationId] = useState('');
  const [fromChamberId, setFromChamberId] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);

  const [products, setProducts] = useState<Product[]>([]);

  // ── Tambah barang: cari dari stok sistem ──
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Inventory[]>([]);
  const [searching, setSearching] = useState(false);

  // ── Tambah barang: Input Manual (khusus gudang pusat) ──
  const [manualProductQuery, setManualProductQuery] = useState('');
  const [manualProductId, setManualProductId] = useState<string | null>(null);
  const [manualCategoryId, setManualCategoryId] = useState<string | null>(null);
  const [manualSku, setManualSku] = useState('');
  const [manualUnit, setManualUnit] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualExpDate, setManualExpDate] = useState('');
  const [manualBatchNo, setManualBatchNo] = useState('');
  const [owners, setOwners] = useState<Owner[]>([]);
  const [manualOwnerId, setManualOwnerId] = useState('');

  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [savedOk, setSavedOk] = useState(false);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);

  const fromLocation = transfer?.from_location as Location | null;
  const isCentral = isCentralWarehouse(fromLocation);
  const originChambers = chambers.filter((c) => c.location_id === transfer?.from_location_id);
  const selectedChamber = originChambers.find((c) => c.id === fromChamberId) as Chamber | undefined;

  const loadTransfer = useCallback(async () => {
    if (!transferId) {
      setBlockedReason(
        'ID draft tidak ditemukan di tautan. Silakan buka draft ini dari menu Riwayat Pindah Gudang.',
      );
      setLoadingTransfer(false);
      return;
    }
    setLoadingTransfer(true);
    setBlockedReason(null);
    try {
      const data = await apiGet<WarehouseTransfer | null>('/api/warehouse-transfers', {
        id: transferId,
      });
      if (!data) {
        setBlockedReason('Draft tidak ditemukan. Mungkin sudah dihapus.');
        return;
      }
      if (data.status !== 'draft') {
        setBlockedReason(
          `Transfer ini sudah berstatus "${data.status}" — hanya draft yang bisa diedit. Silakan lihat detailnya di menu Riwayat.`,
        );
        setTransfer(data);
        return;
      }
      if (data.restricted) {
        setBlockedReason(
          'Draft ini dibuat oleh gudang lain. Hanya gudang pengirim (atau admin/superadmin) yang boleh melihat dan mengedit draft ini.',
        );
        setTransfer(data);
        return;
      }
      setTransfer(data);
      setToLocationId(data.to_location_id ?? '');
      setFromChamberId(data.from_chamber_id ?? '');
      setNotes(data.notes ?? '');
      setItems(
        (data.items ?? []).map((it) => ({
          clientId: it.id,
          inventory_id: it.inventory_id,
          serial_no: it.serial_no,
          product_id: it.product_id,
          product_name: it.product_name ?? '',
          sku: it.sku,
          category_id: it.category_id,
          qty_transfer: it.qty_transfer,
          unit: it.unit ?? '',
          exp_date: it.exp_date,
          batch_no: it.batch_no,
          address_from: it.address_from,
          owner_id: it.owner_id ?? null,
          owner_code: it.owner_code ?? null,
        })),
      );
    } finally {
      setLoadingTransfer(false);
    }
  }, [transferId]);

  useEffect(() => {
    loadTransfer();
  }, [loadTransfer]);

  useEffect(() => {
    async function fetchLocations() {
      const data = await apiGet<Location[]>('/api/locations');
      setAllLocations(data ?? []);
    }
    fetchLocations();
  }, []);

  useEffect(() => {
    const fromLocationId = transfer?.from_location_id;
    if (!fromLocationId) return;
    async function fetchOwners() {
      // Pengirim = lokasi asal transfer; pemilik Input Manual harus terdaftar di sana.
      const rows = await apiGet<Owner[]>('/api/owners', {
        active: 'true',
        location_id: fromLocationId,
      });
      const list = rows ?? [];
      setOwners(list);
      setManualOwnerId((cur) =>
        cur && list.some((o) => o.id === cur)
          ? cur
          : list.find((o) => o.is_default)?.id || list[0]?.id || '',
      );
    }
    fetchOwners();
  }, [transfer?.from_location_id]);

  useEffect(() => {
    if (!isCentral) return;
    async function fetchProducts() {
      const data = await apiGet<Product[]>('/api/products', { active: 'true' });
      setProducts(data ?? []);
    }
    fetchProducts();
  }, [isCentral]);

  const searchInventory = useCallback(
    async (q: string) => {
      if (!q.trim() || !fromChamberId) {
        setSearchResults([]);
        return;
      }
      setSearching(true);
      try {
        const data = await apiGet<Inventory[]>(
          `/api/inventory?chamber_id=${fromChamberId}&search=${encodeURIComponent(q)}&min_qty=1&limit=10&include_recommendation=true`,
        );
        setSearchResults(data ?? []);
      } finally {
        setSearching(false);
      }
    },
    [fromChamberId],
  );

  useEffect(() => {
    const t = setTimeout(() => searchInventory(searchQuery), 300);
    return () => clearTimeout(t);
  }, [searchQuery, searchInventory]);

  function addSystemItem(inv: Inventory) {
    if (items.find((i) => i.inventory_id === inv.id)) return;
    setItems((prev) => [
      ...prev,
      {
        clientId: `sys-${inv.id}`,
        inventory_id: inv.id,
        serial_no: inv.serial_no,
        product_id: inv.product_id,
        product_name: inv.product_name,
        sku: inv.sku ?? null,
        category_id: inv.category_id,
        qty_transfer: inv.qty,
        unit: inv.unit,
        exp_date: inv.exp_date,
        batch_no: inv.batch_no,
        address_from: inv.address,
        owner_id: inv.owner_id ?? null,
        owner_code: inv.owner_code ?? null,
        maxQty: inv.qty,
      },
    ]);
    setSearchQuery('');
    setSearchResults([]);
  }

  const manualProductSuggestions = manualProductQuery.trim()
    ? products
        .filter((p) => {
          const q = manualProductQuery.trim().toLowerCase();
          return p.name.toLowerCase().includes(q) || (p.sku ?? '').toLowerCase().includes(q);
        })
        .slice(0, 6)
    : [];

  function pickManualProduct(p: Product) {
    setManualProductQuery(p.name);
    setManualProductId(p.id);
    setManualCategoryId(p.category_id);
    setManualSku(p.sku ?? '');
    setManualUnit(p.default_unit ?? manualUnit);
  }

  function resetManualForm() {
    setManualProductQuery('');
    setManualProductId(null);
    setManualCategoryId(null);
    setManualSku('');
    setManualUnit('');
    setManualQty('1');
    setManualExpDate('');
    setManualBatchNo('');
  }

  function setExpQuickMonths(months: number) {
    setManualExpDate(format(addMonths(new Date(), months), 'yyyy-MM-dd'));
  }

  function addManualItem() {
    const name = manualProductQuery.trim();
    if (!name || !manualUnit.trim()) return;
    const qtyNum = Number(manualQty);
    const safeQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
    setItems((prev) => [
      ...prev,
      {
        clientId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        inventory_id: null,
        serial_no: null,
        product_id: manualProductId,
        product_name: name,
        sku: manualSku.trim() || null,
        category_id: manualCategoryId,
        qty_transfer: safeQty,
        unit: manualUnit.trim(),
        exp_date: manualExpDate || null,
        batch_no: manualBatchNo.trim() || null,
        address_from: null,
        owner_id: manualOwnerId || null,
        owner_code: owners.find((o) => o.id === manualOwnerId)?.code ?? null,
      },
    ]);
    resetManualForm();
  }

  function updateItemQty(clientId: string, raw: string) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.clientId !== clientId) return it;
        const n = Number(raw);
        const safe = Number.isFinite(n) && n > 0 ? n : 1;
        return { ...it, qty_transfer: it.maxQty ? Math.min(it.maxQty, safe) : safe };
      }),
    );
  }

  function removeItem(clientId: string) {
    setItems((prev) => prev.filter((it) => it.clientId !== clientId));
  }

  function buildPayloadItems() {
    return items.map((it) => ({
      inventory_id: it.inventory_id,
      serial_no: it.serial_no,
      product_id: it.product_id,
      product_name: it.product_name,
      sku: it.sku,
      category_id: it.category_id,
      qty_transfer: it.qty_transfer,
      unit: it.unit,
      exp_date: it.exp_date,
      batch_no: it.batch_no,
      address_from: it.address_from,
      // Server menentukan pemilik item stok dari inventory-nya; owner_id ini
      // hanya dipakai untuk item Input Manual.
      owner_id: it.inventory_id ? null : it.owner_id,
    }));
  }

  function validate(): string | null {
    if (!toLocationId) return 'Pilih gudang tujuan terlebih dahulu.';
    if (!fromChamberId) return 'Pilih chamber asal terlebih dahulu.';
    if (items.length === 0) return 'Tambahkan minimal 1 barang.';
    return null;
  }

  async function handleSaveDraft() {
    if (!transferId) {
      setActionError('ID draft tidak valid.');
      return;
    }
    const err = validate();
    if (err) {
      setActionError(err);
      return;
    }
    setSaving(true);
    setActionError('');
    setSavedOk(false);
    try {
      await apiPatch('/api/warehouse-transfers', {
        id: transferId,
        to_location_id: toLocationId,
        from_chamber_id: fromChamberId,
        notes,
        items: buildPayloadItems(),
      });
      setSavedOk(true);
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : 'Gagal menyimpan perubahan.');
    } finally {
      setSaving(false);
    }
  }

  async function handleProcess() {
    if (!transferId) {
      setActionError('ID draft tidak valid.');
      return;
    }
    const err = validate();
    if (err) {
      setActionError(err);
      return;
    }
    setProcessing(true);
    setActionError('');
    try {
      await apiPatch('/api/warehouse-transfers', {
        id: transferId,
        to_location_id: toLocationId,
        from_chamber_id: fromChamberId,
        notes,
        items: buildPayloadItems(),
      });
      await confirmTransferOut(transferId);
      setGeneratedToken(transfer?.token ?? null);
    } catch (e: unknown) {
      setActionError(
        `Gagal memproses stok keluar: ${e instanceof Error ? e.message : String(e)}. Perubahan tersimpan sebagai draft — coba proses lagi setelah masalahnya teratasi.`,
      );
    } finally {
      setProcessing(false);
    }
  }

  async function handleDelete() {
    if (!transferId) {
      setActionError('ID draft tidak valid.');
      return;
    }
    if (!confirm('Hapus draft ini secara permanen? Tindakan ini tidak bisa dibatalkan.')) return;
    setDeleting(true);
    setActionError('');
    try {
      await apiDelete('/api/warehouse-transfers', { id: transferId });
      router.push('/pindahgudang/history');
    } catch (e: unknown) {
      setActionError(e instanceof Error ? e.message : 'Gagal menghapus draft.');
    } finally {
      setDeleting(false);
    }
  }

  const otherLocations = allLocations.filter((l) => l.id !== transfer?.from_location_id);

  if (chamberLoading) {
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <LoadingState small />
      </div>
    );
  }

  if (userRole === 'operator') {
    return (
      <div className="p-6 max-w-lg mx-auto text-center">
        <div
          className="rounded-xl p-8"
          style={{ background: 'rgba(255,194,53,.08)', border: '2px solid var(--warn)' }}
        >
          <div className="text-4xl mb-3">🚫</div>
          <div className="font-semibold" style={{ color: 'var(--warn)' }}>
            Akses ditolak
          </div>
          <div className="text-xs mt-2 mb-6" style={{ color: 'var(--dim)' }}>
            Operator hanya bisa melihat riwayat pindah gudang. Halaman edit draft tidak tersedia
            untuk role ini.
          </div>
          <Link
            href="/pindahgudang/history"
            className="inline-block px-4 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .1)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            ← Kembali ke Riwayat
          </Link>
        </div>
      </div>
    );
  }

  if (loadingTransfer) {
    return <LoadingState />;
  }

  if (blockedReason) {
    return (
      <div className="p-6 max-w-lg mx-auto text-center">
        <div
          className="rounded-xl p-8"
          style={{ background: 'rgba(255,194,53,.08)', border: '2px solid var(--warn)' }}
        >
          <div className="text-4xl mb-3">⚠️</div>
          <div className="text-sm mb-6" style={{ color: 'var(--warn)' }}>
            {blockedReason}
          </div>
          <Link
            href="/pindahgudang/history"
            className="inline-block px-4 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .1)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            ← Kembali ke Riwayat
          </Link>
        </div>
      </div>
    );
  }

  if (generatedToken) {
    return (
      <div className="p-6 max-w-lg mx-auto">
        <div
          className="rounded-xl p-6 text-center"
          style={{ background: 'rgba(0,255,157,.08)', border: '2px solid var(--accent2)' }}
        >
          <div className="text-4xl mb-3">✅</div>
          <div className="text-lg font-bold mb-1" style={{ color: 'var(--accent2)' }}>
            Draft berhasil diproses
          </div>
          <div className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
            Kode: {transfer?.transfer_code}
          </div>
          <div
            className="text-5xl font-sans font-black mb-2"
            style={{ color: 'var(--accent)', letterSpacing: '0.2em' }}
          >
            {generatedToken}
          </div>
          <div className="text-xs mb-6" style={{ color: 'var(--dim)' }}>
            Berikan kode token ini ke gudang tujuan. Token berlaku 7 hari.
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={() => navigator.clipboard.writeText(generatedToken!)}
              className="px-4 py-2 rounded-md text-sm font-semibold"
              style={{
                background: 'rgb(var(--accent-rgb) / .1)',
                border: '1px solid var(--accent)',
                color: 'var(--accent)',
              }}
            >
              📋 Salin Token
            </button>
            <Link
              href="/pindahgudang/history"
              className="px-4 py-2 rounded-md text-sm"
              style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
            >
              Lihat Riwayat
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1
            className="text-base font-bold tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            ✏️ Edit Draft Pindah Gudang
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
            Kode: <span style={{ color: 'var(--accent2)' }}>{transfer?.transfer_code}</span> · Dari:{' '}
            <span style={{ color: 'var(--accent2)' }}>{fromLocation?.name ?? '—'}</span>
            {isCentral && (
              <span
                className="ml-2 px-1.5 py-0.5 rounded text-[11px] font-bold"
                style={{
                  background: 'rgba(255,194,53,.12)',
                  border: '1px solid var(--warn)',
                  color: 'var(--warn)',
                }}
              >
                🏭 Gudang Pusat
              </span>
            )}
          </p>
        </div>
        <Link
          href="/pindahgudang/history"
          className="px-3 py-1.5 rounded-md text-xs font-semibold"
          style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
        >
          ← Kembali ke Riwayat
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <div className="space-y-5">
          {/* Chamber asal + Gudang tujuan */}
          <div
            className="rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 gap-3"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest mb-2"
                style={{ color: 'var(--dim)' }}
              >
                Chamber Asal <span style={{ color: 'var(--accent3)' }}>*</span>
              </label>
              <select
                value={fromChamberId}
                onChange={(e) => setFromChamberId(e.target.value)}
                className="form-input w-full"
              >
                <option value="">-- Pilih --</option>
                {originChambers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest mb-2"
                style={{ color: 'var(--dim)' }}
              >
                Gudang Tujuan <span style={{ color: 'var(--accent3)' }}>*</span>
              </label>
              <select
                value={toLocationId}
                onChange={(e) => setToLocationId(e.target.value)}
                className="form-input w-full"
              >
                <option value="">-- Pilih --</option>
                {otherLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Cari barang dari stok sistem */}
          <div
            className="rounded-lg p-4"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <label
              className="block text-[11px] uppercase tracking-widest mb-2"
              style={{ color: 'var(--dim)' }}
            >
              🔍 Tambah Barang — Cari dari Stok Sistem
            </label>
            {!fromChamberId ? (
              <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
                Pilih chamber asal dulu untuk mencari stok.
              </div>
            ) : (
              <>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama produk, SKU, atau serial..."
                  className="form-input w-full mb-2"
                />
                {searching && (
                  <div className="text-[11px] px-1" style={{ color: 'var(--dim)' }}>
                    Mencari...
                  </div>
                )}
                {!searching && searchQuery.trim() && searchResults.length === 0 && (
                  <div className="text-[11px] px-1" style={{ color: 'var(--dim)' }}>
                    Tidak ada barang tersedia.
                  </div>
                )}
                {searchResults.length > 0 && (
                  <div
                    className="rounded-lg overflow-hidden"
                    style={{ border: '1px solid var(--border)' }}
                  >
                    {[...searchResults]
                      .sort(
                        (a: any, b: any) =>
                          (a.recommendation_qty_distance ?? Number.POSITIVE_INFINITY) -
                          (b.recommendation_qty_distance ?? Number.POSITIVE_INFINITY),
                      )
                      .map((inv, index) => {
                        const remaining = getRemainingDays(inv.exp_date);
                        const expColor = getExpColor(remaining);
                        return (
                          <button
                            key={inv.id}
                            onClick={() => addSystemItem(inv)}
                            className="w-full px-3 py-2 text-left text-xs hover:opacity-80 transition-opacity flex items-center justify-between"
                            style={{
                              borderBottom: '1px solid var(--border)',
                              background: 'var(--panel2)',
                            }}
                          >
                            <div>
                              <div className="font-semibold flex items-center gap-2 flex-wrap">
                                {inv.product_name}
                                {inv.owner_code && (
                                  <span
                                    className="text-[11px] px-1.5 py-0.5 rounded font-bold"
                                    style={{
                                      color: 'var(--accent)',
                                      border: '1px solid var(--accent)',
                                    }}
                                  >
                                    {inv.owner_code}
                                  </span>
                                )}
                                {index === 0 && (
                                  <span
                                    className="text-[11px] px-1.5 py-0.5 rounded font-bold"
                                    style={{
                                      color: 'var(--accent2)',
                                      border: '1px solid var(--accent2)',
                                    }}
                                  >
                                    Recommended
                                  </span>
                                )}
                              </div>
                              <div style={{ color: 'var(--dim)' }}>
                                {inv.serial_no} · {inv.address}
                              </div>
                              <div className="mt-0.5" style={{ color: 'var(--dim)' }}>
                                Exp:{' '}
                                <span style={{ color: expColor }}>
                                  {formatExpDate(inv.exp_date)}
                                </span>
                              </div>
                              {(inv as any).recommendation_avg_daily_sales > 0 && (
                                <div className="mt-0.5 text-[11px]" style={{ color: 'var(--dim)' }}>
                                  ADS {(inv as any).recommendation_avg_daily_sales}/hari ·{' '}
                                  {(inv as any).recommendation_stock_percentage}% total produk
                                </div>
                              )}
                            </div>
                            <div
                              className="font-sans font-bold"
                              style={{ color: 'var(--accent2)' }}
                            >
                              {inv.qty} {inv.unit}
                            </div>
                          </button>
                        );
                      })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Input Manual — khusus gudang pusat */}
          {isCentral && (
            <div
              className="rounded-lg p-4"
              style={{ background: 'rgba(255,194,53,.05)', border: '1px solid var(--warn)' }}
            >
              <label
                className="block text-[11px] uppercase tracking-widest mb-1"
                style={{ color: 'var(--warn)' }}
              >
                ✍️ Tambah Barang — Input Manual (Tanpa Stok Sistem)
              </label>
              <div className="space-y-2 mt-2">
                <div className="relative">
                  <input
                    type="text"
                    value={manualProductQuery}
                    onChange={(e) => {
                      setManualProductQuery(e.target.value);
                      setManualProductId(null);
                    }}
                    placeholder="Nama produk (boleh ketik bebas)..."
                    className="form-input w-full text-xs"
                  />
                  {manualProductSuggestions.length > 0 && !manualProductId && (
                    <div
                      className="absolute left-0 right-0 mt-1 rounded-lg overflow-hidden z-10 shadow-xl"
                      style={{ background: 'var(--panel2)', border: '1px solid var(--border)' }}
                    >
                      {manualProductSuggestions.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => pickManualProduct(p)}
                          className="w-full px-3 py-2 text-left text-xs hover:opacity-80"
                          style={{ borderBottom: '1px solid var(--border)' }}
                        >
                          <div className="font-semibold">{p.name}</div>
                          <div style={{ color: 'var(--dim)' }}>
                            {p.sku ?? '—'} · {p.default_unit}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={manualSku}
                    onChange={(e) => setManualSku(e.target.value)}
                    placeholder="SKU (opsional)"
                    className="form-input w-full text-xs"
                  />
                  <input
                    type="text"
                    value={manualUnit}
                    onChange={(e) => setManualUnit(e.target.value)}
                    placeholder="Satuan (pcs/karton/dus...)"
                    className="form-input w-full text-xs"
                  />
                </div>
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Pemilik Barang
                  </label>
                  <select
                    value={manualOwnerId}
                    onChange={(e) => setManualOwnerId(e.target.value)}
                    className="form-input w-full text-xs"
                  >
                    {owners.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.code} — {o.name}
                        {o.is_default ? ' (default)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    value={manualQty}
                    onChange={(e) => setManualQty(e.target.value)}
                    placeholder="Qty"
                    className="form-input w-full text-xs"
                  />
                  <input
                    type="text"
                    value={manualBatchNo}
                    onChange={(e) => setManualBatchNo(e.target.value)}
                    placeholder="No. Batch (opsional)"
                    className="form-input w-full text-xs"
                  />
                </div>
                <div>
                  <input
                    type="date"
                    value={manualExpDate}
                    onChange={(e) => setManualExpDate(e.target.value)}
                    title="Exp Date (opsional)"
                    className="form-input w-full text-xs mb-1.5"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <span className="text-[11px] self-center" style={{ color: 'var(--dim)' }}>
                      Cepat:
                    </span>
                    {EXP_QUICK_MONTHS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setExpQuickMonths(m)}
                        className="px-2 py-1 rounded text-[11px] font-semibold"
                        style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                      >
                        +{m} bln
                      </button>
                    ))}
                    {manualExpDate && (
                      <button
                        type="button"
                        onClick={() => setManualExpDate('')}
                        className="px-2 py-1 rounded text-[11px] font-semibold"
                        style={{ border: '1px solid var(--accent3)', color: 'var(--accent3)' }}
                      >
                        ✕ Kosongkan
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={addManualItem}
                  disabled={!manualProductQuery.trim() || !manualUnit.trim()}
                  className="w-full py-2 rounded-md text-xs font-bold"
                  style={{
                    background: 'var(--accent2)',
                    border: '1px solid var(--warn)',
                    color: 'var(--warn)',
                    opacity: !manualProductQuery.trim() || !manualUnit.trim() ? 0.5 : 1,
                  }}
                >
                  + Tambah ke Daftar Kirim
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ══ KOLOM KANAN: daftar barang, catatan, aksi ══ */}
        <div className="space-y-5 lg:sticky lg:top-4">
          {items.length > 0 ? (
            <div
              className="rounded-lg overflow-hidden"
              style={{ border: '1px solid var(--border)' }}
            >
              <div
                className="px-4 py-2 text-[11px] font-bold uppercase tracking-widest"
                style={{
                  background: 'linear-gradient(90deg,#071a30,#040e1c)',
                  color: 'var(--dim)',
                }}
              >
                Daftar Barang ({items.length} item)
              </div>
              {items.map((it) => (
                <div
                  key={it.clientId}
                  className="px-4 py-3 flex items-center gap-3 flex-wrap"
                  style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate">
                      {it.product_name}
                      {it.owner_code && (
                        <span
                          className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                          style={{
                            background: 'rgba(0,200,255,.12)',
                            border: '1px solid var(--accent)',
                            color: 'var(--accent)',
                          }}
                        >
                          {it.owner_code}
                        </span>
                      )}
                      {!it.inventory_id && (
                        <span
                          className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                          style={{
                            background: 'rgba(255,194,53,.12)',
                            border: '1px solid var(--warn)',
                            color: 'var(--warn)',
                          }}
                        >
                          ✍️ Manual
                        </span>
                      )}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--dim)' }}>
                      {it.sku ?? 'Tanpa SKU'} · {it.address_from ?? 'Tanpa lokasi'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {it.maxQty && (
                      <span className="text-xs" style={{ color: 'var(--dim)' }}>
                        Maks: {it.maxQty}
                      </span>
                    )}
                    <input
                      type="number"
                      min={1}
                      max={it.maxQty}
                      value={it.qty_transfer}
                      onChange={(e) => updateItemQty(it.clientId, e.target.value)}
                      className="form-input w-20 text-center"
                    />
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      {it.unit}
                    </span>
                    <button
                      onClick={() => removeItem(it.clientId)}
                      title="Hapus dari daftar"
                      className="text-sm"
                      style={{ color: 'var(--accent3)' }}
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div
              className="rounded-lg p-6 text-center text-xs"
              style={{
                background: 'var(--panel)',
                border: '1px dashed var(--border)',
                color: 'var(--dim)',
              }}
            >
              Belum ada barang. Tambahkan dari panel di sebelah kiri.
            </div>
          )}

          <div
            className="rounded-lg p-4"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <label
              className="block text-[11px] uppercase tracking-widest mb-2"
              style={{ color: 'var(--dim)' }}
            >
              Catatan (opsional)
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="Keterangan pengiriman..."
              className="form-text-area w-full"
            />
          </div>

          {actionError && (
            <div
              className="p-3 rounded text-xs"
              style={{
                background: 'rgba(255,92,53,.08)',
                border: '1px solid var(--accent3)',
                color: 'var(--accent3)',
              }}
            >
              ⚠️ {actionError}
            </div>
          )}
          {savedOk && !actionError && (
            <div
              className="p-3 rounded text-xs"
              style={{
                background: 'rgba(0,255,157,.08)',
                border: '1px solid var(--accent2)',
                color: 'var(--accent2)',
              }}
            >
              ✅ Perubahan tersimpan sebagai draft.
            </div>
          )}

          <div className="flex flex-col gap-2">
            <button
              onClick={handleProcess}
              disabled={processing || saving || deleting}
              className="w-full py-3 rounded-lg text-sm font-bold"
              style={{
                background: 'rgb(var(--accent-rgb) / .15)',
                border: '2px solid var(--accent)',
                color: 'var(--accent)',
                opacity: processing || saving || deleting ? 0.5 : 1,
              }}
            >
              {processing ? '⏳ Memproses...' : '🚚 Simpan & Proses Pindah Gudang'}
            </button>
            <button
              onClick={handleSaveDraft}
              disabled={saving || processing || deleting}
              className="w-full py-2.5 rounded-lg text-sm font-semibold"
              style={{
                background: 'rgba(0,255,157,.08)',
                border: '1px solid var(--accent2)',
                color: 'var(--accent2)',
                opacity: saving || processing || deleting ? 0.5 : 1,
              }}
            >
              {saving ? '⏳ Menyimpan...' : '💾 Simpan Sebagai Draft'}
            </button>
            <button
              onClick={handleDelete}
              disabled={deleting || saving || processing}
              className="w-full py-2.5 rounded-lg text-sm font-semibold"
              style={{
                border: '1px solid var(--accent3)',
                color: 'var(--accent3)',
                opacity: deleting || saving || processing ? 0.5 : 1,
              }}
            >
              {deleting ? '⏳ Menghapus...' : '🗑️ Hapus Draft'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function EditDraftPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6 text-sm" style={{ color: 'var(--dim)' }}>
          <LoadingState small />
        </div>
      }
    >
      <EditDraftPageInner />
    </Suspense>
  );
}
