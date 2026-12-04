'use client';
export const dynamic = 'force-dynamic';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, rpc } from '@/lib/api';
import type { Inventory, Transaction, UnitConversion, Category, Owner } from '@/types';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { ScannerModal } from '@/components/scanner/ScannerModal';
import { useChamber } from '@/context/ChamberContext';
import LoadingState from '@/components/LoadingState';
import FilterSelect from '@/components/FilterSelect';
import { getAddressFields, matchAddressFilter } from '@/lib/addressUtils';
import { useOpnameGate } from '@/lib/useOpnameGate';
import OpnameInProgressDialog from '@/components/opname/OpnameInProgressDialog';
import {
  buildConversionGraph,
  convertQty,
  getAvailableUnits,
  estimateWeightKg,
  normalizeProductName,
  type ConversionEdge,
} from '@/lib/unitConversion';
import { ScanLine } from 'lucide-react';

export default function OutboundPage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel, warehouseCode, userRole, activeLocation } = useChamber();
  const isOperator = userRole === 'operator';

  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Inventory[]>([]);
  const [selected, setSelected] = useState<Inventory | null>(null);
  const [qtyOut, setQtyOut] = useState('');
  const [recipient, setRecipient] = useState('');
  const [doNumber, setDoNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const opnameGate = useOpnameGate();
  const pendingActionRef = useRef<null | (() => void)>(null);
  const [history, setHistory] = useState<Transaction[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [skuFilter, setSkuFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [rakFilter, setRakFilter] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [slotAddresses, setSlotAddresses] = useState<{ address: string }[]>([]);
  const [notes, setNotes] = useState('');

  // ── Helper konversi satuan (mis. input qty dalam Pack/Pcs -> auto-isi Qty
  // Keluar dalam Karton). Dimuat setiap kali item dipilih; kalau produk tidak
  // punya data isi/berat atau konversi, helper ini otomatis tidak tampil
  // (fallback normal: isi Qty Keluar langsung dalam satuan inventory).
  const [convGraph, setConvGraph] = useState<ConversionEdge[]>([]);
  const [convUnits, setConvUnits] = useState<string[]>([]);
  const [beratPerCarton, setBeratPerCarton] = useState<number | null>(null);
  const [helperUnit, setHelperUnit] = useState('');
  const [helperQty, setHelperQty] = useState('');

  // Peta produk (by SKU & nama dinormalisasi) — dimuat sekali, dipakai untuk
  // resolve product_id kalau baris inventory-nya legacy (product_id kosong
  // DAN sku dari join juga kosong, cuma ada product_name free-text).
  const [productBySku, setProductBySku] = useState<Map<string, string>>(new Map());
  const [productByName, setProductByName] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    (async () => {
      const all = await apiGet('/api/products', { limit: '100' });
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
    if (!selected) {
      setConvGraph([]);
      setConvUnits([]);
      setBeratPerCarton(null);
      return;
    }
    (async () => {
      // Fallback resolve product_id lewat SKU, lalu lewat nama produk yang
      // dinormalisasi, untuk baris inventory legacy yang belum terisi
      // product_id (pola sama dengan perbaikan MPS/Quick Locate).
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
        setBeratPerCarton(null);
        return;
      }
      const [productRows, conversionRows] = await Promise.all([
        apiGet('/api/products', { id: productId }),
        apiGet('/api/unit-conversions', { product_id: productId }) as Promise<
          UnitConversion[] | null
        >,
      ]);
      const product = Array.isArray(productRows) ? productRows[0] : productRows;
      setBeratPerCarton(product?.berat_per_carton ?? null);

      const rows = conversionRows || [];
      const graph = buildConversionGraph(rows, productId);
      setConvGraph(graph);
      const units = getAvailableUnits(rows, productId, selected.unit).filter(
        (u) => u !== selected.unit,
      );
      setConvUnits(units);
      setHelperUnit(units[0] || '');
      setHelperQty('');
    })();
  }, [selected, productBySku, productByName]);

  // qtyOut dianggap dalam satuan inventory (selected.unit); dikonversi dulu
  // ke "Karton" (satuan dasar berat_per_carton) lewat graph konversi produk.
  const weightEstimateKg =
    selected && qtyOut
      ? estimateWeightKg(
          convGraph,
          parseFloat(qtyOut) || 0,
          selected.unit,
          beratPerCarton,
          'Karton',
        )
      : null;

  const loadHistory = useCallback(async () => {
    if (!activeChamber) return;
    const data = await apiGet('/api/transactions', {
      type: 'OUT',
      chamber_id: activeChamber.id,
      limit: '50',
    });
    setHistory(data || []);
  }, [activeChamber]);

  useEffect(() => {
    apiGet('/api/categories').then((d) => setCategories(d || []));
    apiGet('/api/owners', { location_id: activeLocation?.id }).then((d) => setOwners(d || []));
  }, [activeLocation?.id]);

  // Alamat semua slot — dipakai membangun opsi Rak sesuai layout chamber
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

  useEffect(() => {
    if (activeChamber) loadHistory();
  }, [activeChamber, loadHistory]);

  // Helper: jalankan query inventory dengan filter search + SKU + Kategori +
  // Pemilik + Rak (client-side setelah fetch, karena API belum mendukungnya)
  async function fetchInventory(q: string, sku: string, cat: string, owner: string, rak: string) {
    if (!q.trim() && !sku.trim() && !cat && !owner && !rak) {
      setResults([]);
      return;
    }

    // Post-filter (kategori/pemilik/rak/SKU) butuh sampel lebih besar dari
    // default 15 baris supaya hasil tidak terlihat kosong.
    const postFiltered = !!(sku.trim() || cat || owner || rak);
    // Rak/kategori/pemilik difilter client-side setelah fetch, jadi butuh
    // sampel besar — sama seperti halaman lain (inventory/putaway).
    const params: Record<string, string> = { limit: postFiltered ? '10000' : '15' };
    if (activeChamber) params.chamber_id = activeChamber.id;
    if (q.trim()) params.search = q;

    const data = await apiGet('/api/inventory', params);
    let items = data || [];

    if (sku.trim()) {
      const sq = sku.toLowerCase();
      items = items.filter((inv: any) => (inv.sku || '').toLowerCase().includes(sq));
    }
    if (cat) {
      items = items.filter((inv: any) => inv.category_id === cat);
    }
    if (owner) {
      items = items.filter((inv: any) => inv.owner_id === owner);
    }
    if (rak) {
      items = items.filter((inv: any) =>
        matchAddressFilter(inv.address, chamberType, { rack: rak }),
      );
    }

    setResults(items.slice(0, 50));
  }

  async function handleSearch(q: string) {
    setSearch(q);
    await fetchInventory(q, skuFilter, catFilter, ownerFilter, rakFilter);
  }

  async function handleSkuFilter(sku: string) {
    setSkuFilter(sku);
    await fetchInventory(search, sku, catFilter, ownerFilter, rakFilter);
  }

  async function handleCatFilter(v: string) {
    setCatFilter(v);
    await fetchInventory(search, skuFilter, v, ownerFilter, rakFilter);
  }

  async function handleOwnerFilter(v: string) {
    setOwnerFilter(v);
    await fetchInventory(search, skuFilter, catFilter, v, rakFilter);
  }

  async function handleRakFilter(v: string) {
    setRakFilter(v);
    // Rak diparse dari address — ikut ditampilkan walau tanpa query teks
    await fetchInventory(search, skuFilter, catFilter, ownerFilter, v);
  }

  function selectItem(inv: Inventory) {
    setSelected(inv);
    setQtyOut(String(inv.qty));
    setResults([]);
    setSearch(inv.serial_no);
  }

  function resetForm() {
    setSelected(null);
    setSearch('');
    setQtyOut('');
    setRecipient('');
    setDoNumber('');
    setSkuFilter('');
    setCatFilter('');
    setOwnerFilter('');
    setRakFilter('');
    setResults([]);
  }

  // Konversi qty dari satuan bantu (mis. Pack) ke satuan inventory (mis.
  // Karton) lalu isi otomatis ke field Qty Keluar. Kalau hasil tidak bulat
  // (mis. minta 5 Pcs padahal 1 Karton = 20 Pcs), tetap ditampilkan supaya
  // user sadar ada sisa pecahan — bukan dibulatkan diam-diam.
  function applyHelperConversion() {
    if (!selected || !helperUnit || !helperQty) return;
    const qty = parseFloat(helperQty);
    if (!qty || qty <= 0) return;
    const converted = convertQty(convGraph, qty, helperUnit, selected.unit);
    if (converted === null) {
      alert('Konversi satuan untuk produk ini belum lengkap.');
      return;
    }
    setQtyOut(String(converted));
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!selected || !activeChamber) return;

    const qty = parseInt(qtyOut);
    if (!qty || qty < 1 || qty > selected.qty) {
      alert('Qty tidak valid');
      return;
    }

    // Gate: sesi opname masih berjalan — minta konfirmasi dulu sebelum ubah stok
    if (!opnameGate.proceed()) {
      pendingActionRef.current = () => handleSubmit();
      return;
    }

    setSaving(true);

    const { data, error } = await rpc('process_outbound', {
      p_inventory_id: selected.id,
      p_qty_out: qty,
      p_serial_no: selected.serial_no,
      p_product_name: selected.product_name,
      p_category_id: selected.category_id,
      p_unit: selected.unit,
      p_address: selected.address,
      p_recipient: recipient || null,
      p_do_number: doNumber || null,
      p_warehouse: warehouseCode,
      p_chamber_id: activeChamber.id,
      p_created_by: (session?.user as any)?.id || null,
      p_sku: (selected as any).sku || null,
      p_notes: notes || null,
    });

    if (error) {
      alert('Gagal proses: ' + error.message);
      setSaving(false);
      return;
    }

    const result = data as { success: boolean; message?: string };

    if (!result.success) {
      alert('Gagal: ' + result.message);
      setSaving(false);
      return;
    }

    resetForm();
    await loadHistory();
    alert('✅ Barang keluar berhasil dicatat!');
    setSaving(false);
  }

  if (!activeChamber) return <LoadingState />;

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Barang Keluar{' '}
            <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
              Manual Outbound
            </span>
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {chamberLabel}
          </div>
        </div>
        {!isOperator && (
          <div className="flex items-center gap-2">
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
            <a
              href="/do"
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-semibold"
              style={{
                border: '1px solid var(--accent)',
                color: 'var(--accent)',
                background: 'rgb(var(--accent-rgb) / .1)',
              }}
            >
              📄 Surat Pengambilan / Job Order
            </a>
          </div>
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
            Form Pengeluaran Barang
          </div>

          <div className="p-4 space-y-4">
            {/* Filter: Kategori + Pemilik + Rak + SKU + Pencarian */}
            <div>
              <div
                className="text-[11px] font-bold uppercase tracking-widest mb-2"
                style={{ color: 'var(--dim)' }}
              >
                Filter
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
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
                  options={owners.map((o) => ({
                    value: o.id,
                    label: o.code || o.name || '—',
                  }))}
                />
                <FilterSelect
                  label="Rak"
                  value={rakFilter}
                  onChange={handleRakFilter}
                  options={rakField?.opts ?? []}
                  formatOption={(v) => `Rak ${v}`}
                />
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Filter SKU
                  </label>
                  <div className="relative">
                    <input
                      value={skuFilter}
                      onChange={(e) => handleSkuFilter(e.target.value)}
                      placeholder="Ketik SKU..."
                      className="form-input w-full text-xs py-1.5"
                    />
                    {skuFilter && (
                      <button
                        type="button"
                        onClick={() => handleSkuFilter('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-xs"
                        style={{ color: 'var(--dim)' }}
                        aria-label="Hapus filter SKU"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
                <div className="col-span-2">
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Cari Serial / Alamat / Produk
                  </label>
                  <input
                    value={search}
                    onChange={(e) => handleSearch(e.target.value)}
                    placeholder="Ketik untuk mencari..."
                    className="form-input w-full text-xs py-1.5"
                  />
                </div>
              </div>
            </div>

            {/* Search Results */}
            {results.length > 0 && (
              <div className="space-y-1.5">
                {results.map((inv) => (
                  <div
                    key={inv.id}
                    onClick={() => selectItem(inv)}
                    className="flex items-center gap-3 p-2.5 rounded-lg cursor-pointer transition-all"
                    style={{
                      background: 'var(--panel2,var(--panel))',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <span className="font-sans text-xs" style={{ color: 'var(--accent2)' }}>
                      {inv.serial_no}
                    </span>
                    {(inv as any).sku && (
                      <span
                        className="text-[11px] px-1.5 py-0.5 rounded font-sans"
                        style={{
                          background: 'rgba(255,194,53,.1)',
                          border: '1px solid rgba(255,194,53,.3)',
                          color: 'var(--warn)',
                        }}
                      >
                        {(inv as any).sku}
                      </span>
                    )}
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

            {/* Selected Item Form */}
            {selected && (
              <div className="pt-4 space-y-4" style={{ borderTop: '1px solid var(--border)' }}>
                <div
                  className="p-3 rounded-lg"
                  style={{
                    background: 'rgb(var(--accent-rgb) / .05)',
                    border: '1px solid rgb(var(--accent-rgb) / .2)',
                  }}
                >
                  <div className="font-semibold">{selected.product_name}</div>
                  <div className="text-xs font-sans mt-0.5" style={{ color: 'var(--accent)' }}>
                    {selected.address} · SN: {selected.serial_no}
                  </div>
                  <div className="text-xs mt-0.5" style={{ color: 'var(--dim)' }}>
                    Tersedia: {selected.qty} {selected.unit}
                  </div>
                </div>

                <form onSubmit={handleSubmit}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                    <div>
                      <label
                        className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                        style={{ color: 'var(--dim)' }}
                      >
                        Qty Keluar *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        max={selected.qty}
                        value={qtyOut}
                        onChange={(e) => setQtyOut(e.target.value)}
                        required
                        className="form-input w-full"
                      />
                      {weightEstimateKg !== null && (
                        <div className="text-[11px] mt-1 font-sans" style={{ color: 'var(--dim)' }}>
                          ≈ {weightEstimateKg.toLocaleString('id-ID', { maximumFractionDigits: 2 })}{' '}
                          kg
                        </div>
                      )}
                      {convUnits.length > 0 && (
                        <div
                          className="mt-2 p-2 rounded-md flex items-end gap-2"
                          style={{
                            background: 'var(--panel2)',
                            border: '1px dashed var(--border)',
                          }}
                        >
                          <div className="flex-1">
                            <label
                              className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                              style={{ color: 'var(--dim)' }}
                            >
                              atau input dalam
                            </label>
                            <div className="flex gap-1">
                              <input
                                type="text"
                                inputMode="numeric"
                                value={helperQty}
                                onChange={(e) => setHelperQty(e.target.value)}
                                placeholder="Qty"
                                className="form-input text-xs py-1"
                                style={{ width: '70px' }}
                              />
                              <select
                                value={helperUnit}
                                onChange={(e) => setHelperUnit(e.target.value)}
                                className="form-input text-xs py-1 flex-1"
                              >
                                {convUnits.map((u) => (
                                  <option key={u} value={u}>
                                    {u}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={applyHelperConversion}
                            className="px-2 py-1.5 rounded text-[11px] font-semibold"
                            style={{
                              background: 'rgb(var(--accent-rgb) / .1)',
                              border: '1px solid var(--accent)',
                              color: 'var(--accent)',
                            }}
                          >
                            ⇄ Konversi
                          </button>
                        </div>
                      )}
                    </div>
                    <div>
                      <label
                        className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                        style={{ color: 'var(--dim)' }}
                      >
                        Tujuan / Penerima
                      </label>
                      <input
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                        placeholder="Nama penerima..."
                        className="form-input w-full"
                        style={{
                          background: 'var(--panel2)',
                          border: '1px solid var(--border)',
                          color: 'var(--text)',
                        }}
                      />
                    </div>
                    <div>
                      <label
                        className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                        style={{ color: 'var(--dim)' }}
                      >
                        No. DO / Ref
                      </label>
                      <input
                        value={doNumber}
                        onChange={(e) => setDoNumber(e.target.value)}
                        placeholder="Nomor DO..."
                        className="form-input w-full"
                        style={{
                          background: 'var(--panel2)',
                          border: '1px solid var(--border)',
                          color: 'var(--text)',
                        }}
                      />
                    </div>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Catatan (opsional)"
                      rows={2}
                      className="w-full px-3 py-2 rounded text-sm"
                      style={{
                        background: 'var(--panel2)',
                        border: '1px solid var(--border)',
                        color: 'var(--text)',
                      }}
                    />
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-md text-sm font-semibold"
                      style={{
                        background: 'rgba(255,92,53,.08)',
                        border: '1px solid var(--accent3)',
                        color: 'var(--accent3)',
                        opacity: saving ? 0.6 : 1,
                      }}
                    >
                      🚛 Proses Pengeluaran
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(null);
                        setSearch('');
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
              </div>
            )}
          </div>
        </div>
      )}
      {/* History */}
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
          Riwayat Keluar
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
                {['Waktu', 'Serial No', 'sku', 'Produk', 'Qty', 'Alamat', 'Tujuan', 'DO'].map(
                  (h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                      style={{ color: 'var(--text2)' }}
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center" style={{ color: 'var(--dim)' }}>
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
                      title={h.product_name ?? undefined}
                    >
                      {h.product_name}
                    </td>
                    <td className="px-3 py-2 font-sans">{h.qty}</td>
                    <td
                      className="px-3 py-2 font-sans font-semibold text-[11px]"
                      style={{ color: 'var(--accent)' }}
                    >
                      {h.address}
                    </td>
                    <td
                      className="px-3 py-2 max-w-[150px] truncate"
                      title={h.recipient || undefined}
                    >
                      {h.recipient || '—'}
                    </td>
                    <td className="px-3 py-2 font-sans text-[11px] whitespace-nowrap">
                      {h.do_number || '—'}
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
        mode="outbound"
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
