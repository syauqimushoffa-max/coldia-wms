'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import type { Inventory, Category, Owner } from '@/types';
import { format, differenceInDays, parseISO } from 'date-fns';
import { id } from 'date-fns/locale';
import { ScannerModal } from '@/components/scanner/ScannerModal';
import { useChamber } from '@/context/ChamberContext';
import FilterSelect from '@/components/FilterSelect';
import { getAddressFields, matchAddressFilter } from '@/lib/addressUtils';
import { useOpnameGate } from '@/lib/useOpnameGate';
import OpnameInProgressDialog from '@/components/opname/OpnameInProgressDialog';
import { ScanLine } from 'lucide-react';

export default function AdjustmentPage() {
  const { data: session } = useSession();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Inventory[]>([]);
  const [selected, setSelected] = useState<Inventory | null>(null);
  const [catFilter, setCatFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [rakFilter, setRakFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [hlIdx, setHlIdx] = useState(-1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [slotAddresses, setSlotAddresses] = useState<{ address: string }[]>([]);
  const [newQty, setNewQty] = useState('');
  const [newExp, setNewExp] = useState('');
  const [adjType, setAdjType] = useState('Stock Opname');
  const [adjNote, setAdjNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const opnameGate = useOpnameGate();
  const pendingActionRef = useRef<null | (() => void)>(null);
  const { activeChamber, userRole, activeLocation } = useChamber();
  const isOperator = userRole === 'operator';

  const loadHistory = useCallback(async () => {
    const data = await apiGet('/api/transactions', {
      type: 'ADJ',
      chamber_id: activeChamber?.id,
      limit: 50,
    });
    setHistory(data || []);
  }, [activeChamber]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Muat Kategori, Pemilik & alamat slot (opsi Rak) sekali per chamber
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
    }).then((d) => setSlotAddresses((d || []).map((s: any) => ({ address: s.address }))));
  }, [activeChamber]);

  const chamberType = activeChamber?.layout_config?.type || null;
  const addressFields = useMemo(
    () => getAddressFields(chamberType, slotAddresses),
    [chamberType, slotAddresses],
  );
  const rakField = addressFields.find((f) => f.key === 'rack');

  async function runSearch(q: string, cat: string, owner: string, rak: string, status: string) {
    if (!q.trim() && !cat && !owner && !rak && !status) {
      setResults([]);
      setHlIdx(-1);
      return;
    }
    const postFiltered = !!(cat || owner || rak || status);
    const data = await apiGet('/api/inventory', {
      chamber_id: activeChamber?.id,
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

  function selectItem(inv: Inventory) {
    setSelected(inv);
    setResults([]);
    setSearch(inv.serial_no);
    setNewQty(String(inv.qty));
    setNewExp(inv.exp_date ? format(parseISO(inv.exp_date), 'yyyy-MM-dd') : '');
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!selected || !adjNote.trim()) {
      alert('Isi keterangan');
      return;
    }
    const qty = parseInt(newQty);
    if (isNaN(qty) || qty < 0) {
      alert('Qty tidak valid');
      return;
    }

    const qtyChanged = qty !== selected.qty;
    const expChanged =
      newExp !== (selected.exp_date ? format(parseISO(selected.exp_date), 'yyyy-MM-dd') : '');

    if (!qtyChanged && !expChanged) {
      alert('Tidak ada perubahan qty maupun exp date');
      return;
    }

    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleSubmit();
      return;
    }

    setSaving(true);
    const diff = qty - selected.qty;

    const callerId = (session?.user as any)?.id;
    const ownerId = selected.owner_id ?? null;

    try {
      // ── Admin: ajukan persetujuan adjustment, tidak langsung dieksekusi ──
      if (userRole === 'admin') {
        // Satu serial bisa punya lebih dari satu ajuan lama yang masih menunggu:
        // beri opsi lanjut (sistem akan membatalkan yang lama) atau batalkan.
        try {
          const existingPending = await apiGet<any[]>('/api/adjustment-approvals', {
            serial_no: selected.serial_no,
            status: 'pending_approval',
          });
          if (existingPending && existingPending.length > 0) {
            const proceed = window.confirm(
              `Ada pengajuan adjustment untuk serial ${selected.serial_no} yang masih menunggu persetujuan. Lanjutkan dan batalkan pengajuan lama?`,
            );
            if (!proceed) return;
          }
        } catch {
          // Gagal cek status, lanjutkan ajuan; sistem tetap membatalkan yang lama.
        }

        let sku: string | null = (selected as any).sku ?? null;
        if (!sku && selected.product_id) {
          const prodData = await apiGet('/api/products', {
            id: selected.product_id,
            fields: 'sku',
          });
          sku = prodData?.sku ?? null;
        }

        await apiPost('/api/adjustment-approvals', {
          inventory_id: selected.id,
          serial_no: selected.serial_no,
          product_name: selected.product_name,
          category_id: selected.category_id,
          sku,
          qty: Math.abs(diff),
          unit: selected.unit,
          address: selected.address,
          qty_before: selected.qty,
          qty_after: qty,
          exp_date: newExp || null,
          exp_date_old: selected.exp_date || null,
          adj_type: adjType,
          notes: [
            adjNote,
            expChanged
              ? `Exp: ${
                  selected.exp_date ? format(parseISO(selected.exp_date), 'd MMM yyyy') : '—'
                } → ${newExp ? format(parseISO(newExp), 'd MMM yyyy') : '—'}`
              : null,
          ]
            .filter(Boolean)
            .join(' | '),
          warehouse: selected.warehouse ?? activeChamber?.code ?? '',
          created_by: callerId,
          chamber_id: selected.chamber_id,
          owner_id: ownerId,
        });

        setSelected(null);
        setSearch('');
        setNewQty('');
        setNewExp('');
        setAdjNote('');
        await loadHistory();

        alert('Permintaan adjustment dikirim. Menunggu persetujuan supervisor.');
        return;
      }

      // ── Supervisor & superadmin: eksekusi adjustment langsung ──
      // ── Ambil SKU dari products jika belum tersimpan di inventory ──
      let sku: string | null = (selected as any).sku ?? null;
      if (!sku && selected.product_id) {
        const prodData = await apiGet('/api/products', { id: selected.product_id, fields: 'sku' });
        sku = prodData?.sku ?? null;
      }

      // ── Catat ke transactions ──────────────────────────────
      // Harus SEBELUM delete inventory: kolom inventory_id di tabel transactions
      // punya FK ke inventory(id) — kalau inventory sudah dihapus duluan, insert
      // transaksi ini akan gagal karena FK violation (referenced row tidak ada).
      await apiPost('/api/transactions', {
        type: 'ADJ',
        serial_no: selected.serial_no,
        inventory_id: selected.id,
        product_name: selected.product_name,
        category_id: selected.category_id,
        // FIX #3: sertakan sku di transaction
        sku: sku,
        qty: Math.abs(diff),
        unit: selected.unit,
        address: selected.address,
        qty_before: selected.qty,
        qty_after: qty,
        exp_date: newExp || null,
        adj_type: adjType,
        notes: [
          adjNote,
          expChanged
            ? `Exp: ${
                selected.exp_date ? format(parseISO(selected.exp_date), 'd MMM yyyy') : '—'
              } → ${newExp ? format(parseISO(newExp), 'd MMM yyyy') : '—'}`
            : null,
        ]
          .filter(Boolean)
          .join(' | '),
        warehouse: selected.warehouse ?? activeChamber?.code ?? '',
        created_by: (session?.user as any)?.id,
        chamber_id: selected.chamber_id,
      });

      // ── Update / delete inventory ──────────────────────────
      if (qty === 0) {
        await apiDelete('/api/inventory', { id: selected.id });
      } else {
        // FIX #3: sertakan sku di updatePayload
        const updatePayload: Record<string, any> = {
          updated_at: new Date().toISOString(),
        };
        if (qtyChanged) updatePayload.qty = qty;
        if (expChanged) updatePayload.exp_date = newExp || null;
        // inventory tidak punya kolom sku — sku disimpan di tabel transactions saja

        await apiPatch('/api/inventory', { id: selected.id, ...updatePayload });
      }

      setSelected(null);
      setSearch('');
      setNewQty('');
      setNewExp('');
      setAdjNote('');
      await loadHistory();

      const messages = [];
      if (qtyChanged)
        messages.push(`Qty: ${selected.qty} → ${qty} (${diff > 0 ? '+' : ''}${diff})`);
      if (expChanged)
        messages.push(
          `Exp: ${selected.exp_date ? format(parseISO(selected.exp_date), 'd MMM yyyy') : '—'} → ${newExp ? format(parseISO(newExp), 'd MMM yyyy') : 'dihapus'}`,
        );
      alert('✅ Adjustment berhasil\n' + messages.join('\n'));
    } catch (err: any) {
      alert('Gagal menyimpan adjustment: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  const filteredHistory = historySearch.trim()
    ? history.filter((h) =>
        [h.product_name, h.serial_no, h.sku, h.address, h.adj_type, h.notes]
          .map((v) => String(v ?? '').toLowerCase())
          .some((v) => v.includes(historySearch.trim().toLowerCase())),
      )
    : history;

  const remainingOld = selected?.exp_date
    ? differenceInDays(parseISO(selected.exp_date), new Date())
    : null;
  const remainingNew = newExp ? differenceInDays(parseISO(newExp), new Date()) : null;

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Adjustment{' '}
          <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
            / Koreksi Stok
          </span>
        </h1>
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
            Form Adjustment
          </div>
          <div className="p-4 space-y-4">
            <div>
              <div className="flex flex-wrap items-end gap-2 mb-2">
                <FilterSelect
                  label="Kategori"
                  value={catFilter}
                  onChange={handleCatFilter}
                  options={categories.map((c) => ({ value: c.id, label: c.name }))}
                />
                <FilterSelect
                  label="Pemilik"
                  value={ownerFilter}
                  onChange={handleOwnerFilter}
                  options={owners.map((o) => ({ value: o.id, label: o.code || o.name || '—' }))}
                />
                <FilterSelect
                  label="Rak"
                  value={rakFilter}
                  onChange={handleRakFilter}
                  options={rakField?.opts ?? []}
                  formatOption={(v) => `Rak ${v}`}
                />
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
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Cari Serial / Alamat / Produk
              </label>
              <input
                value={search}
                onChange={(e) => handleSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Ketik untuk mencari... (↑↓ Enter Esc)"
                className="form-input w-full max-w-md"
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
                          idx === hlIdx ? 'rgb(var(--accent-rgb) / .12)' : 'var(--panel2)',
                        border:
                          idx === hlIdx ? '1px solid var(--accent)' : '1px solid var(--border)',
                      }}
                    >
                      <span className="font-sans text-xs" style={{ color: 'var(--accent2)' }}>
                        {inv.serial_no}
                      </span>
                      <span className="font-semibold text-sm flex-1">{inv.product_name}</span>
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
                className="space-y-3 pt-4"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                {/* Info produk terpilih */}
                <div
                  className="p-3 rounded-lg"
                  style={{
                    background: 'rgba(255,194,53,.05)',
                    border: '1px solid rgba(255,194,53,.2)',
                  }}
                >
                  <div className="font-semibold">{selected.product_name}</div>
                  <div
                    className="flex gap-4 text-xs mt-1 flex-wrap"
                    style={{ color: 'var(--dim)' }}
                  >
                    <span>
                      SN:{' '}
                      <span className="font-sans" style={{ color: 'var(--accent2)' }}>
                        {selected.serial_no}
                      </span>
                    </span>
                    <span>
                      Lokasi:{' '}
                      <span className="font-sans" style={{ color: 'var(--accent)' }}>
                        {selected.address}
                      </span>
                    </span>
                    <span style={{ color: 'var(--warn)' }}>
                      Qty saat ini: {selected.qty} {selected.unit}
                    </span>
                    <span>
                      Exp saat ini:{' '}
                      <span
                        style={{
                          color:
                            remainingOld !== null && remainingOld <= 30
                              ? 'var(--accent3)'
                              : 'inherit',
                        }}
                      >
                        {selected.exp_date
                          ? `${format(parseISO(selected.exp_date), 'd MMM yyyy')} (${remainingOld !== null ? remainingOld + 'h' : '—'})`
                          : '—'}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Grid form fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Qty baru */}
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                      style={{ color: 'var(--dim)' }}
                    >
                      Qty Baru *
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newQty}
                      onChange={(e) => setNewQty(e.target.value)}
                      required
                      className="form-input w-full"
                    />
                    {newQty && !isNaN(parseInt(newQty)) && (
                      <div
                        className="text-[11px] mt-1"
                        style={{
                          color:
                            parseInt(newQty) >= selected.qty ? 'var(--accent2)' : 'var(--accent3)',
                        }}
                      >
                        Selisih: {parseInt(newQty) - selected.qty > 0 ? '+' : ''}
                        {parseInt(newQty) - selected.qty}
                        {parseInt(newQty) === 0 && (
                          <span style={{ color: 'var(--accent3)' }}>
                            {' '}
                            · Item akan dihapus dari inventory
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Exp Date baru */}
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                      style={{ color: 'var(--dim)' }}
                    >
                      Exp Date Baru*
                    </label>
                    <input
                      type="date"
                      value={newExp}
                      onChange={(e) => setNewExp(e.target.value)}
                      className="form-input w-full"
                    />
                    {newExp && (
                      <div className="text-[11px] mt-1">
                        {(() => {
                          const cls =
                            remainingNew === null
                              ? ''
                              : remainingNew < 0
                                ? 'text-red-400'
                                : remainingNew <= 30
                                  ? 'text-orange-400'
                                  : remainingNew <= 90
                                    ? 'text-yellow-400'
                                    : 'text-green-400';
                          const label =
                            remainingNew === null
                              ? '—'
                              : remainingNew < 0
                                ? `Sudah exp ${Math.abs(remainingNew)}h lalu`
                                : remainingNew === 0
                                  ? 'Hari ini'
                                  : `Sisa ${remainingNew} hari`;
                          return <span className={cls}>{label}</span>;
                        })()}
                      </div>
                    )}
                    {newExp &&
                      selected.exp_date &&
                      newExp !== format(parseISO(selected.exp_date), 'yyyy-MM-dd') && (
                        <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                          {format(parseISO(selected.exp_date), 'd MMM yyyy')} →{' '}
                          {format(parseISO(newExp), 'd MMM yyyy')}
                        </div>
                      )}
                  </div>

                  {/* Jenis adjustment */}
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                      style={{ color: 'var(--dim)' }}
                    >
                      Jenis Adjustment*
                    </label>
                    <select
                      value={adjType}
                      onChange={(e) => setAdjType(e.target.value)}
                      className="form-input w-full"
                    >
                      {[
                        'Stock Opname',
                        'Kerusakan',
                        'Selisih Fisik',
                        'Koreksi Exp Date',
                        'Lainnya',
                      ].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </div>

                  {/* Keterangan */}
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                      style={{ color: 'var(--dim)' }}
                    >
                      Keterangan *
                    </label>
                    <input
                      value={adjNote}
                      onChange={(e) => setAdjNote(e.target.value)}
                      required
                      placeholder="Alasan adjustment..."
                      className="form-input w-full"
                    />
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-md text-sm font-semibold"
                    style={{
                      background: 'var(--accent)',
                      border: '1px solid var(--border)',
                      color: 'var(--on-accent)',
                      opacity: saving ? 0.6 : 1,
                    }}
                  >
                    Submit Adjustment
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(null);
                      setSearch('');
                      setNewExp('');
                    }}
                    className="px-4 py-2 rounded-md text-sm font-normal"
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

      {/* Riwayat */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-2 flex-wrap"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
            color: 'var(--text2)',
          }}
        >
          <span className="text-xs font-bold tracking-widest uppercase">
            ({filteredHistory.length} Adjustment Terakhir / Koreksi Stok)
          </span>
          <input
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder="Cari produk / serial / alamat / jenis..."
            className="form-input text-xs py-1.5"
            style={{ width: '260px' }}
            aria-label="Cari di riwayat adjustment"
          />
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
                {[
                  'Waktu',
                  'Serial No',
                  'Alamat',
                  'SKU',
                  'Produk',
                  'Qty Sblm',
                  'Qty Stlh',
                  'Selisih',
                  'Exp Date Lama',
                  'Exp Date Baru',
                  'Jenis',
                  'Keterangan',
                ].map((h) => (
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
              {filteredHistory.length === 0 ? (
                <tr>
                  <td
                    colSpan={12}
                    className="px-3 py-6 text-center"
                    style={{ color: 'var(--dim)' }}
                  >
                    Belum ada data
                  </td>
                </tr>
              ) : (
                filteredHistory.map((h) => {
                  const diff = (h.qty_after ?? 0) - (h.qty_before ?? 0);
                  const remExp = h.exp_date
                    ? differenceInDays(parseISO(h.exp_date), new Date())
                    : null;
                  return (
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
                      <td
                        className="px-3 py-2 font-sans font-semibold text-[11px]"
                        style={{ color: 'var(--accent)' }}
                      >
                        {h.address}
                      </td>
                      {/* FIX #3: tampilkan SKU di riwayat */}
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {h.sku || '—'}
                      </td>
                      <td
                        className="px-3 py-2 font-bold *:text-[11px] whitespace-nowrap"
                        title={h.product_name ?? undefined}
                      >
                        {h.product_name}
                      </td>
                      <td className="px-3 py-2 font-sans text-[11px]">{h.qty_before}</td>
                      <td className="px-3 py-2 font-sans text-[11px]">{h.qty_after}</td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{
                          color: diff >= 0 ? 'var(--accent)' : 'var(--accent2)',
                        }}
                      >
                        {diff > 0 ? '+' : ''}
                        {diff}
                      </td>
                      <td className="px-3 py-2 font-sans text-[11px] whitespace-nowrap">
                        {h.exp_date_before ? (
                          <span
                            style={{
                              color:
                                remExp !== null && remExp < 0
                                  ? 'var(--accent3)'
                                  : remExp !== null && remExp <= 30
                                    ? 'var(--warn)'
                                    : 'inherit',
                            }}
                          >
                            {format(parseISO(h.exp_date_before), 'd MMM yyyy')}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 font-sans text-[11px] whitespace-nowrap">
                        {h.exp_date ? (
                          <span
                            style={{
                              color:
                                remExp !== null && remExp < 0
                                  ? 'var(--accent3)'
                                  : remExp !== null && remExp <= 30
                                    ? 'var(--warn)'
                                    : 'inherit',
                            }}
                          >
                            {format(parseISO(h.exp_date), 'd MMM yyyy')}
                            {remExp !== null && (
                              <span className="ml-1 text-[11px]" style={{ color: 'var(--dim)' }}>
                                ({remExp < 0 ? `exp ${Math.abs(remExp)}h` : `${remExp}h`})
                              </span>
                            )}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                          style={{
                            background: 'var(--panel2)',
                            border: 'var(--border)',
                            color: 'var(--accent)',
                          }}
                        >
                          {h.adj_type}
                        </span>
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] truncate"
                        title={h.notes ?? undefined}
                      >
                        {h.notes}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="adjustment"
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
