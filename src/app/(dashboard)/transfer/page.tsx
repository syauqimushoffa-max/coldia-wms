'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, rpc } from '@/lib/api';
import type { Chamber, PalletSlot, Category, Owner } from '@/types';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { useChamber } from '@/context/ChamberContext';
import { ScannerModal } from '@/components/scanner/ScannerModal';
import { ProductStatusBadge } from '@/components/ProductStatusBadge';
import LoadingState from '@/components/LoadingState';
import FilterSelect from '@/components/FilterSelect';
import { getAddressFields, matchAddressFilter } from '@/lib/addressUtils';
import { useOpnameGate } from '@/lib/useOpnameGate';
import OpnameInProgressDialog from '@/components/opname/OpnameInProgressDialog';
import { ScanLine } from 'lucide-react';

export default function TransferPage() {
  const { data: session } = useSession();
  const { activeLocation, activeChamber, chambers, warehouseCode, userRole } = useChamber();
  const isOperator = userRole === 'operator';

  // ── State source ──
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const [qtyTransfer, setQtyTransfer] = useState('');

  // ── State target ──
  const [targetChamberId, setTargetChamberId] = useState('');
  const [targetSlots, setTargetSlots] = useState<PalletSlot[]>([]);
  const [targetSlotId, setTargetSlotId] = useState('');
  const [loadingSlots, setLoadingSlots] = useState(false);

  // ── Filter sumber (Cari barang dari chamber aktif) ──
  const [catFilter, setCatFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [rakFilter, setRakFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [hlIdx, setHlIdx] = useState(-1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [sourceSlots, setSourceSlots] = useState<{ address: string }[]>([]);

  // ── Filter slot tujuan ──
  const [targetFilters, setTargetFilters] = useState<Record<string, string>>({});

  // ── Misc ──
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const opnameGate = useOpnameGate();
  const pendingActionRef = useRef<null | (() => void)>(null);

  // Chamber lain dalam lokasi yang sama (bukan chamber aktif)
  const sameLocationChambers = chambers.filter(
    (c) => c.location_id === activeLocation?.id && c.id !== activeChamber?.id,
  );

  const loadHistory = useCallback(async () => {
    if (!activeChamber) return;
    const data = await apiGet('/api/transactions', {
      type: 'MOVE',
      chamber_id: activeChamber.id,
      reason_like: 'Transfer%',
      limit: 30,
    });
    setHistory(data || []);
  }, [activeChamber]);

  useEffect(() => {
    if (activeChamber) loadHistory();
  }, [activeChamber, loadHistory]);

  // Muat Kategori, Pemilik & alamat slot sumber (opsi Rak) sekali per lokasi
  useEffect(() => {
    apiGet('/api/categories').then((d) => setCategories(d || []));
    apiGet('/api/owners', { location_id: activeLocation?.id }).then((d) => setOwners(d || []));
  }, [activeLocation?.id]);

  useEffect(() => {
    if (!activeChamber) return;
    apiGet('/api/pallet-slots', {
      chamber_id: activeChamber.id,
      fields: 'address',
      limit: '100000',
    }).then((d) => setSourceSlots((d || []).map((s: any) => ({ address: s.address }))));
  }, [activeChamber]);

  const chamberType = activeChamber?.layout_config?.type || null;
  const sourceAddressFields = getAddressFields(chamberType, sourceSlots);
  const sourceRakField = sourceAddressFields.find((f) => f.key === 'rack');

  const targetChamber = chambers.find((c) => c.id === targetChamberId);
  const targetChamberType = targetChamber?.layout_config?.type || null;
  const targetAddressFields = getAddressFields(targetChamberType, targetSlots);

  // Load slot kosong di chamber tujuan
  const loadTargetSlots = useCallback(async (chamberId: string) => {
    if (!chamberId) {
      setTargetSlots([]);
      return;
    }
    setLoadingSlots(true);
    const data = await apiGet('/api/pallet-slots', { chamber_id: chamberId });
    setTargetSlots(data || []);
    setLoadingSlots(false);
  }, []);

  useEffect(() => {
    if (targetChamberId) {
      loadTargetSlots(targetChamberId);
      setTargetSlotId('');
      setTargetFilters({});
    }
  }, [targetChamberId, loadTargetSlots]);

  async function runSearch(q: string, cat: string, owner: string, rak: string, status: string) {
    if (!q.trim() && !cat && !owner && !rak && !status) {
      setResults([]);
      setHlIdx(-1);
      return;
    }
    if (!activeChamber) return;
    const postFiltered = !!(cat || owner || rak || status);
    const data = await apiGet('/api/inventory', {
      chamber_id: activeChamber.id,
      search: q.trim() || undefined,
      limit: postFiltered ? '10000' : '10',
    });
    let items = data || [];
    if (cat) items = items.filter((row: any) => row.category_id === cat);
    if (owner) items = items.filter((row: any) => row.owner_id === owner);
    if (rak)
      items = items.filter((row: any) =>
        matchAddressFilter(row.address, chamberType, { rack: rak }),
      );
    if (status) items = items.filter((row: any) => (row.product_status || 'release') === status);
    setResults(items.slice(0, 15));
    setHlIdx(items.length > 0 ? 0 : -1);
  }

  async function handleSearch(q: string) {
    setSearch(q);
    await runSearch(q, catFilter, ownerFilter, rakFilter, statusFilter);
  }

  function handleCatFilter(v: string) {
    setCatFilter(v);
    runSearch(search, v, ownerFilter, rakFilter, statusFilter);
  }
  function handleOwnerFilter(v: string) {
    setOwnerFilter(v);
    runSearch(search, catFilter, v, rakFilter, statusFilter);
  }
  function handleRakFilter(v: string) {
    setRakFilter(v);
    runSearch(search, catFilter, ownerFilter, v, statusFilter);
  }
  function handleStatusFilter(v: string) {
    setStatusFilter(v);
    runSearch(search, catFilter, ownerFilter, rakFilter, v);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHlIdx((i) => (i < 0 ? 0 : Math.min(i + 1, results.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHlIdx((i) => (i < 0 ? results.length - 1 : Math.max(i - 1, 0)));
    } else if (e.key === 'Enter') {
      if (hlIdx >= 0 && hlIdx < results.length) {
        e.preventDefault();
        selectItem(results[hlIdx]);
      }
    } else if (e.key === 'Escape') {
      setResults([]);
      setHlIdx(-1);
    }
  }

  function selectItem(inv: any) {
    setSelected(inv);
    setResults([]);
    setSearch(inv.serial_no);
    setQtyTransfer(String(inv.qty));
  }

  // Filter slot tujuan
  const displayTargetSlots = targetSlots.filter((s) =>
    matchAddressFilter(s.address, targetChamberType, targetFilters),
  );

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!selected || !targetChamberId || !targetSlotId || !activeChamber) return;

    const qty = parseInt(qtyTransfer);
    if (!qty || qty < 1 || qty > selected.qty) {
      alert('Qty tidak valid');
      return;
    }
    if (!reason.trim()) {
      alert('Isi alasan transfer');
      return;
    }

    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleSubmit();
      return;
    }

    setSaving(true);

    const targetChamber = chambers.find((c) => c.id === targetChamberId);

    const { data, error } = await rpc('process_chamber_transfer', {
      p_inventory_id: selected.id,
      p_qty_transfer: qty,
      p_target_slot_id: targetSlotId,
      p_reason: reason,
      p_warehouse: targetChamber
        ? `${activeLocation?.code || ''}-${targetChamber.code}`
        : warehouseCode,
      p_from_chamber_id: activeChamber.id,
      p_to_chamber_id: targetChamberId,
      p_created_by: (session?.user as any)?.id || null,
    });

    if (error) {
      alert('Gagal transfer: ' + error.message);
      setSaving(false);
      return;
    }

    const result = data as {
      success: boolean;
      message?: string;
      to_address?: string;
    };

    if (!result.success) {
      alert('Gagal: ' + result.message);
      setSaving(false);
      return;
    }

    const toSlot = targetSlots.find((s) => s.id === targetSlotId);
    alert(`✅ Transfer berhasil!\n${qty} ${selected.unit} dipindah ke ${toSlot?.address}`);

    setSelected(null);
    setSearch('');
    setQtyTransfer('');
    setTargetChamberId('');
    setTargetSlotId('');
    setReason('');
    setTargetSlots([]);
    await loadHistory();
    setSaving(false);
  }

  if (!activeChamber) return <LoadingState />;

  if (sameLocationChambers.length === 0)
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">🏭</div>
        <div className="font-semibold mb-1">Tidak ada chamber lain</div>
        <div className="text-xs">
          Lokasi <span className="font-bold">{activeLocation?.name}</span> hanya memiliki 1 chamber.
        </div>
      </div>
    );

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Transfer Antar Chamber
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {activeLocation?.name} — dari{' '}
            <span style={{ color: 'var(--accent)' }}>{activeChamber.code}</span>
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

      {/* Form transfer */}
      {!isOperator && (
        <div
          className="rounded-lg overflow-hidden mb-4"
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
            Form Transfer Barang
          </div>
          <div className="p-4 space-y-4">
            {/* Step 1: Pilih barang */}
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                  style={{ background: 'var(--accent3)', color: '#000' }}
                >
                  1
                </span>
                <span
                  className="text-xs font-bold uppercase tracking-widest"
                  style={{ color: 'var(--accent)' }}
                >
                  Pilih Barang dari {activeChamber.code}
                </span>
              </div>
              <div className="flex flex-wrap items-end gap-2 mb-2 max-w-2xl">
                <div className="min-w-[120px] flex-1">
                  <FilterSelect
                    label="Kategori"
                    value={catFilter}
                    onChange={handleCatFilter}
                    options={categories.map((c) => ({ value: c.id, label: c.name }))}
                  />
                </div>
                <div className="min-w-[120px] flex-1">
                  <FilterSelect
                    label="Pemilik"
                    value={ownerFilter}
                    onChange={handleOwnerFilter}
                    options={owners.map((o) => ({ value: o.id, label: o.code || o.name || '—' }))}
                  />
                </div>
                <div className="min-w-[100px] flex-1">
                  <FilterSelect
                    label="Rak"
                    value={rakFilter}
                    onChange={handleRakFilter}
                    options={sourceRakField?.opts ?? []}
                    formatOption={(v) => `Rak ${v}`}
                  />
                </div>
                <div className="min-w-[110px] flex-1">
                  <FilterSelect
                    label="Status"
                    value={statusFilter}
                    onChange={handleStatusFilter}
                    options={[
                      { value: 'release', label: 'Release' },
                      { value: 'hold', label: 'Hold' },
                      { value: 'damage', label: 'Damage' },
                    ]}
                  />
                </div>
              </div>
              <input
                value={search}
                onChange={(e) => handleSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Cari serial / produk / alamat... (↑↓ Enter Esc)"
                className="form-input w-full max-w-2xl"
              />

              {results.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {results.map((inv, idx) => (
                    <div
                      key={inv.id}
                      onClick={() => selectItem(inv)}
                      className="flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all"
                      style={{
                        background:
                          idx === hlIdx
                            ? 'rgb(var(--accent-rgb) / .12)'
                            : 'var(--panel2,var(--panel))',
                        border:
                          idx === hlIdx ? '1px solid var(--accent)' : '1px solid var(--border)',
                      }}
                    >
                      <span className="font-sans text-xs" style={{ color: 'var(--accent2)' }}>
                        {inv.serial_no}
                      </span>
                      <span className="font-semibold text-sm flex-1">{inv.product_name}</span>
                      <ProductStatusBadge status={inv.product_status || 'release'} />
                      <span
                        className="font-sans text-xs px-2 py-0.5 rounded"
                        style={{
                          background: 'rgb(var(--accent-rgb) / .1)',
                          color: 'var(--accent)',
                        }}
                      >
                        {inv.address}
                      </span>
                      <span className="text-xs" style={{ color: 'var(--dim)' }}>
                        {inv.qty} {inv.unit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selected && (
              <form
                onSubmit={handleSubmit}
                className="space-y-4 pt-4"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                {/* Info barang terpilih */}
                <div
                  className="p-3 rounded-lg flex items-start gap-3 flex-wrap"
                  style={{
                    background: 'rgb(var(--accent-rgb) / .05)',
                    border: '1px solid rgb(var(--accent-rgb) / .2)',
                  }}
                >
                  <div className="flex-1">
                    <div className="font-semibold">{selected.product_name}</div>
                    <div
                      className="flex gap-3 text-xs mt-1 flex-wrap"
                      style={{ color: 'var(--dim)' }}
                    >
                      <span>
                        SN:{' '}
                        <span className="font-sans" style={{ color: 'var(--accent2)' }}>
                          {selected.serial_no}
                        </span>
                      </span>
                      <span>
                        Dari:{' '}
                        <span className="font-sans font-bold" style={{ color: 'var(--accent)' }}>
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
                  <ProductStatusBadge status={selected.product_status || 'release'} />
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      setSearch('');
                    }}
                    className="text-xs px-2 py-1 rounded"
                    style={{
                      border: '1px solid var(--border)',
                      color: 'var(--dim)',
                    }}
                  >
                    ✕
                  </button>
                </div>

                {/* Qty transfer */}
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                      style={{ background: 'var(--accent)', color: '#000' }}
                    >
                      2
                    </span>
                    <span
                      className="text-xs font-bold uppercase tracking-widest"
                      style={{ color: 'var(--accent)' }}
                    >
                      Qty yang Ditransfer
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="text"
                      inputMode="numeric"
                      max={selected.qty}
                      value={qtyTransfer}
                      onChange={(e) => setQtyTransfer(e.target.value)}
                      required
                      className="form-input"
                      style={{ width: '100px' }}
                    />
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      dari {selected.qty} {selected.unit}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQtyTransfer(String(selected.qty))}
                      className="text-xs px-2 py-1 rounded"
                      style={{
                        border: '1px solid var(--border)',
                        color: 'var(--dim)',
                      }}
                    >
                      Semua
                    </button>
                  </div>
                </div>

                {/* Pilih chamber tujuan */}
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                      style={{ background: 'var(--accent)', color: '#000' }}
                    >
                      3
                    </span>
                    <span
                      className="text-xs font-bold uppercase tracking-widest"
                      style={{ color: 'var(--accent)' }}
                    >
                      Chamber Tujuan di {activeLocation?.name}
                    </span>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {sameLocationChambers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setTargetChamberId(c.id)}
                        className="px-4 py-2 rounded-lg text-sm font-bold transition-all"
                        style={{
                          border: `2px solid ${targetChamberId === c.id ? 'var(--accent)' : 'var(--border)'}`,
                          background:
                            targetChamberId === c.id
                              ? 'rgb(var(--accent-rgb) / .1)'
                              : 'transparent',
                          color: targetChamberId === c.id ? 'var(--accent)' : 'var(--dim)',
                        }}
                      >
                        {c.code}
                        {c.name && <span className="ml-1 text-[11px] font-normal">({c.name})</span>}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Pilih slot tujuan */}
                {targetChamberId && (
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                        style={{ background: 'var(--accent)', color: '#000' }}
                      >
                        4
                      </span>
                      <span
                        className="text-xs font-bold uppercase tracking-widest"
                        style={{ color: 'var(--accent)' }}
                      >
                        Slot Tujuan
                      </span>
                      {loadingSlots && (
                        <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                          <LoadingState small />
                        </span>
                      )}
                    </div>

                    {/* Filter slot */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                      {targetAddressFields.map((f) => (
                        <FilterSelect
                          key={f.key}
                          label={f.label}
                          value={targetFilters[f.key] ?? ''}
                          onChange={(v) => {
                            setTargetFilters((prev) => ({ ...prev, [f.key]: v }));
                            setTargetSlotId('');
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
                          Pilih Slot Kosong{' '}
                          <span className="font-sans">({displayTargetSlots.length} tersedia)</span>
                        </label>
                        <select
                          value={targetSlotId}
                          onChange={(e) => setTargetSlotId(e.target.value)}
                          required
                          className="form-input w-full"
                        >
                          <option value="">-- Pilih Slot --</option>
                          {displayTargetSlots.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.address} —{' '}
                              {s.item_count === 0
                                ? 'Kosong'
                                : `${s.item_count} item, ${s.total_qty} karton`}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setTargetFilters({});
                          setTargetSlotId('');
                        }}
                        className="mt-4 px-3 py-2 rounded text-xs"
                        style={{
                          border: '1px solid var(--border)',
                          color: 'var(--dim)',
                        }}
                        aria-label="Reset filter slot tujuan"
                        title="Reset filter slot tujuan"
                      >
                        ↺
                      </button>
                    </div>

                    {/* Preview summary */}
                    {targetSlotId &&
                      (() => {
                        const slot = targetSlots.find((s) => s.id === targetSlotId);
                        const targetChamber = chambers.find((c) => c.id === targetChamberId);
                        const qty = parseInt(qtyTransfer) || 0;
                        return (
                          <div
                            className="mt-3 p-3 rounded-lg text-xs"
                            style={{
                              background: 'rgba(0,255,157,.06)',
                              border: '1px solid rgba(0,255,157,.2)',
                            }}
                          >
                            <div className="font-bold mb-1" style={{ color: 'var(--accent2)' }}>
                              📋 Ringkasan Transfer
                            </div>
                            <div
                              className="grid grid-cols-2 gap-x-4 gap-y-1"
                              style={{ color: 'var(--dim)' }}
                            >
                              <span>Produk:</span>
                              <span className="font-semibold" style={{ color: 'var(--text)' }}>
                                {selected.product_name}
                              </span>
                              <span>Qty:</span>
                              <span className="font-bold" style={{ color: 'var(--accent2)' }}>
                                {qty} {selected.unit}
                              </span>
                              <span>Dari:</span>
                              <span className="font-sans" style={{ color: 'var(--accent)' }}>
                                {activeChamber.code} · {selected.address}
                              </span>
                              <span>Ke:</span>
                              <span className="font-sans" style={{ color: 'var(--accent2)' }}>
                                {targetChamber?.code} · {slot?.address}
                              </span>
                              {qty < selected.qty && (
                                <>
                                  <span>Sisa di {activeChamber.code}:</span>
                                  <span style={{ color: 'var(--warn)' }}>
                                    {selected.qty - qty} {selected.unit}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                  </div>
                )}

                {/* Alasan */}
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0"
                      style={{ background: 'var(--accent)', color: '#000' }}
                    >
                      5
                    </span>
                    <span
                      className="text-xs font-bold uppercase tracking-widest"
                      style={{ color: 'var(--accent)' }}
                    >
                      Alasan Transfer *
                    </span>
                  </div>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Contoh: Kapasitas CS1 penuh, rotasi stok, dll..."
                    required
                    className="form-input w-full max-w-lg"
                  />
                </div>

                {/* Tombol */}
                <div className="flex gap-2 pt-2">
                  <button
                    type="submit"
                    disabled={saving || !targetSlotId || !reason}
                    className="px-5 py-2 rounded-md text-sm font-semibold transition-all"
                    style={{
                      background: 'rgb(var(--accent-rgb) / .1)',
                      border: '1px solid var(--accent)',
                      color: 'var(--accent)',
                      opacity: saving || !targetSlotId || !reason ? 0.5 : 1,
                    }}
                  >
                    {saving ? 'Memproses...' : '🔄 Proses Transfer'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      setSearch('');
                      setTargetChamberId('');
                      setTargetSlotId('');
                      setQtyTransfer('');
                      setReason('');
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
          </div>
        </div>
      )}

      {/* Riwayat transfer */}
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
          Riwayat Transfer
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
                {['Waktu', 'Serial No', 'sku', 'Produk', 'Qty', 'Dari', 'Ke', 'Alasan'].map((h) => (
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
                  <td colSpan={7} className="px-3 py-6 text-center" style={{ color: 'var(--dim)' }}>
                    Belum ada riwayat transfer.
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
                      className="px-3 py-2 font-sans whitespace-nowrap text-[11px]"
                      style={{ color: 'var(--dim)' }}
                    >
                      {h.serial_no}
                    </td>
                    <td
                      className="px-3 py-2 font-sans whitespace-nowrap text-[11px]"
                      style={{ color: 'var(--dim)' }}
                    >
                      {h.sku}
                    </td>
                    <td
                      className="px-3 py-2 font-bold *:text-[11px] whitespace-nowrap"
                      style={{ color: 'var(--text)' }}
                    >
                      {h.product_name}
                    </td>
                    <td className="px-3 py-2 font-sans">{h.qty}</td>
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
                    <td
                      className="px-3 py-2 max-w-[150px] truncate"
                      style={{ color: 'var(--dim)' }}
                    >
                      {h.reason}
                    </td>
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
    </div>
  );
}
