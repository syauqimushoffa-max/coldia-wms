'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import type { Category, Product, UnitConversion } from '@/types';
import { ScannerModal } from '@/components/scanner/ScannerModal';
import { useChamber } from '@/context/ChamberContext';
import LoadingState from '@/components/LoadingState';
import ReportMenuDropdown from '@/components/ReportMenuDropdown';

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export default function ProductsPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [catFilter, setCatFilter] = useState('');
  const [search, setSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanField, setScanField] = useState<'pm_barcode' | null>(null);

  // Category modal
  const [showCatModal, setShowCatModal] = useState(false);
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#fb923c');
  const [editCatId, setEditCatId] = useState<string | null>(null);

  // Product modal
  const [showProdModal, setShowProdModal] = useState(false);
  const [pmCat, setPmCat] = useState('');
  const [pmName, setPmName] = useState('');
  const [pmSku, setPmSku] = useState('');
  const [pmBarcode, setPmBarcode] = useState('');
  const [pmUnit, setPmUnit] = useState('Karton');
  const [pmIsi, setPmIsi] = useState('');
  const [pmBerat, setPmBerat] = useState('');
  const [editProdId, setEditProdId] = useState<string | null>(null);

  // ── Konversi Satuan (mis. 1 Karton = 12 Pack) — dikelola per produk lewat
  // /api/unit-conversions. Hanya untuk produk yang sudah tersimpan (perlu
  // product_id); produk baru harus disimpan dulu sebelum atur konversi.
  const [conversionRows, setConversionRows] = useState<UnitConversion[]>([]);
  const [convFrom, setConvFrom] = useState('Karton');
  const [convTo, setConvTo] = useState('');
  const [convFactor, setConvFactor] = useState('');
  const [savingConv, setSavingConv] = useState(false);

  // Produk mana saja yang sudah punya minimal 1 baris konversi satuan —
  // dipakai untuk badge "Konversi Tersedia" di daftar produk. Di-refresh
  // tiap kali loadAll() jalan, atau tiap kali tambah/hapus konversi.
  const [productIdsWithConversion, setProductIdsWithConversion] = useState<Set<string>>(new Set());

  // Id produk yang sedang di-toggle aktif/nonaktif (mencegah double klik).
  const [togglingId, setTogglingId] = useState<string | null>(null);

  async function loadConversions(productId: string) {
    const rows = await apiGet('/api/unit-conversions', { product_id: productId });
    // Hanya tampilkan baris milik produk ini sendiri (bukan default global)
    // supaya form kelola ini jelas: 1 produk 1 rantai satuan miliknya sendiri.
    setConversionRows((rows || []).filter((r: UnitConversion) => r.product_id === productId));
  }

  async function addConversionRow() {
    if (!editProdId || !convFrom.trim() || !convTo.trim() || !convFactor) return;
    const factor = Number(convFactor);
    if (!factor || factor <= 0) {
      alert('Faktor konversi harus angka lebih dari 0');
      return;
    }
    setSavingConv(true);
    try {
      await apiPost('/api/unit-conversions', {
        product_id: editProdId,
        from_unit: convFrom.trim(),
        to_unit: convTo.trim(),
        factor,
        sort_order: conversionRows.length,
      });
      setConvTo('');
      setConvFactor('');
      await loadConversions(editProdId);
      setProductIdsWithConversion((prev) => new Set(prev).add(editProdId));
    } catch (err: any) {
      // FIX: sebelumnya kegagalan simpan konversi tidak diberi tahu ke user
      // sama sekali (silent failure) — sekarang selalu tampil alert supaya
      // kegagalan kelihatan jelas, bukan cuma baris yang tidak muncul.
      alert(`❌ Gagal menyimpan konversi satuan: ${err?.message || 'Unknown error'}`);
    } finally {
      setSavingConv(false);
    }
  }

  async function deleteConversionRow(id: string) {
    if (!editProdId) return;
    setSavingConv(true);
    try {
      await apiDelete('/api/unit-conversions', { id });
      const rows = await apiGet('/api/unit-conversions', { product_id: editProdId });
      const own = (rows || []).filter((r: UnitConversion) => r.product_id === editProdId);
      setConversionRows(own);
      if (own.length === 0) {
        setProductIdsWithConversion((prev) => {
          const next = new Set(prev);
          next.delete(editProdId);
          return next;
        });
      }
    } catch (err: any) {
      alert(`❌ Gagal menghapus konversi satuan: ${err?.message || 'Unknown error'}`);
    } finally {
      setSavingConv(false);
    }
  }

  // Filter khusus produk yang isi/berat per carton-nya belum diisi.
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);

  // Import massal isi & berat per carton dari file Excel/CSV.
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ matched: number; skipped: number } | null>(
    null,
  );

  const COLORS = [
    '#fb923c',
    '#00ff9d',
    '#b06aff',
    '#63d4f5',
    '#ffc235',
    '#ff6baf',
    '#ff5c35',
    '#f5a623',
    '#4fc3f7',
    '#81c784',
    '#ce93d8',
  ];

  useEffect(() => {
    loadAll();
  }, []);

  async function loadAll() {
    const [catData, prodData, convIds] = await Promise.all([
      apiGet('/api/categories'),
      apiGet('/api/products', { with_category: 'true' }),
      apiGet('/api/unit-conversions', { list_product_ids: 'true' }),
    ]);
    setCategories(catData || []);
    setProducts(prodData || []);
    setProductIdsWithConversion(new Set<string>(convIds || []));
  }
  const { canAccess, loading: chamberLoading } = useChamber();

  if (chamberLoading) return <LoadingState />;

  if (!canAccess('products'))
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">🚫</div>
        <div className="font-semibold">Akses ditolak</div>
        <div className="text-xs mt-1">Anda tidak memiliki izin untuk mengakses halaman ini.</div>
      </div>
    );

  async function saveCat() {
    if (!catName.trim()) return;
    if (editCatId) {
      await apiPatch('/api/categories', { id: editCatId, name: catName, color: catColor });
    } else {
      await apiPost('/api/categories', { name: catName, color: catColor });
    }
    setShowCatModal(false);
    setCatName('');
    setCatColor('#fb923c');
    setEditCatId(null);
    loadAll();
  }

  async function deleteCat(id: string) {
    if (!confirm('Hapus kategori ini?')) return;
    await apiDelete('/api/categories', { id });
    loadAll();
  }

  async function saveProd() {
    if (!pmCat || !pmName.trim()) {
      alert('Isi semua field wajib');
      return;
    }
    const isiPerCarton = pmIsi.trim() === '' ? null : Number(pmIsi);
    const beratPerCarton = pmBerat.trim() === '' ? null : Number(pmBerat);
    if (editProdId) {
      await apiPatch('/api/products', {
        id: editProdId,
        category_id: pmCat,
        name: pmName,
        sku: pmSku || null,
        barcode: pmBarcode || null,
        default_unit: pmUnit,
        isi_per_carton: isiPerCarton,
        berat_per_carton: beratPerCarton,
      });
    } else {
      await apiPost('/api/products', {
        category_id: pmCat,
        name: pmName,
        sku: pmSku || null,
        barcode: pmBarcode || null,
        default_unit: pmUnit,
        isi_per_carton: isiPerCarton,
        berat_per_carton: beratPerCarton,
      });
    }
    setShowProdModal(false);
    resetProdForm();
    loadAll();
  }

  function resetProdForm() {
    setPmCat('');
    setPmName('');
    setPmSku('');
    setPmBarcode('');
    setPmUnit('Karton');
    setPmIsi('');
    setPmBerat('');
    setEditProdId(null);
    setConversionRows([]);
    setConvFrom('Karton');
    setConvTo('');
    setConvFactor('');
  }

  function openEditProd(p: Product) {
    setEditProdId(p.id);
    setPmCat(p.category_id || '');
    setPmName(p.name);
    setPmSku(p.sku || '');
    setPmBarcode(p.barcode || '');
    setPmUnit(p.default_unit);
    setPmIsi(p.isi_per_carton != null ? String(p.isi_per_carton) : '');
    setPmBerat(p.berat_per_carton != null ? String(p.berat_per_carton) : '');
    setConvFrom(p.default_unit || 'Karton');
    setConvTo('');
    setConvFactor('');
    loadConversions(p.id);
    setShowProdModal(true);
  }

  // Import massal isi/berat per carton dari Excel/CSV, matching by SKU
  // (kolom: sku, isi_per_carton, berat_per_carton — nama kolom fleksibel,
  // lihat parseImportRow). Produk yang SKU-nya tidak ketemu di master
  // dilewati (skipped), tidak membuat produk baru dari import ini.
  function parseImportRow(row: Record<string, unknown>) {
    const get = (keys: string[]) => {
      for (const k of Object.keys(row)) {
        if (keys.includes(k.trim().toLowerCase())) return row[k];
      }
      return undefined;
    };
    const sku = get(['sku']);
    const isi = get(['isi_per_carton', 'isi', 'isi/carton', 'isi per carton']);
    const berat = get(['berat_per_carton', 'berat', 'berat/carton', 'berat per carton']);
    return {
      sku: sku != null ? String(sku).trim() : '',
      isi: isi != null && isi !== '' ? Number(isi) : null,
      berat: berat != null && berat !== '' ? Number(berat) : null,
    };
  }

  async function handleImportFile(file: File) {
    setImporting(true);
    setImportResult(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

      const bySku = new Map(
        products.filter((p) => p.sku).map((p) => [p.sku!.trim().toLowerCase(), p]),
      );

      let matched = 0;
      let skipped = 0;
      for (const raw of rows) {
        const { sku, isi, berat } = parseImportRow(raw);
        if (!sku) {
          skipped++;
          continue;
        }
        const product = bySku.get(sku.toLowerCase());
        if (!product) {
          skipped++;
          continue;
        }
        if (isi === null && berat === null) {
          skipped++;
          continue;
        }

        await apiPatch('/api/products', {
          id: product.id,
          isi_per_carton: isi,
          berat_per_carton: berat,
        });
        matched++;
      }
      setImportResult({ matched, skipped });
      loadAll();
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = '';
    }
  }

  async function deleteProd(id: string) {
    if (!confirm('Hapus produk ini?')) return;
    await apiDelete('/api/products', { id });
    loadAll();
  }

  async function toggleProdActive(p: Product) {
    const next = p.is_active === false;
    if (
      !confirm(
        next
          ? `Aktifkan ${p.name}?`
          : `Nonaktifkan ${p.name}? Produk tidak akan muncul di pilihan form & scan sampai diaktifkan lagi.`,
      )
    )
      return;
    setTogglingId(p.id);
    try {
      await apiPatch('/api/products', { id: p.id, is_active: next });
      await loadAll();
    } catch (err: any) {
      alert(`Gagal mengubah status produk: ${err?.message || 'Unknown error'}`);
    } finally {
      setTogglingId(null);
    }
  }

  const sorted = [...products].sort((a, b) => {
    const catA = (a as any).category_name || '';
    const catB = (b as any).category_name || '';

    if (catA < catB) return -1;
    if (catA > catB) return 1;

    return a.name.localeCompare(b.name);
  });

  const filtered = sorted.filter((p) => {
    if (catFilter && p.category_id !== catFilter) return false;
    if (search && !p.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (onlyIncomplete && p.isi_per_carton != null && p.berat_per_carton != null) return false;
    return true;
  });

  function exportExcel() {
    if (!filtered.length) {
      alert('Tidak ada data');
      return;
    }
    const rows = filtered.map((p) => ({
      Kategori: (p as any).category_name || categories.find((c) => c.id === p.category_id)?.name || '',
      'Nama Produk': p.name,
      SKU: p.sku || '',
      Barcode: p.barcode || '',
      'Satuan Default': p.default_unit || '',
      'Isi per Carton': p.isi_per_carton ?? '',
      'Berat per Carton': p.berat_per_carton ?? '',
      Status: p.is_active ? 'Aktif' : 'Nonaktif',
      Dibuat: p.created_at ? new Date(p.created_at).toLocaleDateString('id-ID') : '',
      Diupdate: p.updated_at ? new Date(p.updated_at).toLocaleDateString('id-ID') : '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Master Produk');
    XLSX.writeFile(wb, `Master_Produk_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function printMaster() {
    if (!filtered.length) {
      alert('Tidak ada data');
      return;
    }
    const body = filtered
      .map((p, i) => {
        const kategori =
          (p as any).category_name || categories.find((c) => c.id === p.category_id)?.name || '';
        return `<tr>
          <td>${i + 1}</td>
          <td>${escapeHtml(kategori)}</td>
          <td>${escapeHtml(p.name)}</td>
          <td style="font-family:monospace;font-size:8pt">${escapeHtml(p.sku || '')}</td>
          <td style="font-family:monospace;font-size:8pt">${escapeHtml(p.barcode || '')}</td>
          <td>${escapeHtml(p.default_unit || '')}</td>
          <td style="text-align:center">${p.isi_per_carton ?? ''}</td>
          <td style="text-align:center">${p.berat_per_carton ?? ''}</td>
          <td>${p.is_active ? 'Aktif' : 'Nonaktif'}</td>
        </tr>`;
      })
      .join('');

    const win = window.open('', '_blank', 'width=1150,height=700');
    if (!win) {
      alert('Popup diblokir browser. Izinkan popup untuk mencetak.');
      return;
    }
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Master Produk</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: Arial, sans-serif; font-size: 9pt; color: #111; }
  .hdr { display:flex; justify-content:space-between; border-bottom:2px solid #111; padding-bottom:6px; margin-bottom:8px; }
  .hdr h1 { font-size:14pt; font-weight:900; margin:0; }
  .meta { text-align:right; font-size:9pt; color:#555; }
  table { width:100%; border-collapse:collapse; }
  th { background:#eee; padding:5px 6px; text-align:left; font-size:8.5pt; border-bottom:2px solid #333; white-space:nowrap; }
  td { padding:4px 6px; border-bottom:1px solid #ddd; font-size:8.5pt; }
  tr:nth-child(even) { background:#fafafa; }
</style>
</head><body>
<div class="hdr">
  <div><h1>MASTER PRODUK</h1><div>Daftar produk dan spesifikasi kemasan</div></div>
  <div class="meta">
    <div>Total: <strong>${filtered.length}</strong> produk</div>
    <div>Dicetak: ${new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</div>
  </div>
</div>
<table><thead><tr>
  <th>#</th><th>Kategori</th><th>Nama Produk</th><th>SKU</th><th>Barcode</th>
  <th>Satuan</th><th>Isi/Carton</th><th>Berat/Carton</th><th>Status</th>
</tr></thead><tbody>${body}</tbody></table>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 300);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Master Produk
        </h1>
        <div className="flex gap-2 items-center flex-wrap">
          <ReportMenuDropdown
            onExportExcel={exportExcel}
            onPrint={printMaster}
            canExport={filtered.length > 0}
          />
          <button
            onClick={() => setShowCatModal(true)}
            className="px-3 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgba(0,255,157,.08)',
              border: '1px solid var(--accent2)',
              color: 'var(--accent2)',
            }}
          >
            + Kategori
          </button>
          <button
            onClick={() => {
              resetProdForm();
              setShowProdModal(true);
            }}
            className="px-3 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .1)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            + Produk
          </button>
          <button
            onClick={() => importInputRef.current?.click()}
            disabled={importing}
            title="Import isi & berat per carton dari Excel/CSV (kolom: sku, isi_per_carton, berat_per_carton)"
            className="px-3 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .08)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
              opacity: importing ? 0.6 : 1,
            }}
          >
            {importing ? 'Mengimpor...' : '⭱ Import Isi & Berat'}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImportFile(file);
            }}
          />
        </div>
      </div>

      {importResult && (
        <div
          className="mb-4 px-4 py-2 rounded-md text-xs font-sans"
          style={{
            background: 'rgba(255,194,53,.08)',
            border: '1px solid #ffc235',
            color: '#ffc235',
          }}
        >
          Import selesai: {importResult.matched} produk diperbarui, {importResult.skipped} baris
          dilewati (SKU tidak cocok / kosong).
          <button
            onClick={() => setImportResult(null)}
            className="ml-2 opacity-70 hover:opacity-100"
            style={{ background: 'none', border: 'none', color: '#ffc235', cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Categories */}
      <details
        className="rounded-lg overflow-hidden mb-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <summary
          className="px-4 py-2.5 flex cursor-pointer items-center justify-between"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Daftar Kategori
          </span>
          <span className="font-sans text-[11px]" style={{ color: 'var(--text2)' }}>
            {categories.length} kategori
          </span>
        </summary>
        <div className="p-4">
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <div
                key={c.id}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full"
                style={{
                  background: c.color + '18',
                  border: `1px solid ${c.color}55`,
                }}
              >
                <span className="text-xs font-bold font-sans" style={{ color: c.color }}>
                  {c.name}
                </span>
                <button
                  onClick={() => {
                    setEditCatId(c.id);
                    setCatName(c.name);
                    setCatColor(c.color);
                    setShowCatModal(true);
                  }}
                  className="text-[11px] opacity-50 hover:opacity-100"
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: c.color,
                  }}
                >
                  ✏️
                </button>
                <button
                  onClick={() => deleteCat(c.id)}
                  className="text-[11px] opacity-50 hover:opacity-100"
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--accent3)',
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      </details>

      {/* Products */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Daftar Produk
          </span>
          <div className="flex gap-2">
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="form-input text-xs py-1"
              style={{ width: '140px' }}
            >
              <option value="">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari produk..."
              className="form-input text-xs py-1"
              style={{ width: '160px' }}
            />
            <label
              className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide cursor-pointer"
              style={{ color: 'var(--text2)' }}
            >
              <input
                type="checkbox"
                checked={onlyIncomplete}
                onChange={(e) => setOnlyIncomplete(e.target.checked)}
              />
              Belum Lengkap
            </label>
          </div>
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
                  'No',
                  'Kategori',
                  'Nama Produk',
                  'SKU',
                  'Barcode',
                  'Satuan',
                  'Isi/Ctn',
                  'Berat/Ctn',
                  'Status',
                  'Aksi',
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
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="px-3 py-8 text-center"
                    style={{ color: 'var(--dim)' }}
                  >
                    Tidak ada produk
                  </td>
                </tr>
              ) : (
                filtered.map((p, i) => {
                  const catName = (p as any).category_name as string | null;
                  const catColor = (p as any).category_color as string | null;
                  return (
                    <tr key={p.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                      <td className="px-3 py-2" style={{ color: 'var(--dim)' }}>
                        {i + 1}
                      </td>
                      <td className="px-3 py-2">
                        {catName && catColor && (
                          <span
                            className="px-1.5 py-0.5 rounded-full text-[11px] font-bold font-sans"
                            style={{
                              background: catColor + '22',
                              border: `1px solid ${catColor}66`,
                              color: catColor,
                            }}
                          >
                            {catName}
                          </span>
                        )}
                      </td>
                      <td
                        className="px-3 py-2 font-semibold"
                        style={{ color: p.is_active === false ? 'var(--dim)' : undefined }}
                      >
                        {p.name}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {p.sku || '—'}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {p.barcode || '—'}
                      </td>
                      <td className="px-3 py-2">{p.default_unit}</td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {p.isi_per_carton ?? '—'}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {p.berat_per_carton != null ? `${p.berat_per_carton} kg` : '—'}
                      </td>
                      {/* Status: nonaktif disembunyikan dari pilihan form & scan,
                          tapi tetap tampil di sini supaya bisa diaktifkan lagi. */}
                      <td
                        className="px-3 py-2 font-semibold whitespace-nowrap"
                        style={{ color: p.is_active === false ? 'var(--dim)' : 'var(--accent2)' }}
                      >
                        {p.is_active === false ? 'Nonaktif' : 'Aktif'}
                      </td>
                      <td className="px-3 py-2 flex gap-1">
                        <button
                          onClick={() => toggleProdActive(p)}
                          disabled={togglingId === p.id}
                          className="px-2 py-1 rounded text-[11px] whitespace-nowrap"
                          style={{
                            border: '1px solid var(--border)',
                            color: 'var(--text)',
                            opacity: togglingId === p.id ? 0.6 : 1,
                          }}
                        >
                          {p.is_active === false ? 'Aktifkan' : 'Nonaktifkan'}
                        </button>
                        <button
                          onClick={() => openEditProd(p)}
                          className="px-2 py-1 rounded text-[11px]"
                          style={{
                            border: '1px solid var(--border)',
                            color: 'var(--dim)',
                          }}
                        >
                          ✏️
                        </button>
                        <button
                          onClick={() => deleteProd(p.id)}
                          className="px-2 py-1 rounded text-[11px]"
                          style={{
                            border: '1px solid rgba(255,92,53,.3)',
                            color: 'var(--accent3)',
                          }}
                        >
                          🗑️
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Category Modal */}
      {showCatModal && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-4"
          style={{
            background: 'rgba(0,0,0,.75)',
            backdropFilter: 'blur(3px)',
          }}
        >
          <div
            className="w-full max-w-sm rounded-xl overflow-hidden"
            style={{
              background: 'var(--panel2)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="flex items-center justify-between px-4 py-3"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <span
                className="font-bold text-sm uppercase tracking-widest"
                style={{ color: 'var(--accent)' }}
              >
                {editCatId ? 'Edit' : '+'} Kategori
              </span>
              <button
                onClick={() => {
                  setShowCatModal(false);
                  setEditCatId(null);
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--dim)',
                  cursor: 'pointer',
                  fontSize: '1.1rem',
                }}
              >
                ✕
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Nama Kategori *
                </label>
                <input
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="Nama kategori..."
                  className="form-input w-full"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-2"
                  style={{ color: 'var(--dim)' }}
                >
                  Warna
                </label>
                <div className="flex gap-2 flex-wrap">
                  {COLORS.map((c) => (
                    <div
                      key={c}
                      onClick={() => setCatColor(c)}
                      className="w-6 h-6 rounded-full cursor-pointer transition-transform"
                      style={{
                        background: c,
                        border: catColor === c ? '2px solid #fff' : '2px solid transparent',
                        transform: catColor === c ? 'scale(1.2)' : 'scale(1)',
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div
              className="flex justify-end gap-2 px-4 py-3"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              <button
                onClick={saveCat}
                className="px-4 py-2 rounded text-sm font-semibold"
                style={{
                  background: 'rgba(0,255,157,.08)',
                  border: '1px solid var(--accent2)',
                  color: 'var(--accent2)',
                }}
              >
                Simpan
              </button>
              <button
                onClick={() => {
                  setShowCatModal(false);
                  setEditCatId(null);
                }}
                className="px-4 py-2 rounded text-sm font-semibold"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Product Modal */}
      {showProdModal && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-4"
          style={{
            background: 'rgba(0,0,0,.75)',
            backdropFilter: 'blur(3px)',
          }}
        >
          <div
            className="w-full max-w-md rounded-xl overflow-hidden"
            style={{
              background: 'var(--panel2)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="flex items-center justify-between px-4 py-3"
              style={{ borderBottom: '1px solid var(--border)' }}
            >
              <span
                className="font-bold text-sm uppercase tracking-widest"
                style={{ color: 'var(--accent)' }}
              >
                {editProdId ? 'Edit' : '+'} Produk
              </span>
              <button
                onClick={() => {
                  setShowProdModal(false);
                  resetProdForm();
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--dim)',
                  cursor: 'pointer',
                  fontSize: '1.1rem',
                }}
              >
                ✕
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Kategori *
                </label>
                <select
                  value={pmCat}
                  onChange={(e) => setPmCat(e.target.value)}
                  className="form-input w-full"
                >
                  <option value="">-- Pilih Kategori --</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Nama Produk *
                </label>
                <input
                  value={pmName}
                  onChange={(e) => setPmName(e.target.value)}
                  placeholder="Nama produk..."
                  className="form-input w-full"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    SKU
                  </label>
                  <input
                    value={pmSku}
                    onChange={(e) => setPmSku(e.target.value)}
                    placeholder="SKU-XXX-000"
                    className="form-input w-full"
                  />
                </div>
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Satuan Default
                  </label>
                  <select
                    value={pmUnit}
                    onChange={(e) => setPmUnit(e.target.value)}
                    className="form-input w-full"
                  >
                    {['Karton', 'Pack', 'Pcs', 'Kg', 'Paket'].map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Isi / Carton
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={pmIsi}
                    onChange={(e) => setPmIsi(e.target.value)}
                    placeholder="mis. 20"
                    className="form-input w-full"
                  />
                </div>
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Berat / Carton (kg)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={pmBerat}
                    onChange={(e) => setPmBerat(e.target.value)}
                    placeholder="mis. 10.5"
                    className="form-input w-full"
                  />
                </div>
              </div>
              <div className="text-[11px] leading-relaxed" style={{ color: 'var(--dim)' }}>
                Kosongkan dulu kalau datanya belum ada — bisa diisi belakangan lewat tombol{' '}
                <strong>Import Isi &amp; Berat</strong> atau diedit manual di sini.
              </div>

              {/* ── Konversi Satuan (mis. 1 Karton = 12 Pack) ────────────── */}
              <div
                className="p-3 rounded-lg space-y-2"
                style={{ background: 'var(--panel2)', border: '1px dashed var(--border)' }}
              >
                <div
                  className="text-[11px] uppercase tracking-widest font-semibold"
                  style={{ color: 'var(--dim)' }}
                >
                  Konversi Satuan
                </div>
                {!editProdId ? (
                  <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
                    Simpan produk ini dulu, baru bisa atur konversi satuannya (buka lagi lewat
                    tombol Edit).
                  </div>
                ) : (
                  <>
                    {conversionRows.length > 0 && (
                      <div className="space-y-1">
                        {conversionRows.map((c) => (
                          <div
                            key={c.id}
                            className="flex items-center justify-between px-2 py-1 rounded text-[11px] font-sans"
                            style={{
                              background: 'var(--panel)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <span>
                              1 {c.from_unit} = {c.factor} {c.to_unit}
                            </span>
                            <button
                              type="button"
                              onClick={() => deleteConversionRow(c.id)}
                              disabled={savingConv}
                              className="px-1.5 text-[11px]"
                              style={{ color: 'var(--accent3)' }}
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                        1
                      </span>
                      <input
                        value={convFrom}
                        onChange={(e) => setConvFrom(e.target.value)}
                        placeholder="Karton"
                        className="form-input text-xs py-1"
                        style={{ width: '80px' }}
                      />
                      <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                        =
                      </span>
                      <input
                        type="number"
                        min="0"
                        value={convFactor}
                        onChange={(e) => setConvFactor(e.target.value)}
                        placeholder="0"
                        className="form-input text-xs py-1"
                        style={{ width: '60px' }}
                      />
                      <input
                        value={convTo}
                        onChange={(e) => setConvTo(e.target.value)}
                        placeholder="Pack"
                        className="form-input text-xs py-1"
                        style={{ width: '80px' }}
                      />
                      <button
                        type="button"
                        onClick={addConversionRow}
                        disabled={savingConv}
                        className="px-2 py-1 rounded text-[11px] font-semibold"
                        style={{
                          background: 'rgb(var(--accent-rgb) / .1)',
                          border: '1px solid var(--accent)',
                          color: 'var(--accent)',
                        }}
                      >
                        + Tambah
                      </button>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
                      Bisa berjenjang, mis. tambah 1 Karton = 20 Pack, lalu 1 Pack = 6 Pcs —
                      otomatis dipakai sebagai rantai konversi Karton → Pack → Pcs.
                    </div>
                  </>
                )}
              </div>

              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Barcode Kemasan
                </label>
                <div className="flex gap-2">
                  <input
                    value={pmBarcode}
                    onChange={(e) => setPmBarcode(e.target.value)}
                    placeholder="Scan atau ketik barcode..."
                    className="form-input flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScanField('pm_barcode');
                      setScannerOpen(true);
                    }}
                    className="px-3 py-2 rounded text-sm font-semibold"
                    style={{
                      background: 'rgb(var(--accent-rgb) / .1)',
                      border: '1px solid var(--accent)',
                      color: 'var(--accent)',
                    }}
                  >
                    📷
                  </button>
                </div>
              </div>
            </div>
            <div
              className="flex justify-end gap-2 px-4 py-3"
              style={{ borderTop: '1px solid var(--border)' }}
            >
              <button
                onClick={saveProd}
                className="px-4 py-2 rounded text-sm font-semibold"
                style={{
                  background: 'rgb(var(--accent-rgb) / .1)',
                  border: '1px solid var(--accent)',
                  color: 'var(--accent)',
                }}
              >
                Simpan
              </button>
              <button
                onClick={() => {
                  setShowProdModal(false);
                  resetProdForm();
                }}
                className="px-4 py-2 rounded text-sm font-semibold"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      <ScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        mode="product"
        onBarcodeRaw={(code) => {
          setPmBarcode(code);
          setScannerOpen(false);
        }}
      />
    </div>
  );
}
