'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPost, apiPatch, apiDelete, rpc } from '@/lib/api';
import type { Inventory, PalletSlot, UnitConversion } from '@/types';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { ScannerModal } from '@/components/scanner/ScannerModal';
import { useChamber } from '@/context/ChamberContext';
import { getAddressFields, matchAddressFilter } from '@/lib/addressUtils';
import { useOpnameGate } from '@/lib/useOpnameGate';
import OpnameInProgressDialog from '@/components/opname/OpnameInProgressDialog';
import { v4 as uuidv4 } from 'uuid';
import LoadingState from '@/components/LoadingState';
import FilterSelect from '@/components/FilterSelect';
import {
  buildConversionGraph,
  convertQty,
  getAvailableUnits,
  normalizeProductName,
  type ConversionEdge,
} from '@/lib/unitConversion';
import { ScanLine, MapPin, RotateCcw, Search, X, CornerDownLeft } from 'lucide-react';

function isDuplicateSerialError(err: any) {
  const msg: string = err?.message || '';
  return (
    msg.includes('Data duplikat') || msg.includes('unique constraint') || msg.includes('23505')
  );
}

function buildPutawaySerial(baseSerial: string, attempt: number) {
  // attempt 0 -> "-PTW", attempt 1 -> "-PTW2", attempt 2 -> "-PTW3", dst.
  return attempt === 0 ? `${baseSerial}-PTW` : `${baseSerial}-PTW${attempt + 1}`;
}

async function insertPutawayInventory(
  baseSerial: string,
  buildPayload: (serialNo: string) => Record<string, unknown>,
  maxAttempts = 25,
): Promise<{ row: any; serialNo: string }> {
  let lastErr: any;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const serialNo = buildPutawaySerial(baseSerial, attempt);
    try {
      const row = await apiPost('/api/inventory', buildPayload(serialNo));
      return { row, serialNo };
    } catch (err: any) {
      lastErr = err;
      if (!isDuplicateSerialError(err)) throw err;
    }
  }
  throw lastErr;
}

function SlotCombobox({
  slots,
  value,
  onChange,
  slotLabel,
}: {
  slots: PalletSlot[];
  value: string;
  onChange: (val: string) => void;
  slotLabel: (s: PalletSlot) => string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    if (!query) return slots;
    const q = query.toLowerCase();
    return slots.filter((s) => slotLabel(s).toLowerCase().includes(q));
  }, [slots, query, slotLabel]);

  useEffect(() => {
    if (value && !slots.find((s) => s.id === value)) {
      onChange('');
    }
  }, [slots, value, onChange]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (listRef.current && !listRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const selectedSlot = slots.find((s) => s.id === value);
  const showAll = !query && slots.length <= 50;
  const displayItems = showAll ? filtered : filtered.slice(0, 200);

  return (
    <div className="relative" ref={listRef}>
      <input
        ref={inputRef}
        type="text"
        className="form-input w-full"
        placeholder={selectedSlot ? slotLabel(selectedSlot) : 'Ketik alamat slot...'}
        value={open ? query : selectedSlot ? slotLabel(selectedSlot) : ''}
        onFocus={() => {
          setOpen(true);
          setQuery('');
        }}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
      />
      {open && (
        <div
          className="absolute z-50 w-full mt-1 rounded overflow-auto"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            maxHeight: '480px',
          }}
        >
          {!query && slots.length > 50 ? (
            <div className="px-3 py-3 text-[11px] text-center" style={{ color: 'var(--dim)' }}>
              <div className="mb-1">📋 {slots.length} slot tersedia</div>
              <div>
                Gunakan filter <strong>Rak/Tingkat/Baris</strong> di atas
              </div>
              <div>atau ketik alamat untuk mencari</div>
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs" style={{ color: 'var(--dim)' }}>
              Tidak ada slot ditemukan
            </div>
          ) : (
            <>
              <div
                className="px-3 py-1 text-[11px] border-b"
                style={{ color: 'var(--dim)', borderColor: 'var(--border)' }}
              >
                {filtered.length} slot
                {query && ` cocok "${query}"`}
                {filtered.length > 200 && !query && ' — ketik untuk filter'}
              </div>
              {displayItems.map((s) => (
                <div
                  key={s.id}
                  className="px-3 py-1.5 text-xs cursor-pointer"
                  style={{
                    background: s.id === value ? 'rgba(0,255,157,.1)' : undefined,
                    color: s.id === value ? 'var(--accent2)' : 'var(--text)',
                  }}
                  onMouseDown={() => {
                    onChange(s.id);
                    setOpen(false);
                    setQuery('');
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLDivElement).style.background = 'rgba(255,255,255,.05)';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLDivElement).style.background =
                      s.id === value ? 'rgba(0,255,157,.1)' : '';
                  }}
                >
                  {slotLabel(s)}
                </div>
              ))}
              {filtered.length > 200 && query && (
                <div className="px-3 py-1.5 text-[11px]" style={{ color: 'var(--dim)' }}>
                  + {filtered.length - 200} lainnya — ketik lebih spesifik
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function PutawayPage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel, warehouseCode, userRole } = useChamber();
  const isOperator = userRole === 'operator';

  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Inventory[]>([]);
  const [hlIdx, setHlIdx] = useState(-1);
  const [selected, setSelected] = useState<Inventory | null>(null);
  const [allSlots, setAllSlots] = useState<PalletSlot[]>([]);
  const [targetSlot, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [qtyMove, setQtyMove] = useState('');
  const [saving, setSaving] = useState(false);
  const opnameGate = useOpnameGate();
  const pendingActionRef = useRef<null | (() => void)>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [fromFilters, setFromFilters] = useState<Record<string, string>>({});
  const [toFilters, setToFilters] = useState<Record<string, string>>({});

  // ── Ubah satuan saat pindah (mis. 1 Karton di A1.B1 -> 12 Pack di C1.B1) ──
  // Nonaktif secara default: perilaku pindah lokasi tetap seperti biasa
  // (qty & satuan sama persis di tujuan). Kalau diaktifkan, qty tujuan
  // dihitung otomatis lewat unit_conversions produk tsb.
  const [changeUnit, setChangeUnit] = useState(false);
  const [targetUnit, setTargetUnit] = useState('');
  const [convGraph, setConvGraph] = useState<ConversionEdge[]>([]);
  const [convUnits, setConvUnits] = useState<string[]>([]);

  // Peta produk (by SKU & nama dinormalisasi) — dimuat sekali, dipakai untuk
  // resolve product_id kalau baris inventory-nya legacy (product_id kosong
  // DAN sku dari join juga kosong, cuma ada product_name free-text).
  const [productBySku, setProductBySku] = useState<Map<string, string>>(new Map());
  const [productByName, setProductByName] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    (async () => {
      const all = await apiGet('/api/products', { limit: '10000' });
      const bySku = new Map<string, string>();
      const byName = new Map<string, string>();
      for (const p of all || []) {
        if (p.sku) bySku.set(String(p.sku).trim().toLowerCase(), p.id);
        if (p.name) byName.set(normalizeProductName(p.name), p.id);
      }
      setProductBySku(bySku);
      setProductByName(byName);
    })();
  }, []);

  useEffect(() => {
    setChangeUnit(false);
    setTargetUnit('');
    if (!selected) {
      setConvGraph([]);
      setConvUnits([]);
      return;
    }
    (async () => {
      // Sebagian baris inventory lama tidak punya product_id terisi (data
      // legacy free-text) — kalau begitu, coba resolve dulu lewat SKU, lalu
      // lewat nama produk yang dinormalisasi (pola yang sama dipakai di
      // perbaikan MPS/Quick Locate), supaya konversi satuan tetap ketemu.
      let productId = selected.product_id;
      const skuKey = (selected as any).sku
        ? String((selected as any).sku)
            .trim()
            .toLowerCase()
        : '';
      if (!productId && skuKey) {
        productId = productBySku.get(skuKey) || null;
      }
      if (!productId && selected.product_name) {
        productId = productByName.get(normalizeProductName(selected.product_name)) || null;
      }
      if (!productId) {
        setConvGraph([]);
        setConvUnits([]);
        return;
      }
      const conversionRows = (await apiGet('/api/unit-conversions', {
        product_id: productId,
      })) as UnitConversion[] | null;
      const rows = conversionRows || [];
      const graph = buildConversionGraph(rows, productId);
      setConvGraph(graph);
      const units = getAvailableUnits(rows, productId, selected.unit).filter(
        (u) => u !== selected.unit,
      );
      setConvUnits(units);
    })();
  }, [selected, productBySku, productByName]);

  // Qty yang akan tercatat di lokasi tujuan — hasil konversi kalau fitur ubah
  // satuan aktif & lengkap datanya, kalau tidak sama seperti qty asal (perilaku lama).
  const targetQtyPreview =
    changeUnit && targetUnit && targetUnit !== selected?.unit
      ? convertQty(convGraph, parseInt(qtyMove) || 0, selected?.unit || '', targetUnit)
      : parseInt(qtyMove) || 0;
  const targetUnitPreview = changeUnit && targetUnit ? targetUnit : selected?.unit || '';
  const unitChangeFactor =
    changeUnit && targetUnit && targetUnit !== selected?.unit
      ? convertQty(convGraph, 1, selected?.unit || '', targetUnit)
      : null;

  const loadSlots = useCallback(async () => {
    if (!activeChamber) return;
    try {
      const data = await apiGet('/api/pallet-slots', { chamber_id: activeChamber.id });
      setAllSlots(data || []);
    } catch (err) {
      console.error('loadSlots error:', err);
      setAllSlots([]);
    }
  }, [activeChamber]);

  const loadHistory = useCallback(async () => {
    if (!activeChamber) return;
    const data = await apiGet('/api/transactions', {
      type: 'MOVE',
      chamber_id: activeChamber.id,
      limit: '100',
    });
    setHistory(data || []);
  }, [activeChamber]);

  const chamberType = activeChamber?.layout_config?.type || null;
  const addressFields = getAddressFields(chamberType, allSlots);

  useEffect(() => {
    if (activeChamber) {
      loadSlots();
      loadHistory();
      setSelected(null);
      setSearch('');
      setTarget('');
      setResults([]);
      setFromFilters({});
      setToFilters({});
    }
  }, [activeChamber, loadSlots, loadHistory]);

  // Slot tujuan: cocokkan dengan filter tujuan (Rak/Plong/Level/Sub dll.)
  const availableSlots = allSlots.filter((s) => {
    if (s.id === selected?.slot_id) return false;
    return matchAddressFilter(s.address, chamberType, toFilters);
  });

  // Hasil pencarian: cocokkan dengan filter asal (dan hanya tampilkan yang
  // cocok). Bukan menyaring slot — ini filternya untuk daftar item asal.
  const filteredResults = results.filter((item: any) =>
    matchAddressFilter(item.address, chamberType, fromFilters),
  );

  // FIX: sertakan product:products(sku) di select agar SKU tersedia
  async function handleSearch(q: string) {
    setSearch(q);
    if (!q.trim()) {
      setResults([]);
      setHlIdx(-1);
      return;
    }
    if (!activeChamber) return;

    const data = await apiGet('/api/inventory', {
      chamber_id: activeChamber.id,
      search: q,
      limit: '10',
    });
    setResults(data || []);
    setHlIdx((data || []).length > 0 ? 0 : -1);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (filteredResults.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHlIdx((i) => (i < 0 ? 0 : Math.min(i + 1, filteredResults.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHlIdx((i) => (i < 0 ? filteredResults.length - 1 : Math.max(i - 1, 0)));
    } else if (e.key === 'Enter') {
      if (hlIdx >= 0 && hlIdx < filteredResults.length) {
        e.preventDefault();
        selectItem(filteredResults[hlIdx]);
      }
    } else if (e.key === 'Escape') {
      setResults([]);
      setHlIdx(-1);
    }
  }

  function selectItem(inv: Inventory) {
    setSelected(inv);
    setResults([]);
    setSearch(inv.serial_no);
    setTarget('');
    setQtyMove(String(inv.qty));
  }

  async function updateSlotStats(slotId: string) {
    try {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const items = await apiGet('/api/inventory', { slot_id: slotId, fields: 'qty' });
      if (!items) return;
      const itemCount = items.length || 0;
      const totalQty = items.reduce((sum: number, item: any) => sum + item.qty, 0) || 0;
      await apiPatch('/api/pallet-slots', {
        id: slotId,
        item_count: itemCount,
        total_qty: totalQty,
      });
    } catch (err) {
      console.error('updateSlotStats error:', err);
    }
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!selected || !targetSlot || !activeChamber) return;

    const qty = parseInt(qtyMove);
    if (!qty || qty < 1 || qty > selected.qty) {
      alert('Qty tidak valid');
      return;
    }

    // Kalau fitur "ubah satuan" aktif, qty di tujuan dihitung lewat rantai
    // konversi produk ini (mis. 1 Karton -> 12 Pack). Kalau datanya belum
    // lengkap (unit_conversions belum diisi untuk produk ini), tolak dulu
    // daripada mencatat angka yang salah.
    const isUnitChange = changeUnit && !!targetUnit && targetUnit !== selected.unit;
    let destQty = qty;
    let destUnit = selected.unit;
    if (isUnitChange) {
      const converted = convertQty(convGraph, qty, selected.unit, targetUnit);
      if (converted === null) {
        alert('Konversi satuan untuk produk ini belum lengkap di Master Produk / Konversi Satuan.');
        return;
      }
      destQty = converted;
      destUnit = targetUnit;
    }

    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleSubmit();
      return;
    }

    setSaving(true);
    const slot = allSlots.find((s) => s.id === targetSlot);
    if (!slot) {
      alert('Slot tidak valid');
      setSaving(false);
      return;
    }

    // FIX: lookup SKU dari products via product_id
    // (inventory tidak punya kolom sku, relasi lewat product_id)
    let sku: string | null = (selected as any).sku ?? null;
    if (!sku && selected.product_id) {
      // FIX: GET /api/products?id=... selalu balikin array (dari .limit(1)
      // di server), bukan object tunggal — sebelumnya prod?.sku selalu
      // undefined karena diakses seolah object, jadi SKU legacy tidak
      // pernah kebaca di sini.
      const prod = await apiGet('/api/products', { id: selected.product_id });
      sku = prod?.[0]?.sku ?? null;
    }

    const fromAddr = selected.address;
    const fromSlotId = selected.slot_id;
    const toSlotId = slot.id;
    const remainingAtSource = selected.qty - qty;
    let newSerialNo = `${selected.serial_no}-PTW`;
    // FIX: inventory_id pada transaksi harus merujuk baris yang benar-benar
    // ada. Untuk pindah penuh + ubah satuan, row asal DIHAPUS dan diganti row
    // baru di tujuan — transaksi harus merujuk row baru itu, bukan row asal
    // yang sudah terhapus (itulah penyebab FK violation di production).
    let movedInventoryId = selected.id;
    let destInsertId: string | null = null;

    try {
      if (!isUnitChange && qty >= selected.qty) {
        // Pindah semua, satuan tidak berubah — update lokasi inventory (row sama).
        await apiPatch('/api/inventory', {
          id: selected.id,
          slot_id: slot.id,
          address: slot.address,
          updated_at: new Date().toISOString(),
        });
      } else {
        // Pindah sebagian, ATAU satuan berubah di tujuan (selalu butuh row
        // baru di tujuan karena qty/unit-nya beda dari row asal). Buat row
        // tujuan DULU, baru kurangi/hapus row asal — supaya kalau ada error
        // di tengah, baris tujuan sudah dapat dilihat (risiko stok dobel,
        // bukan stok hilang tanpa jejak).
        const now = new Date().toISOString();

        const inserted = await insertPutawayInventory(selected.serial_no, (serialNo) => ({
          serial_no: serialNo,
          slot_id: slot.id,
          address: slot.address,
          product_id: selected.product_id,
          category_id: selected.category_id,
          product_name: selected.product_name,
          qty: destQty,
          unit: destUnit,
          exp_date: selected.exp_date,
          batch_no: selected.batch_no,
          notes: selected.notes,
          warehouse: warehouseCode,
          chamber_id: activeChamber.id,
          created_by: (session?.user as any)?.id,
          product_status: selected.product_status,
          // Split palet harus tetap milik pemilik yang sama dengan palet asal.
          owner_id: (selected as any).owner_id ?? undefined,
          created_at: now,
          updated_at: now,
        }));

        newSerialNo = inserted.serialNo;
        if (inserted.row?.id) {
          movedInventoryId = inserted.row.id;
          destInsertId = inserted.row.id;
        }

        if (remainingAtSource > 0) {
          await apiPatch('/api/inventory', {
            id: selected.id,
            qty: remainingAtSource,
            updated_at: now,
          });
        } else {
          // Semua qty dipindah (dengan konversi satuan) — hapus row asal,
          // bukan disisakan qty 0 (row qty 0 bikin bingung saat cek stok).
          await apiDelete('/api/inventory', { id: selected.id });
        }
      }

      // FIX: sku sekarang terisi dari lookup di atas; inventory_id memakai
      // row yang bertahan/dibuat di atas (lihat komentar movedInventoryId)
      await apiPost('/api/transactions', {
        type: 'MOVE',
        serial_no: newSerialNo,
        inventory_id: movedInventoryId,
        product_name: selected.product_name,
        category_id: selected.category_id,
        sku: sku,
        qty,
        unit: selected.unit,
        address_from: fromAddr,
        address_to: slot.address,
        address: slot.address,
        reason: isUnitChange
          ? `${reason ? reason + ' — ' : ''}Konversi satuan: ${qty} ${selected.unit} → ${destQty} ${destUnit}`
          : reason || null,
        warehouse: warehouseCode,
        chamber_id: activeChamber.id,
        created_by: (session?.user as any)?.id,
      });

      // Update stats kedua slot
      const [fromItems, toItems] = await Promise.all([
        apiGet('/api/inventory', { slot_id: fromSlotId, fields: 'qty' }),
        apiGet('/api/inventory', { slot_id: toSlotId, fields: 'qty' }),
      ]);

      const fromItemCount = fromItems?.length || 0;
      const fromTotalQty = fromItems?.reduce((sum: number, i: any) => sum + i.qty, 0) || 0;
      const toItemCount = toItems?.length || 0;
      const toTotalQty = toItems?.reduce((sum: number, i: any) => sum + i.qty, 0) || 0;

      await Promise.all([
        apiPatch('/api/pallet-slots', {
          id: fromSlotId,
          item_count: fromItemCount,
          total_qty: fromTotalQty,
        }),
        apiPatch('/api/pallet-slots', {
          id: toSlotId,
          item_count: toItemCount,
          total_qty: toTotalQty,
        }),
      ]);

      setSelected(null);
      setSearch('');
      setTarget('');
      setReason('');
      setQtyMove('');
      setChangeUnit(false);
      setTargetUnit('');
      await loadSlots();
      await loadHistory();
      alert(
        isUnitChange
          ? `✅ ${qty} ${selected.unit} dipindah & dikonversi jadi ${destQty} ${destUnit} di ${slot.address}`
          : `✅ ${qty} ${selected.unit} dipindah ke ${slot.address}`,
      );
    } catch (err: any) {
      console.error('Error during putaway:', err);
      const extra = destInsertId
        ? `\n\nCATATAN: baris tujuan sudah terbuat (${destInsertId}) dan kemungkinan stok terhitung dobel — mohon cek dan laporkan ke admin.`
        : '';
      alert(`❌ Ada error saat memproses putaway: ${err?.message || 'Cek console.'}${extra}`);
    } finally {
      setSaving(false);
    }
  }

  function slotLabel(s: PalletSlot) {
    if (s.item_count === 0) return `${s.address}  —  Kosong`;
    return `${s.address}  —  ${s.item_count} item, ${s.total_qty} ${selected?.unit ?? ''}`;
  }

  if (!activeChamber) return <LoadingState />;
  const hasActiveFromFilters = Object.values(fromFilters).some(Boolean);
  return (
    <>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Putaway{' '}
            <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
              / Pindah Lokasi
            </span>
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {chamberLabel}
          </div>
        </div>
        {!isOperator && (
          <button
            onClick={() => setScannerOpen(true)}
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-semibold"
            style={{
              border: '1px solid var(--accent)',
              color: 'var(--dim)',
            }}
          >
            <ScanLine size={15} />
            Scan
          </button>
        )}
      </div>

      {!isOperator && (
        <div
          className="rounded-lg overflow-visible mb-4"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
            style={{
              background: 'var(--header)',
              borderBottom: '1px solid var(--border)',
              color: 'var(--text2)',
            }}
          >
            Perpindahan Pallet
          </div>

          <div className="p-4 space-y-4">
            {/* ── Filter Lokasi Asal ─────────────────────────────────────────────── */}
            <div
              className="p-3.5 rounded-xl space-y-3"
              style={{
                background: 'var(--panel2, rgba(255,255,255,0.02))',
                border: '1px solid var(--border)',
              }}
            >
              {/* Header Filter */}
              <div
                className="flex items-center justify-between gap-2 pb-2.5"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <div
                  className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest"
                  style={{ color: 'var(--accent)' }}
                >
                  <MapPin size={14} />
                  <span>Filter Lokasi Asal</span>
                </div>

                {(hasActiveFromFilters || search) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFromFilters({});
                      if (search) handleSearch('');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold tracking-wider transition-opacity hover:opacity-80"
                    style={{
                      background: 'rgb(var(--accent-rgb) / .1)',
                      color: 'var(--accent)',
                    }}
                  >
                    <RotateCcw size={11} />
                    <span>Reset Filter</span>
                  </button>
                )}
              </div>

              {/* Baris 1: Dropdown Lokasi (Grid Proporsional) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {addressFields.map((f) => (
                  <FilterSelect
                    key={`from-${f.key}`}
                    label={`${f.label} Asal`}
                    value={fromFilters[f.key] ?? ''}
                    onChange={(v) => setFromFilters((prev) => ({ ...prev, [f.key]: v }))}
                    options={f.opts}
                    formatOption={(v) =>
                      f.key === 'rack' ? `Rak ${v}` : f.key === 'plong' ? `Plong ${v}` : v
                    }
                  />
                ))}
              </div>

              {/* Baris 2: Input Pencarian Full-Width dengan Ikon & Clear Button */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    className="text-[11px] font-medium uppercase tracking-widest"
                    style={{ color: 'var(--dim)' }}
                  >
                    Cari Serial / Alamat / Produk
                  </label>
                  <span className="hidden sm:inline text-[10px]" style={{ color: 'var(--dim)' }}>
                    Navigasi: ↑↓ Pilih · Enter Tambah · Esc Tutup
                  </span>
                </div>

                <div className="relative flex items-center">
                  <Search
                    size={14}
                    className="absolute left-3 pointer-events-none"
                    style={{ color: 'var(--dim)' }}
                  />
                  <input
                    value={search}
                    onChange={(e) => handleSearch(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Ketik Serial No, alamat rak, atau nama produk..."
                    className="form-input w-full text-xs py-2"
                    style={{ paddingLeft: '2.25rem', paddingRight: '2rem' }}
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => handleSearch('')}
                      title="Hapus pencarian"
                      className="absolute right-2.5 p-0.5 rounded hover:opacity-80"
                      style={{ color: 'var(--dim)' }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* ── Hasil Pencarian / Filter ───────────────────────────────── */}
            {filteredResults.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--dim)' }}
                  >
                    Hasil Ditemukan ({filteredResults.length})
                  </span>
                </div>

                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                  {filteredResults.map((inv, idx) => {
                    const isHighlighted = idx === hlIdx;
                    return (
                      <div
                        key={inv.id}
                        onClick={() => selectItem(inv)}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg cursor-pointer transition-all"
                        style={{
                          background: isHighlighted
                            ? 'rgb(var(--accent-rgb) / .12)'
                            : 'var(--panel2, var(--panel))',
                          border: isHighlighted
                            ? '1px solid var(--accent)'
                            : '1px solid var(--border)',
                        }}
                      >
                        {/* Info Kiri: Serial & Nama Produk */}
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span
                            className="font-mono text-xs font-semibold shrink-0 px-1.5 py-0.5 rounded"
                            style={{
                              background: 'rgba(255,255,255,0.04)',
                              color: 'var(--accent2)',
                            }}
                          >
                            {inv.serial_no}
                          </span>
                          <span className="font-semibold text-sm truncate">{inv.product_name}</span>
                        </div>

                        {/* Info Kanan: Qty, Alamat & Indikator Enter */}
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="text-xs font-medium" style={{ color: 'var(--dim)' }}>
                            {inv.qty} {inv.unit}
                          </span>
                          <span
                            className="font-mono text-xs font-semibold px-2 py-0.5 rounded"
                            style={{
                              background: 'rgb(var(--accent-rgb) / .1)',
                              color: 'var(--accent)',
                            }}
                          >
                            {inv.address}
                          </span>
                          {isHighlighted && (
                            <CornerDownLeft size={13} style={{ color: 'var(--accent)' }} />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {/* <--- HAPUS </div> YANG SEBELUMNYA ADA DI SINI */}

            {/* ── Form putaway ─────────────────────────────────────────────── */}
            {selected && (
              <form
                onSubmit={handleSubmit}
                className="space-y-4 pt-4"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                {/* ... isi form tetap sama ... */}
              </form>
            )}
          </div>
        </div>
      )}

      {/* ── Form putaway ─────────────────────────────────────────────── */}
      {selected && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 pt-4"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <div
            className="p-3 rounded-lg"
            style={{
              background: 'rgb(var(--accent-rgb) / .05)',
              border: '1px solid rgb(var(--accent-rgb) / .2)',
            }}
          >
            <div className="font-semibold">{selected.product_name}</div>
            <div className="flex gap-4 text-xs mt-1 flex-wrap" style={{ color: 'var(--dim)' }}>
              <span>
                SN:{' '}
                <span className="font-sans" style={{ color: 'var(--accent2)' }}>
                  {selected.serial_no}
                </span>
              </span>
              <span>
                Dari:{' '}
                <span className="font-sans" style={{ color: 'var(--accent)' }}>
                  {selected.address}
                </span>
              </span>
              <span>
                Stok:{' '}
                <span className="font-bold" style={{ color: 'var(--text)' }}>
                  {selected.qty} {selected.unit}
                </span>
              </span>
            </div>
          </div>

          <div>
            <label
              className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Qty yang Dipindah *
            </label>
            <div className="flex items-center gap-3">
              <input
                type="text"
                inputMode="numeric"
                max={selected.qty}
                value={qtyMove}
                onChange={(e) => setQtyMove(e.target.value)}
                required
                className="form-input"
                style={{ width: '100px' }}
              />
              <span className="text-xs" style={{ color: 'var(--dim)' }}>
                dari {selected.qty} {selected.unit}
              </span>
              <button
                type="button"
                onClick={() => setQtyMove(String(selected.qty))}
                className="text-xs px-2 py-1 rounded"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
              >
                Semua
              </button>
              {parseInt(qtyMove) < selected.qty && parseInt(qtyMove) > 0 && (
                <span
                  className="text-[11px] px-2 py-1 rounded"
                  style={{
                    background: 'rgba(255,194,53,.1)',
                    border: '1px solid rgba(255,194,53,.3)',
                    color: 'var(--warn)',
                  }}
                >
                  ⚠️ Pindah sebagian — sisa {selected.qty - parseInt(qtyMove)} {selected.unit} tetap
                  di {selected.address}
                </span>
              )}
            </div>
          </div>

          {/* ── Ubah Satuan di Tujuan (opsional) ─────────────────────── */}
          {convUnits.length > 0 && (
            <div
              className="p-3 rounded-lg"
              style={{ background: 'var(--panel2)', border: '1px dashed var(--border)' }}
            >
              <label
                className="flex items-center gap-2 text-xs font-semibold"
                style={{ color: 'var(--dim)' }}
              >
                <input
                  type="checkbox"
                  checked={changeUnit}
                  onChange={(e) => {
                    setChangeUnit(e.target.checked);
                    if (e.target.checked && !targetUnit) setTargetUnit(convUnits[0]);
                  }}
                />
                Ubah satuan di lokasi tujuan
              </label>
              {changeUnit && (
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <span className="text-xs" style={{ color: 'var(--dim)' }}>
                    Jadi satuan
                  </span>
                  <select
                    value={targetUnit}
                    onChange={(e) => setTargetUnit(e.target.value)}
                    className="form-input text-xs py-1"
                  >
                    {convUnits.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  {parseInt(qtyMove) > 0 && targetUnit && (
                    <span
                      className="text-[11px] px-2 py-1 rounded font-sans font-bold"
                      style={{
                        background: 'rgba(0,255,157,.08)',
                        border: '1px solid rgba(0,255,157,.3)',
                        color: 'var(--accent2)',
                      }}
                    >
                      {targetQtyPreview === null
                        ? '⚠️ Konversi belum lengkap'
                        : `= ${targetQtyPreview.toLocaleString('id-ID')} ${targetUnitPreview} di lokasi tujuan`}
                    </span>
                  )}
                  {targetQtyPreview !== null && unitChangeFactor !== null && (
                    <span
                      className="text-[10px] w-full"
                      style={{ color: 'var(--dim)', flexBasis: '100%' }}
                    >
                      Berdasarkan konversi 1 {selected?.unit ?? ''} ={' '}
                      {unitChangeFactor.toLocaleString('id-ID', {
                        maximumFractionDigits: 4,
                      })}{' '}
                      {targetUnit} (data Master Produk — periksa di sana bila angka tidak sesuai)
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Filter Lokasi Tujuan ──────────────────────────────────── */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <div
                className="text-xs font-bold uppercase tracking-widest"
                style={{ color: 'var(--accent)' }}
              >
                🎯 Filter Lokasi Tujuan
              </div>
              <button
                type="button"
                onClick={() => {
                  setToFilters({});
                  setTarget('');
                }}
                className="text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--dim)' }}
              >
                Reset
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
              {addressFields.map((f) => (
                <FilterSelect
                  key={`to-${f.key}`}
                  label={`${f.label} Tujuan`}
                  value={toFilters[f.key] ?? ''}
                  onChange={(v) => {
                    setToFilters((prev) => ({ ...prev, [f.key]: v }));
                    setTarget('');
                  }}
                  options={f.opts}
                  formatOption={(v) =>
                    f.key === 'rack' ? `Rak ${v}` : f.key === 'plong' ? `Plong ${v}` : v
                  }
                />
              ))}
            </div>

            <div className="flex gap-2 items-center">
              <div className="flex-1">
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Slot Tujuan *{' '}
                  <span className="font-sans" style={{ color: 'var(--dim)' }}>
                    ({availableSlots.length} tersedia)
                  </span>
                </label>
                <SlotCombobox
                  slots={availableSlots}
                  value={targetSlot}
                  onChange={setTarget}
                  slotLabel={slotLabel}
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Alasan Pindah
                </label>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="(opsional)"
                  className="form-input w-full max-w-md"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setToFilters({});
                  setTarget('');
                }}
                className="mt-4 px-3 py-2 rounded text-xs"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
              >
                ↺ Reset
              </button>
            </div>

            {targetSlot &&
              (() => {
                const s = allSlots.find((x) => x.id === targetSlot);
                if (!s) return null;
                return (
                  <div
                    className="mt-2 p-2 rounded text-[11px]"
                    style={{
                      background: 'rgba(0,255,157,.06)',
                      border: '1px solid rgba(0,255,157,.2)',
                      color: 'var(--accent2)',
                    }}
                  >
                    ✓ Tujuan: <span className="font-sans font-bold">{s.address}</span>
                    {parseInt(qtyMove) > 0 && (
                      <>
                        {' '}
                        — memindahkan{' '}
                        <span className="font-bold">
                          {qtyMove} {selected.unit}
                        </span>
                        {changeUnit && targetUnit && targetUnit !== selected.unit && (
                          <>
                            {' '}
                            menjadi{' '}
                            <span className="font-bold">
                              {targetQtyPreview === null
                                ? '?'
                                : targetQtyPreview.toLocaleString('id-ID')}{' '}
                              {targetUnit}
                            </span>
                          </>
                        )}
                      </>
                    )}
                  </div>
                );
              })()}
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-md text-sm font-semibold"
              style={{
                background: 'rgb(var(--accent-rgb) / .1)',
                border: '1px solid var(--accent)',
                color: 'var(--accent)',
                opacity: saving ? 0.6 : 1,
              }}
            >
              🔀 Proses Putaway
            </button>
            <button
              type="button"
              onClick={() => {
                setSelected(null);
                setSearch('');
                setTarget('');
                setQtyMove('');
              }}
              className="px-4 py-2 rounded-md text-sm font-semibold"
              style={{
                border: '1px solid var(--border)',
                color: 'var(--dim)',
              }}
            >
              ✕ Batal
            </button>
          </div>
        </form>
      )}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
            color: 'var(--text2)',
          }}
        >
          Riwayat Putaway
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr
                style={{
                  background: 'var(--header)',
                  borderBottom: '2px solid var(--border)',
                }}
              >
                {['Waktu', 'Serial No', 'SKU', 'Produk', 'Qty', 'Dari', 'Ke', 'Alasan'].map((h) => (
                  <th
                    key={h}
                    className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                    style={{ color: 'var(--text2)' }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center" style={{ color: 'var(--dim)' }}>
                    Belum ada data
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                    <td
                      className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                      style={{ color: 'var(--dim)' }}
                    >
                      {format(new Date(h.created_at), 'dd/MM/yy HH:mm', {
                        locale: id,
                      })}
                    </td>
                    <td
                      className="px-3 py-2 font-sans text-[11px] truncate"
                      style={{ color: 'var(--dim)' }}
                    >
                      {h.serial_no}
                    </td>
                    <td className="px-3 py-2 font-sans text-[11px]" style={{ color: 'var(--dim)' }}>
                      {h.sku || '—'}
                    </td>
                    <td
                      className="px-3 py-2 font-bold *:text-[11px] whitespace-nowrap"
                      title={h.product_name ?? undefined}
                    >
                      {h.product_name}
                    </td>
                    <td className="px-3 py-2 font-sans">{h.qty || '—'}</td>
                    <td
                      className="px-3 py-2 font-sans font-semibold text-[11px]"
                      style={{ color: 'var(--accent)' }}
                    >
                      {h.address_from}
                    </td>
                    <td
                      className="px-3 py-2 font-sans font-semibold text-[11px]"
                      style={{ color: 'var(--accent3)' }}
                    >
                      {h.address_to}
                    </td>
                    <td className="px-3 py-2 max-w-[150px] truncate">{h.reason || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="putaway"
        onInventoryFound={(inv) => {
          selectItem(inv as any);
          setScannerOpen(false);
        }}
      />

      {opnameGate.warning && opnameGate.session && (
        <OpnameInProgressDialog
          sessionCode={opnameGate.session.session_code}
          onCancel={opnameGate.cancelWarning}
          onProceedAnyway={() => {
            opnameGate.confirmProceed();
            pendingActionRef.current?.();
          }}
        />
      )}
    </>
  );
}
