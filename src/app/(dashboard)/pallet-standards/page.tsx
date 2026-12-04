'use client';

export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { apiGet, apiPost } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import LoadingState from '@/components/LoadingState';
import { Plus, Trash2, Save, Info, Search } from 'lucide-react';

type StandardRow = { unit: string; qty: string };

const UNIT_SUGGESTIONS = ['KARTON', 'CTN', 'PACK', 'PCS', 'BOX', 'KG', 'SAK'];
const MAX_RENDER_PRODUCTS = 50;

function rowsSnapshot(list: StandardRow[]): string {
  return JSON.stringify(list);
}

function StandardChipsEditor({
  rows,
  onUpdate,
  onAdd,
  onRemove,
  placeholder,
  compact,
}: {
  rows: StandardRow[];
  onUpdate: (idx: number, patch: Partial<StandardRow>) => void;
  onAdd: () => void;
  onRemove: (idx: number) => void;
  placeholder: string;
  compact?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5 items-center">
      {rows.length === 0 && (
        <span className="text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
          {placeholder}
        </span>
      )}
      {rows.map((r, idx) => (
        <div
          key={idx}
          className="flex items-center gap-1 rounded-md px-1.5 py-1"
          style={{ border: '1px solid var(--border)', background: 'rgb(var(--accent-rgb) / .04)' }}
        >
          <input
            list="unit-presets"
            value={r.unit}
            onChange={(e) => onUpdate(idx, { unit: e.target.value.toUpperCase() })}
            placeholder="SATUAN"
            className={`form-input font-mono font-bold uppercase px-1.5 py-1 ${compact ? 'text-[11px] w-16' : 'text-[11px] w-20'}`}
            aria-label="Satuan"
          />
          <input
            type="number"
            min={1}
            value={r.qty}
            onChange={(e) => onUpdate(idx, { qty: e.target.value })}
            placeholder="0"
            className={`form-input tabular-nums text-right px-1.5 py-1 ${compact ? 'text-[11px] w-16' : 'text-[11px] w-20'}`}
            aria-label="Kapasitas per palet"
          />
          <span className="text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
            / palet
          </span>
          <button
            onClick={() => onRemove(idx)}
            className="p-1 rounded transition-colors hover:bg-white/5"
            style={{ color: 'var(--dim)' }}
            title="Hapus satuan ini"
            aria-label="Hapus satuan"
          >
            <Trash2 size={compact ? 12 : 13} />
          </button>
        </div>
      ))}
      <button
        onClick={onAdd}
        className="flex items-center gap-1 px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors"
        style={{ color: 'var(--accent)', border: '1px dashed var(--border)' }}
      >
        <Plus size={11} />
        Tambah
      </button>
    </div>
  );
}

export default function PalletStandardsPage() {
  const { canAccess, loading: chamberLoading } = useChamber();

  const [chambers, setChambers] = useState<any[]>([]);
  const [rows, setRows] = useState<Record<string, StandardRow[]>>({});
  const [savedSnapshot, setSavedSnapshot] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<Record<string, { kind: 'ok' | 'err'; text: string } | undefined>>(
    {},
  );
  const [loading, setLoading] = useState(true);

  // ── Standar produk (override per chamber) ──
  const [selChamId, setSelChamId] = useState('');
  const [products, setProducts] = useState<any[]>([]);
  const [productStd, setProductStd] = useState<Record<string, StandardRow[]>>({});
  const [productSnap, setProductSnap] = useState<Record<string, string>>({});
  const [savingProductId, setSavingProductId] = useState<string | null>(null);
  const [productMsg, setProductMsg] = useState<
    Record<string, { kind: 'ok' | 'err'; text: string } | undefined>
  >({});
  const [q, setQ] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [chamData, prodData]: any[] = await Promise.all([
        apiGet('/api/chambers'),
        apiGet('/api/products', { active: 'true' }).catch(() => []),
      ]);
      const list: any[] = Array.isArray(chamData) ? chamData : [];
      setChambers(list);
      setProducts(Array.isArray(prodData) ? prodData : []);

      const ids = list.map((c) => c.id).join(',');
      const stdData: any[] = ids
        ? await apiGet('/api/pallet-standards', { chamber_ids: ids }).catch(() => [])
        : [];
      const next: Record<string, StandardRow[]> = {};
      const snap: Record<string, string> = {};
      for (const c of list) {
        const mine = (Array.isArray(stdData) ? stdData : [])
          .filter((s: any) => s.chamber_id === c.id)
          .map((s: any) => ({
            unit: String(s.unit ?? '').trim().toUpperCase(),
            qty: String(s.max_qty ?? ''),
          }));
        next[c.id] = mine;
        snap[c.id] = JSON.stringify(mine);
      }
      setRows(next);
      setSavedSnapshot(snap);

      if (!selChamId && list.length > 0) setSelChamId(list[0].id);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Muat override produk setiap kali chamber terpilih berubah
  useEffect(() => {
    if (!selChamId) return;
    setProductMsg({});
    apiGet('/api/pallet-product-standards', { chamber_ids: selChamId })
      .then((stdData: any[]) => {
        const next: Record<string, StandardRow[]> = {};
        const snap: Record<string, string> = {};
        products.forEach((p) => {
          const mine = (Array.isArray(stdData) ? stdData : [])
            .filter((s: any) => s.product_id === p.id)
            .map((s: any) => ({
              unit: String(s.unit ?? '').trim().toUpperCase(),
              qty: String(s.max_qty ?? ''),
            }));
          next[p.id] = mine;
          snap[p.id] = rowsSnapshot(mine);
        });
        setProductStd(next);
        setProductSnap(snap);
      })
      .catch(() => {
        setProductStd({});
        setProductSnap({});
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selChamId]);

  const grouped = useMemo(() => {
    const map = new Map<
      string,
      { locationName: string; locationCode: string; chambers: any[] }
    >();
    for (const c of chambers) {
      const key = c.location_id ?? 'tanpa-lokasi';
      const entry: { locationName: string; locationCode: string; chambers: any[] } =
        map.get(key) ?? {
          locationName: c.location_name ?? 'Tanpa Lokasi',
          locationCode: c.location_code ?? '',
          chambers: [],
        };
      entry.chambers.push(c);
      map.set(key, entry);
    }
    return Array.from(map.values());
  }, [chambers]);

  const filteredProducts = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? products.filter(
          (p) =>
            p.name?.toLowerCase().includes(needle) || p.sku?.toLowerCase().includes(needle),
        )
      : products;
    return list;
  }, [products, q]);
  const visibleProducts = filteredProducts.slice(0, MAX_RENDER_PRODUCTS);

  // ── Editor chamber ──
  function updateRow(chamberId: string, idx: number, patch: Partial<StandardRow>) {
    setRows((prev) => {
      const list = [...(prev[chamberId] ?? [])];
      list[idx] = { ...list[idx], ...patch };
      return { ...prev, [chamberId]: list };
    });
  }

  function addRow(chamberId: string) {
    setRows((prev) => ({
      ...prev,
      [chamberId]: [...(prev[chamberId] ?? []), { unit: '', qty: '' }],
    }));
  }

  function removeRow(chamberId: string, idx: number) {
    setRows((prev) => ({
      ...prev,
      [chamberId]: (prev[chamberId] ?? []).filter((_, i) => i !== idx),
    }));
  }

  function isDirty(chamberId: string): boolean {
    return JSON.stringify(rows[chamberId] ?? []) !== (savedSnapshot[chamberId] ?? '[]');
  }

  async function saveChamber(chamberId: string) {
    const list = rows[chamberId] ?? [];
    const standards = list
      .map((r) => ({ unit: r.unit.trim().toUpperCase(), max_qty: Number(r.qty) }))
      .filter((s) => s.unit && Number.isFinite(s.max_qty) && s.max_qty > 0);

    setSavingId(chamberId);
    setMsg((prev) => ({ ...prev, [chamberId]: undefined }));
    try {
      await apiPost('/api/pallet-standards', { chamber_id: chamberId, standards });
      setSavedSnapshot((prev) => ({ ...prev, [chamberId]: JSON.stringify(list) }));
      setMsg((prev) => ({
        ...prev,
        [chamberId]: { kind: 'ok', text: `${standards.length} satuan tersimpan` },
      }));
    } catch (e) {
      setMsg((prev) => ({
        ...prev,
        [chamberId]: {
          kind: 'err',
          text: e instanceof Error ? e.message : 'Gagal menyimpan',
        },
      }));
    } finally {
      setSavingId(null);
    }
  }

  // ── Editor produk ──
  function updateProductRow(productId: string, idx: number, patch: Partial<StandardRow>) {
    setProductStd((prev) => {
      const list = [...(prev[productId] ?? [])];
      list[idx] = { ...list[idx], ...patch };
      return { ...prev, [productId]: list };
    });
  }

  function addProductRow(productId: string) {
    setProductStd((prev) => ({
      ...prev,
      [productId]: [...(prev[productId] ?? []), { unit: '', qty: '' }],
    }));
  }

  function removeProductRow(productId: string, idx: number) {
    setProductStd((prev) => ({
      ...prev,
      [productId]: (prev[productId] ?? []).filter((_, i) => i !== idx),
    }));
  }

  function isProductDirty(productId: string): boolean {
    return (
      JSON.stringify(productStd[productId] ?? []) !== (productSnap[productId] ?? '[]')
    );
  }

  async function saveProduct(productId: string) {
    const list = productStd[productId] ?? [];
    const standards = list
      .map((r) => ({ unit: r.unit.trim().toUpperCase(), max_qty: Number(r.qty) }))
      .filter((s) => s.unit && Number.isFinite(s.max_qty) && s.max_qty > 0);

    if (!selChamId) return;
    setSavingProductId(productId);
    setProductMsg((prev) => ({ ...prev, [productId]: undefined }));
    try {
      await apiPost('/api/pallet-product-standards', {
        chamber_id: selChamId,
        product_id: productId,
        standards,
      });
      setProductSnap((prev) => ({ ...prev, [productId]: rowsSnapshot(list) }));
      setProductMsg((prev) => ({
        ...prev,
        [productId]: { kind: 'ok', text: 'Tersimpan' },
      }));
    } catch (e) {
      setProductMsg((prev) => ({
        ...prev,
        [productId]: {
          kind: 'err',
          text: e instanceof Error ? e.message : 'Gagal menyimpan',
        },
      }));
    } finally {
      setSavingProductId(null);
    }
  }

  if (chamberLoading || loading) return <LoadingState fullScreen />;

  if (!canAccess('admin'))
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">🚫</div>
        <div className="font-semibold">Akses ditolak</div>
        <div className="text-xs mt-1">Halaman ini hanya untuk superadmin.</div>
      </div>
    );

  return (
    <div>
      <datalist id="unit-presets">
        {UNIT_SUGGESTIONS.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>

      <div className="mb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Standar Palet
          </h1>
          <div className="text-[11px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            Kapasitas palet per alamat untuk tiap satuan. Atur default per chamber, dan override
            per produk di chamber terpilih.
          </div>
        </div>
        <div
          className="flex items-start gap-1.5 max-w-xs text-[11px] font-sans rounded-md px-2.5 py-1.5"
          style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
        >
          <Info size={12} className="shrink-0 mt-0.5" />
          Produk tanpa override ikut standar chamber. Chamber tanpa satuan default → 50 (karton) /
          1 (lainnya).
        </div>
      </div>

      {grouped.length === 0 && (
        <div
          className="p-8 text-center rounded-lg text-sm"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            color: 'var(--dim)',
          }}
        >
          Belum ada chamber. Tambahkan chamber dulu di menu Setup Chamber.
        </div>
      )}

      {/* ── Default per chamber ── */}
      {grouped.length > 0 && (
        <div className="flex flex-col gap-4">
          {grouped.map((group) => (
            <section
              key={group.locationCode || group.locationName}
              className="rounded-lg overflow-hidden"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            >
              <div
                className="px-4 py-2 flex items-center gap-2"
                style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
              >
                <span
                  className="text-[11px] font-bold tracking-widest uppercase font-sans"
                  style={{ color: 'var(--text2)' }}
                >
                  {group.locationName}
                  {group.locationCode ? ` · ${group.locationCode}` : ''}
                </span>
              </div>
              <div className="p-3 flex flex-col gap-3">
                {group.chambers.map((ch) => {
                  const list = rows[ch.id] ?? [];
                  const dirty = isDirty(ch.id);
                  const m = msg[ch.id];
                  return (
                    <div
                      key={ch.id}
                      className="rounded-md p-3"
                      style={{ border: '1px solid var(--border)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <div className="flex items-baseline gap-2">
                          <span
                            className="font-mono font-bold text-sm"
                            style={{ color: 'var(--accent)' }}
                          >
                            {ch.code}
                          </span>
                          {ch.name && (
                            <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                              {ch.name}
                            </span>
                          )}
                          <span
                            className="text-[11px] uppercase tracking-widest font-sans font-bold px-1.5 py-0.5 rounded"
                            style={{ color: 'var(--dim)', border: '1px solid var(--border)' }}
                          >
                            Default
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {m && (
                            <span
                              className="text-[11px] font-sans"
                              style={{ color: m.kind === 'ok' ? '#34d399' : '#f87171' }}
                            >
                              {m.text}
                            </span>
                          )}
                          <button
                            onClick={() => saveChamber(ch.id)}
                            disabled={!dirty || savingId === ch.id}
                            className="px-3 py-1.5 rounded text-[11px] font-semibold flex items-center gap-1.5 transition-all"
                            style={{
                              border: '1px solid var(--accent)',
                              color: dirty ? 'var(--accent)' : 'var(--dim)',
                              background: dirty ? 'rgb(var(--accent-rgb) / .08)' : 'transparent',
                              opacity: !dirty || savingId === ch.id ? 0.5 : 1,
                              cursor: !dirty || savingId === ch.id ? 'default' : 'pointer',
                            }}
                          >
                            <Save size={12} />
                            {savingId === ch.id ? 'Menyimpan...' : 'Simpan'}
                          </button>
                        </div>
                      </div>

                      <StandardChipsEditor
                        rows={list}
                        placeholder="Belum ada satuan default. Produk di chamber ini ikut fallback (50/1)."
                        onUpdate={(idx, patch) => updateRow(ch.id, idx, patch)}
                        onAdd={() => addRow(ch.id)}
                        onRemove={(idx) => removeRow(ch.id, idx)}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* ── Override per produk ── */}
      {grouped.length > 0 && (
        <section
          className="mt-4 rounded-lg overflow-hidden"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <div
            className="px-4 py-2 flex flex-wrap items-center justify-between gap-2"
            style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
          >
            <div>
              <div
                className="text-[11px] font-bold tracking-widest uppercase font-sans"
                style={{ color: 'var(--text2)' }}
              >
                Override Produk
              </div>
              <div className="text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                Menang atas default chamber, khusus satuan ini.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="sel-chamber"
                className="text-[11px] font-sans uppercase tracking-widest font-bold"
                style={{ color: 'var(--dim)' }}
              >
                Chamber
              </label>
              <select
                id="sel-chamber"
                value={selChamId}
                onChange={(e) => setSelChamId(e.target.value)}
                className="form-input text-xs py-1.5"
                style={{ width: '220px' }}
              >
                {grouped.flatMap((g) =>
                  g.chambers.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {g.locationCode ? `${g.locationCode} — ` : ''}
                      {ch.code}
                      {ch.name ? ` (${ch.name})` : ''}
                    </option>
                  )),
                )}
              </select>
              <div className="relative">
                <Search
                  size={13}
                  className="absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--dim)' }}
                />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Cari nama / SKU produk..."
                  className="form-input text-xs py-1.5 pl-7"
                  style={{ width: '230px' }}
                  aria-label="Cari produk"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border)' }}>
                  <th
                    className="px-3 py-2 text-left text-[11px] uppercase tracking-widest font-sans"
                    style={{ color: 'var(--text2)' }}
                  >
                    Produk
                  </th>
                  <th
                    className="px-3 py-2 text-left text-[11px] uppercase tracking-widest font-sans w-24"
                    style={{ color: 'var(--text2)' }}
                  >
                    Satuan
                  </th>
                  <th
                    className="px-3 py-2 text-left text-[11px] uppercase tracking-widest font-sans"
                    style={{ color: 'var(--text2)' }}
                  >
                    Override per palet
                  </th>
                  <th
                    className="px-3 py-2 text-right text-[11px] uppercase tracking-widest font-sans w-40"
                    style={{ color: 'var(--text2)' }}
                  >
                    Simpan
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-3 py-6 text-center text-[11px]"
                      style={{ color: 'var(--dim)' }}
                    >
                      Tidak ada produk cocok dengan pencarian.
                    </td>
                  </tr>
                ) : (
                  visibleProducts.map((p) => {
                    const list = productStd[p.id] ?? [];
                    const dirty = isProductDirty(p.id);
                    const m = productMsg[p.id];
                    return (
                      <tr
                        key={p.id}
                        style={{ borderBottom: '1px solid rgba(13,48,85,.25)' }}
                      >
                        <td className="px-3 py-2 align-middle">
                          <div
                            className="font-semibold text-[11px] leading-snug max-w-[260px]"
                            style={{ color: 'var(--text)' }}
                            title={p.name}
                          >
                            {p.name}
                          </div>
                          <div
                            className="font-sans text-[11px]"
                            style={{ color: 'var(--dim)' }}
                          >
                            {p.sku || '-'}
                          </div>
                        </td>
                        <td
                          className="px-3 py-2 align-middle font-sans text-[11px]"
                          style={{ color: 'var(--text2)' }}
                        >
                          {p.default_unit || '-'}
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <StandardChipsEditor
                            rows={list}
                            compact
                            placeholder="Tidak ada override"
                            onUpdate={(idx, patch) => updateProductRow(p.id, idx, patch)}
                            onAdd={() => addProductRow(p.id)}
                            onRemove={(idx) => removeProductRow(p.id, idx)}
                          />
                        </td>
                        <td className="px-3 py-2 align-middle text-right">
                          <div className="inline-flex flex-col items-end gap-1">
                            <button
                              onClick={() => saveProduct(p.id)}
                              disabled={!dirty || savingProductId === p.id}
                              className="px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 transition-all"
                              style={{
                                border: '1px solid var(--accent)',
                                color: dirty ? 'var(--accent)' : 'var(--dim)',
                                background: dirty ? 'rgb(var(--accent-rgb) / .08)' : 'transparent',
                                opacity: !dirty || savingProductId === p.id ? 0.5 : 1,
                                cursor: !dirty || savingProductId === p.id ? 'default' : 'pointer',
                              }}
                            >
                              <Save size={11} />
                              {savingProductId === p.id ? 'Menyimpan...' : 'Simpan'}
                            </button>
                            {m && (
                              <span
                                className="text-[11px] font-sans"
                                style={{ color: m.kind === 'ok' ? '#34d399' : '#f87171' }}
                              >
                                {m.text}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            {filteredProducts.length > MAX_RENDER_PRODUCTS && (
              <div
                className="px-3 py-2 text-[11px] font-sans"
                style={{ borderTop: '1px solid var(--border)', color: 'var(--dim)' }}
              >
                Menampilkan {MAX_RENDER_PRODUCTS} dari {filteredProducts.length} produk. Perkecil
                pencarian untuk melihat sisanya.
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
