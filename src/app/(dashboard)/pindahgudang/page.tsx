'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import {
  generateToken,
  generateTransferCode,
  confirmTransferOut,
  isCentralWarehouse,
} from '@/lib/transferUtils';
import { addMonths, format, differenceInDays, parseISO } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import type { Category, Inventory, Location, Product, Owner } from '@/types';
import LoadingState from '@/components/LoadingState';
import {
  ClipboardList,
  FileText,
  Map,
  Package,
  PackageCheck,
  RefreshCw,
  Search,
  Truck,
  X,
} from 'lucide-react';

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
  } catch {
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return '—';
      return format(date, 'dd/MM/yy', { locale: idLocale });
    } catch {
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

function escapeHtml(str: string | null | undefined): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface SelectedItem {
  inv: Inventory;
  qty: number;
  // Chamber sumber tempat barang ini dicari/diambil — memungkinkan satu
  // pengiriman berisi barang dari beberapa chamber berbeda dalam satu
  // lokasi asal yang sama.
  chamberId: string;
  chamberCode: string;
}

// ── Item "Input Manual": dipakai gudang pusat (Jombang) untuk kirim barang
// tanpa acuan data stok sistem (karena penerapan WMS di sana belum presisi
// per slot/inventory). Qty & data produk diisi bebas oleh user. ──
interface ManualItem {
  clientId: string;
  product_id: string | null;
  product_name: string;
  sku: string | null;
  category_id: string | null;
  unit: string;
  qty: number;
  exp_date: string | null;
  batch_no: string | null;
  owner_id: string | null;
  owner_code: string | null;
}

interface PrintSnapshot {
  code: string;
  token: string;
  fromLocationName: string;
  fromChamberCode: string;
  toLocationName: string;
  notes: string;
  createdAt: Date;
  systemItems: SelectedItem[];
  manualItems: ManualItem[];
}

const EXP_QUICK_MONTHS = [8, 9, 10, 11, 12];

export default function TransferPage() {
  const { data: session } = useSession();
  const router = useRouter();
  const {
    activeLocation,
    activeChamber,
    chambers,
    userRole,
    loading: chamberLoading,
  } = useChamber();

  const localChambers = chambers.filter((c) => c.location_id === activeLocation?.id);
  const [searchChamberId, setSearchChamberId] = useState<string>('');

  useEffect(() => {
    if (activeChamber) setSearchChamberId(activeChamber.id);
  }, [activeChamber]);

  const isCentral = isCentralWarehouse(activeLocation);
  const [allLocations, setAllLocations] = useState<Location[]>([]);
  const [loadingLocations, setLoadingLocations] = useState(true);

  const [toLocationId, setToLocationId] = useState('');
  const [notes, setNotes] = useState('');

  // ── Mode "Cari dari Stok Sistem" ──
  const [searchQuery, setSearchQuery] = useState('');
  const [searchUnitFilter, setSearchUnitFilter] = useState('');
  const [searchCategoryFilter, setSearchCategoryFilter] = useState('');
  const [searchResults, setSearchResults] = useState<Inventory[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedItems, setSelectedItems] = useState<SelectedItem[]>([]);
  const searchReqIdRef = useRef(0);

  // ── Mode "Input Manual" (khusus gudang pusat) ──
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [manualItems, setManualItems] = useState<ManualItem[]>([]);
  const [manualProductQuery, setManualProductQuery] = useState('');
  const [manualProductId, setManualProductId] = useState<string | null>(null);
  const [manualCategoryId, setManualCategoryId] = useState<string | null>(null);
  const [manualSku, setManualSku] = useState('');
  const [manualUnit, setManualUnit] = useState('');
  const [manualQty, setManualQty] = useState<string>('1');
  const [manualExpDate, setManualExpDate] = useState('');
  const [manualBatchNo, setManualBatchNo] = useState('');
  const [owners, setOwners] = useState<Owner[]>([]);
  const [manualOwnerId, setManualOwnerId] = useState('');

  const [loading, setLoading] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [transferCode, setTransferCode] = useState<string | null>(null);
  const [printSnapshot, setPrintSnapshot] = useState<PrintSnapshot | null>(null);
  // Index hasil pencarian yang sedang difokus (navigasi keyboard), null = tidak ada.
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const searchResultsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (highlightedIndex == null || !searchResultsRef.current) return;
    const item = searchResultsRef.current.children[highlightedIndex];
    if (item) item.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex]);

  useEffect(() => {
    async function fetchLocations() {
      setLoadingLocations(true);
      try {
        const data = await apiGet<Location[]>('/api/locations');
        setAllLocations(data ?? []);
      } finally {
        setLoadingLocations(false);
      }
    }
    fetchLocations();
  }, []);

  useEffect(() => {
    if (!activeLocation?.id) return;
    async function fetchOwners() {
      // Pengirim = lokasi aktif; pemilik Input Manual harus terdaftar di lokasi ini.
      const rows = await apiGet<Owner[]>('/api/owners', {
        active: 'true',
        location_id: activeLocation?.id,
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
  }, [activeLocation?.id]);

  useEffect(() => {
    if (!isCentral) return;
    async function fetchProductsAndCategories() {
      const [prods, cats] = await Promise.all([
        apiGet<Product[]>('/api/products', { active: 'true' }),
        apiGet<Category[]>('/api/categories'),
      ]);
      setProducts(prods ?? []);
      setCategories(cats ?? []);
    }
    fetchProductsAndCategories();
  }, [isCentral]);

  const searchInventory = useCallback(
    async (q: string) => {
      const reqId = ++searchReqIdRef.current;
      if (!q.trim() || !searchChamberId) {
        setSearchResults([]);
        setSearching(false);
        return;
      }
      setSearching(true);
      try {
        const data = await apiGet<Inventory[]>(
          `/api/inventory?chamber_id=${searchChamberId}&search=${encodeURIComponent(q)}&min_qty=1&limit=100&include_recommendation=true`,
        );
        if (reqId !== searchReqIdRef.current) return;
        const rows = data ?? [];

        const filtered = rows
          .filter((r: any) => {
            if (searchUnitFilter && searchUnitFilter.trim() && r.unit !== searchUnitFilter)
              return false;
            if (
              searchCategoryFilter &&
              searchCategoryFilter.trim() &&
              r.category_id !== searchCategoryFilter
            )
              return false;
            return true;
          })
          .sort(
            (a: any, b: any) =>
              (a.recommendation_qty_distance ?? Number.POSITIVE_INFINITY) -
              (b.recommendation_qty_distance ?? Number.POSITIVE_INFINITY),
          );
        setSearchResults(filtered);
      } finally {
        if (reqId === searchReqIdRef.current) {
          setSearching(false);
        }
      }
    },
    [searchChamberId, searchUnitFilter, searchCategoryFilter],
  );

  useEffect(() => {
    const t = setTimeout(() => searchInventory(searchQuery), 300);
    return () => clearTimeout(t);
  }, [searchQuery, searchInventory, searchUnitFilter, searchCategoryFilter]);

  // Reset fokus keyboard saat hasil pencarian berubah.
  useEffect(() => {
    setHighlightedIndex(null);
  }, [searchResults]);

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (searchResults.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev == null ? 0 : Math.min(prev + 1, searchResults.length - 1),
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev == null ? searchResults.length - 1 : Math.max(prev - 1, 0),
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex != null && searchResults[highlightedIndex]) {
        addItem(searchResults[highlightedIndex]);
        setHighlightedIndex(null);
      }
    } else if (e.key === 'Escape') {
      setHighlightedIndex(null);
    }
  }

  function addItem(inv: Inventory) {
    if (selectedItems.find((i) => i.inv.id === inv.id)) return;
    const ch = localChambers.find((c) => c.id === searchChamberId);

    const safeQty = Number.isFinite(inv.qty) && inv.qty > 0 ? inv.qty : 1;
    setSelectedItems((prev) => [
      ...prev,
      { inv, qty: safeQty, chamberId: searchChamberId, chamberCode: ch?.code ?? '—' },
    ]);
    setSearchQuery('');
    setSearchResults([]);
  }

  function updateQty(invId: string, raw: string) {
    setSelectedItems((prev) =>
      prev.map((i) => {
        if (i.inv.id !== invId) return i;
        const n = Number(raw);
        const safe = Number.isFinite(n) ? n : 1;
        return { ...i, qty: Math.min(i.inv.qty, Math.max(1, safe)) };
      }),
    );
  }

  function removeItem(invId: string) {
    setSelectedItems((prev) => prev.filter((i) => i.inv.id !== invId));
  }

  // ── Saran produk master untuk Input Manual (client-side filter, tetap
  // boleh diketik bebas kalau produknya belum ada di master) ──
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

  // ── Tombol cepat "+N bulan" untuk exp date, mengacu ke tanggal hari ini ──
  function setExpQuickMonths(months: number) {
    const d = addMonths(new Date(), months);
    setManualExpDate(format(d, 'yyyy-MM-dd'));
    setSubmitError('');
  }

  function addManualItem() {
    const name = manualProductQuery.trim();
    if (!name) return;
    if (!manualUnit.trim()) return;
    if (!manualExpDate.trim()) {
      setSubmitError('Tanggal kedaluwarsa wajib diisi untuk barang Input Manual.');
      return;
    }
    const qtyNum = Number(manualQty);
    const safeQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;

    setManualItems((prev) => [
      ...prev,
      {
        clientId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        product_id: manualProductId,
        product_name: name,
        sku: manualSku.trim() || null,
        category_id: manualCategoryId,
        unit: manualUnit.trim(),
        qty: safeQty,
        exp_date: manualExpDate || null,
        batch_no: manualBatchNo.trim() || null,
        owner_id: manualOwnerId || null,
        owner_code: owners.find((o) => o.id === manualOwnerId)?.code ?? null,
      },
    ]);
    resetManualForm();
  }

  function updateManualQty(clientId: string, raw: string) {
    setManualItems((prev) =>
      prev.map((m) => {
        if (m.clientId !== clientId) return m;
        const n = Number(raw);
        const safe = Number.isFinite(n) && n > 0 ? n : 1;
        return { ...m, qty: safe };
      }),
    );
  }

  function removeManualItem(clientId: string) {
    setManualItems((prev) => prev.filter((m) => m.clientId !== clientId));
  }

  const totalItemCount = selectedItems.length + manualItems.length;
  const isManualFormInvalid =
    !manualProductQuery.trim() || !manualUnit.trim() || !manualExpDate.trim();

  async function handleSaveDraft() {
    if (!activeLocation || !activeChamber || totalItemCount === 0) return;
    if (!session?.user?.id) {
      setSubmitError('Tidak terautentikasi. Silakan login ulang.');
      return;
    }

    setSavingDraft(true);
    setSubmitError('');
    try {
      const token = generateToken();
      const code = generateTransferCode();

      const systemItems = selectedItems.map(({ inv, qty, chamberId }) => ({
        inventory_id: inv.id,
        serial_no: inv.serial_no,
        product_id: inv.product_id,
        product_name: inv.product_name,
        sku: inv.sku ?? null,
        category_id: inv.category_id,
        qty_transfer: qty,
        unit: inv.unit,
        exp_date: inv.exp_date,
        batch_no: inv.batch_no,
        address_from: inv.address,
        chamber_from_id: chamberId,
      }));

      const manualPayloadItems = manualItems.map((m) => ({
        inventory_id: null,
        serial_no: null,
        product_id: m.product_id,
        product_name: m.product_name,
        sku: m.sku,
        category_id: m.category_id,
        qty_transfer: m.qty,
        unit: m.unit,
        exp_date: m.exp_date,
        batch_no: m.batch_no,
        address_from: null,
        owner_id: m.owner_id,
      }));

      const transfer = await apiPost('/api/warehouse-transfers', {
        transfer_code: code,
        token,
        from_location_id: activeLocation.id,
        to_location_id: toLocationId || null,
        from_chamber_id: activeChamber.id,
        notes,
        created_by: (session.user as any).id,
        items: [...systemItems, ...manualPayloadItems],
      });

      setSelectedItems([]);
      setManualItems([]);
      setNotes('');
      setToLocationId('');
      router.push(`/pindahgudang/draft?id=${transfer.id}`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setSubmitError(`Gagal menyimpan draft: ${msg}`);
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleSubmit() {
    if (!activeLocation || !activeChamber || !toLocationId || totalItemCount === 0) return;
    if (!session?.user?.id) {
      setSubmitError('Tidak terautentikasi. Silakan login ulang.');
      return;
    }

    setLoading(true);
    setSubmitError('');
    let createdTransferId: string | null = null;
    try {
      const token = generateToken();
      const code = generateTransferCode();

      const systemItems = selectedItems.map(({ inv, qty, chamberId }) => ({
        inventory_id: inv.id,
        serial_no: inv.serial_no,
        product_id: inv.product_id,
        product_name: inv.product_name,
        sku: inv.sku ?? null,
        category_id: inv.category_id,
        qty_transfer: qty,
        unit: inv.unit,
        exp_date: inv.exp_date,
        batch_no: inv.batch_no,
        address_from: inv.address,
        chamber_from_id: chamberId,
      }));

      const manualPayloadItems = manualItems.map((m) => ({
        inventory_id: null,
        serial_no: null,
        product_id: m.product_id,
        product_name: m.product_name,
        sku: m.sku,
        category_id: m.category_id,
        qty_transfer: m.qty,
        unit: m.unit,
        exp_date: m.exp_date,
        batch_no: m.batch_no,
        address_from: null, // tanpa lokasi — Input Manual
        owner_id: m.owner_id,
      }));

      const transfer = await apiPost('/api/warehouse-transfers', {
        transfer_code: code,
        token,
        from_location_id: activeLocation.id,
        to_location_id: toLocationId,
        from_chamber_id: activeChamber.id,
        notes,
        created_by: (session.user as any).id,
        items: [...systemItems, ...manualPayloadItems],
      });
      createdTransferId = transfer.id;

      await confirmTransferOut(transfer.id);

      // ── Simpan snapshot SEBELUM state item dibersihkan, supaya rincian
      // masih bisa dicetak di layar sukses ──
      setPrintSnapshot({
        code,
        token,
        fromLocationName: activeLocation.name,
        fromChamberCode: activeChamber.code,
        toLocationName: otherLocations.find((l) => l.id === toLocationId)?.name ?? '—',
        notes,
        createdAt: new Date(),
        systemItems: selectedItems,
        manualItems: manualItems,
      });

      setGeneratedToken(token);
      setTransferCode(code);
      setSelectedItems([]);
      setManualItems([]);
      setNotes('');
      setToLocationId('');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setSubmitError(
        createdTransferId
          ? `Gagal memproses stok keluar: ${msg}. Transfer tersimpan sebagai draft (kode belum dikonfirmasi) — cek menu Riwayat, dan hubungi admin bila perlu dibatalkan.`
          : `Gagal membuat transfer: ${msg}`,
      );
    } finally {
      setLoading(false);
    }
  }

  // ── Cetak rincian pindah gudang + token, untuk diberikan ke sopir ──
  function printShipmentDetail() {
    if (!printSnapshot) return;
    const s = printSnapshot;
    const allRows = [
      ...s.systemItems.map(({ inv, qty }) => ({
        product_name: `${inv.product_name}${inv.owner_code ? ` [${inv.owner_code}]` : ''}`,
        sku: inv.sku ?? '—',
        qty,
        unit: inv.unit,
        batch_no: inv.batch_no ?? '—',
        exp_date: inv.exp_date,
        source: 'Stok Sistem',
      })),
      ...s.manualItems.map((m) => ({
        product_name: `${m.product_name}${m.owner_code ? ` [${m.owner_code}]` : ''}`,
        sku: m.sku ?? '—',
        qty: m.qty,
        unit: m.unit,
        batch_no: m.batch_no ?? '—',
        exp_date: m.exp_date,
        source: 'Input Manual',
      })),
    ];

    const rowsHtml = allRows
      .map((r, idx) => {
        let formattedExp = '—';
        if (r.exp_date) {
          try {
            formattedExp = format(parseISO(r.exp_date), 'dd/MM/yyyy');
          } catch {
            formattedExp = r.exp_date;
          }
        }
        return `<tr>
            <td style="text-align:center">${idx + 1}</td>
            <td>${escapeHtml(r.product_name)}</td>
            <td style="font-family:monospace">${escapeHtml(r.sku)}</td>
            <td style="text-align:center;font-weight:700">${r.qty} ${escapeHtml(r.unit)}</td>
            <td>${escapeHtml(r.batch_no)}</td>
            <td style="text-align:center">${escapeHtml(formattedExp)}</td>
            <td style="text-align:center">${r.source === 'Input Manual' ? '<span style="color:#111;font-weight:300">Manual</span>' : '<span style="color:#111;font-weight:300">Sistem</span>'}</td>
        </tr>`;
      })
      .join('');

    const printTotalQtyByUnit = new globalThis.Map<string, number>();
    for (const row of allRows) {
      const unit = row.unit === 'Karton' ? 'Ctn' : row.unit || '—';
      printTotalQtyByUnit.set(unit, (printTotalQtyByUnit.get(unit) ?? 0) + row.qty);
    }
    const printTotalQty = Array.from(printTotalQtyByUnit.entries())
      .map(([unit, qty]) => `${qty} ${escapeHtml(unit)}`)
      .join(' | ');

    const win = window.open('', '_blank', 'width=1000,height=750');
    if (!win) {
      setSubmitError('Popup diblokir browser. Izinkan popup untuk mencetak surat jalan.');
      return;
    }
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Surat Jalan Pindah Gudang ${escapeHtml(s.code)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 9pt; color: #111; }
  .hdr { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:3px solid #111; padding-bottom:10px; margin-bottom:14px; }
  .hdr h1 { font-size:14pt; font-weight:900; margin:0; }
  .hdr p { font-size:8pt; color:#555; margin:2px 0 0; }
  .token-box { text-align:center; border:2px solid #111; border-radius:10px; padding:12px 20px; }
  .token-box .lbl { font-size:8pt; color:#111; text-transform:uppercase; letter-spacing:.05em; }
  .token-box .val { font-size:16pt; font-weight:500; letter-spacing:.2em; color:#92400e; }
  .meta-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px 20px; margin-bottom:14px; font-size:8pt; }
  .meta-grid .lbl { color:#666; font-size:8pt; text-transform:uppercase; letter-spacing:.03em; }
  table { width:100%; border-collapse:collapse; margin-bottom:14px; }
  thead { display: table-header-group; }
  th { background:#f0f0f0; padding:6px 6px; text-align:left; font-size:8pt; border-bottom:2px solid #999; }
  td { padding:5px 6px; border-bottom:1px solid #ddd; font-size:8pt; }
  .notes-box { border:1px solid #ddd; border-radius:6px; padding:8px 10px; font-size:8pt; margin-bottom:14px; }
  .sign3 { display:grid; grid-template-columns:1fr 1fr 1fr; gap:14px; margin-top:20px; page-break-inside:avoid; }
  .sign-box { text-align:center; font-size:8pt; }
  .sign-box .stitle { font-weight:600; font-size:8pt; margin-bottom:4px; padding:3px 6px; background:#f0f0f0;}
  .sign-box .sline { border-bottom:1px solid #111; height:60px; margin-bottom:4px; }
  .sign-box .slabel { font-size:8pt; color:#555; font-style:italic; }
  .foot { margin-top:14px; font-size:8pt; color:#888; border-top:1px solid #ccc; padding-top:5px; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>SURAT JALAN — PINDAH GUDANG</h1>
    <p>Kode Transfer: <strong>${escapeHtml(s.code)}</strong></p>
    <p>Dicetak: ${format(s.createdAt, 'd MMM yyyy HH:mm', { locale: idLocale })}</p>
  </div>
  <div class="token-box">
    <div class="lbl">Token Konfirmasi</div>
    <div class="val">${escapeHtml(s.token)}</div>
  </div>
</div>

<div class="meta-grid">
  <div>
    <div class="lbl">Dari Gudang</div>
    <div><strong>${escapeHtml(s.fromLocationName)}</strong> — Chamber ${escapeHtml(s.fromChamberCode)}</div>
  </div>
  <div>
    <div class="lbl">Ke Gudang</div>
    <div><strong>${escapeHtml(s.toLocationName)}</strong></div>
  </div>
</div>

${s.notes ? `<div class="notes-box"><strong>Catatan:</strong> ${escapeHtml(s.notes)}</div>` : ''}

<table>
  <thead><tr>
    <th style="width:4%">No</th><th style="width:28%">Produk</th><th style="width:12%">SKU</th>
    <th style="width:14%">Qty</th><th style="width:14%">Batch</th><th style="width:13%">Exp Date</th><th style="width:15%">Sumber</th>
  </tr></thead>
  <tbody>${rowsHtml}</tbody>
</table>

<div style="font-size:9pt;color:#555;margin-bottom:6px;">
  Total: <strong>${allRows.length} item</strong> · Total Qty: <strong>${printTotalQty}</strong>
</div>

<div class="sign3">
  <div class="sign-box">
    <div class="stitle">Pengirim</div>
    <div class="sline"></div>
    <div class="slabel">Nama &amp; Tanda Tangan</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Sopir / Ekspedisi</div>
    <div class="sline"></div>
    <div class="slabel">Nama, No. Kendaraan &amp; Tanda Tangan</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Penerima (Gudang Tujuan)</div>
    <div class="sline"></div>
    <div class="slabel">Nama &amp; Tanda Tangan</div>
  </div>
</div>

<div class="foot">
  Simpan surat jalan ini selama perjalanan. Token di atas wajib diberikan ke petugas gudang tujuan
  untuk konfirmasi penerimaan lewat menu Terima — Coldia WMS.
</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
    }, 500);
  }

  const otherLocations = allLocations.filter((l) => l.id !== activeLocation?.id);

  if (chamberLoading) {
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <LoadingState small />
      </div>
    );
  }

  if (userRole === 'operator') {
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">
          <X size={24} strokeWidth={2} aria-hidden="true" />
        </div>
        <div className="font-semibold">Akses ditolak</div>
        <div className="text-xs mt-1">
          Operator hanya bisa melihat riwayat pindah gudang. Halaman Kirim tidak tersedia untuk role
          ini.
        </div>
        <Link
          href="/pindahgudang/history"
          className="inline-block mt-4 px-4 py-2 rounded-md text-sm font-semibold"
          style={{
            background: 'rgb(var(--accent-rgb) / .1)',
            border: '1px solid var(--accent)',
            color: 'var(--accent)',
          }}
        >
          Buka Riwayat Pindah Gudang
        </Link>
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
          <div className="text-4xl mb-3">
            <PackageCheck size={32} strokeWidth={2} aria-hidden="true" />
          </div>
          <div className="text-lg font-bold mb-1" style={{ color: 'var(--accent2)' }}>
            Transfer berhasil dibuat
          </div>
          <div className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
            Kode: {transferCode}
          </div>
          <div
            className="text-5xl font-mono font-black mb-2"
            style={{ color: 'var(--accent)', letterSpacing: '0.2em' }}
          >
            {generatedToken}
          </div>
          <div className="text-xs mb-6" style={{ color: 'var(--dim)' }}>
            Berikan kode token ini ke gudang tujuan.
            <br />
            Token berlaku 7 hari.
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={() => navigator.clipboard.writeText(generatedToken)}
              className="px-4 py-2 rounded-md text-sm font-semibold inline-flex items-center gap-1.5"
              style={{
                background: 'rgb(var(--accent-rgb) / .1)',
                border: '1px solid var(--accent)',
                color: 'var(--accent)',
              }}
            >
              <ClipboardList size={14} strokeWidth={2} aria-hidden="true" />
              Salin Token
            </button>
            <button
              onClick={printShipmentDetail}
              className="px-4 py-2 rounded-md text-sm font-semibold inline-flex items-center gap-1.5"
              style={{
                background: 'rgba(0,255,157,.1)',
                border: '1px solid var(--accent2)',
                color: 'var(--accent2)',
              }}
            >
              <FileText size={14} strokeWidth={2} aria-hidden="true" />
              Cetak Surat Jalan
            </button>
            <button
              onClick={() => {
                setGeneratedToken(null);
                setPrintSnapshot(null);
              }}
              className="px-4 py-2 rounded-md text-sm"
              style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
            >
              Buat Transfer Baru
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeLocation || !activeChamber) {
    return <LoadingState />;
  }

  return (
    <div className="p-6 space-y-5">
      <div>
        <h1
          className="text-base font-bold tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Pindah Gudang — Kirim
        </h1>
        <p
          className="text-xs mt-1 flex items-center flex-wrap gap-2"
          style={{ color: 'var(--dim)' }}
        >
          <span>
            Dari:{' '}
            <span style={{ color: 'var(--accent2)' }}>
              {activeLocation.name} — {activeChamber.code}
            </span>
          </span>
          {isCentral && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold"
              style={{
                background: 'rgba(255,194,53,.12)',
                border: '1px solid var(--warn)',
                color: 'var(--warn)',
              }}
            >
              <Package size={12} strokeWidth={2} aria-hidden="true" />
              Gudang Pusat
            </span>
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* ══ KOLOM KIRI: input gudang tujuan & tambah barang ══ */}
        <div className="space-y-5">
          {/* Gudang tujuan */}
          <div
            className="rounded-lg p-4"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <label
              className="block text-[11px] uppercase tracking-widest mb-2"
              style={{ color: 'var(--dim)' }}
            >
              Gudang Tujuan <span style={{ color: 'var(--accent3)' }}>*</span>
            </label>
            {loadingLocations ? (
              <div className="text-xs" style={{ color: 'var(--dim)' }}>
                <LoadingState small />
              </div>
            ) : otherLocations.length === 0 ? (
              <div className="text-xs" style={{ color: 'var(--warn)' }}>
                Belum ada gudang lain yang bisa dituju. Hubungi admin untuk menambahkan lokasi
                gudang.
              </div>
            ) : (
              <select
                value={toLocationId}
                onChange={(e) => setToLocationId(e.target.value)}
                className="form-input w-full"
              >
                <option value="">-- Pilih gudang tujuan --</option>
                {otherLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Cari barang dari stok sistem */}
          <div
            className="rounded-lg p-4"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <label
              className="flex items-center gap-1.5 text-[11px] uppercase tracking-widest mb-2"
              style={{ color: 'var(--dim)' }}
            >
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              Tambah Barang — Cari dari Stok Sistem
            </label>

            {localChambers.length > 1 && (
              <div className="mb-2">
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Chamber Sumber
                </label>
                <select
                  value={searchChamberId}
                  onChange={(e) => {
                    setSearchChamberId(e.target.value);
                    setSearchQuery('');
                    setSearchResults([]);
                  }}
                  className="form-input w-full text-xs"
                >
                  {localChambers.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.code}
                      {ch.name ? ` — ${ch.name}` : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] mt-1" style={{ color: 'var(--dim)' }}>
                  Ganti chamber di sini untuk menambah barang dari chamber lain ke pengiriman yang
                  sama.
                </p>
              </div>
            )}
            {categories.length > 0 && (
              <select
                value={searchCategoryFilter}
                onChange={(e) => {
                  setSearchCategoryFilter(e.target.value);
                  setSearchQuery('');
                  setSearchResults([]);
                }}
                className="form-input w-full text-xs mb-2"
              >
                <option value="">-- Semua Kategori --</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Cari alamat, nama produk, SKU, atau serial..."
              className="form-input w-full mb-2"
            />

            <select
              value={searchUnitFilter}
              onChange={(e) => {
                setSearchUnitFilter(e.target.value);
                setSearchQuery('');
                setSearchResults([]);
              }}
              className="form-input w-full text-xs mb-2"
            >
              <option value="">-- Semua Satuan --</option>
              <option value="Karton">Karton</option>
              <option value="Pack">Pack</option>
              <option value="Pcs">Pcs</option>
              <option value="Kg">Kg</option>
              <option value="Paket">Paket</option>
            </select>

            {searching && (
              <div className="text-[11px] px-1" style={{ color: 'var(--dim)' }}>
                Mencari...
              </div>
            )}
            {!searching && searchQuery.trim() && searchResults.length === 0 && (
              <div className="text-[11px] px-1" style={{ color: 'var(--dim)' }}>
                Tidak ada barang tersedia untuk &quot;{searchQuery}&quot; di chamber ini.
              </div>
            )}
            {searchResults.length > 0 && (
              <div
                ref={searchResultsRef}
                className="rounded-lg overflow-y-auto scrollbar-thin"
                style={{
                  border: '1px solid var(--border)',
                  maxHeight: '320px',
                  WebkitOverflowScrolling: 'touch',
                }}
              >
                {searchResults.map((inv, index) => {
                  const remaining = getRemainingDays(inv.exp_date);
                  const expColor = getExpColor(remaining);
                  const isHighlighted = highlightedIndex === index;
                  return (
                    <button
                      key={inv.id}
                      onClick={() => addItem(inv)}
                      onMouseMove={() => setHighlightedIndex(index)}
                      onMouseLeave={() => setHighlightedIndex(null)}
                      className="w-full px-3 py-2 text-left text-xs hover:opacity-80 transition-opacity flex items-center justify-between"
                      style={{
                        borderBottom: '1px solid var(--border)',
                        background: isHighlighted
                          ? 'rgb(var(--accent-rgb) / .15)'
                          : 'var(--panel2)',
                        border: isHighlighted
                          ? '1px solid rgb(var(--accent-rgb))'
                          : '1px solid var(--border)',
                        outline: isHighlighted ? '2px solid var(--accent)' : 'none',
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
                          <span style={{ color: expColor }}>{formatExpDate(inv.exp_date)}</span>
                        </div>
                        {(inv as any).recommendation_avg_daily_sales > 0 && (
                          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--dim)' }}>
                            ADS {(inv as any).recommendation_avg_daily_sales}/hari ·{' '}
                            {(inv as any).recommendation_stock_percentage}% total produk
                          </div>
                        )}
                      </div>
                      <div className="font-mono font-bold" style={{ color: 'var(--accent2)' }}>
                        {inv.qty} {inv.unit}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Input Manual — hanya untuk gudang pusat (Jombang) ── */}
          {isCentral && (
            <div
              className="rounded-lg p-4"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            >
              <label
                className="block text-[11px] uppercase tracking-widest mb-1"
                style={{ color: 'var(--accent)' }}
              >
                Pindah Gudang — Input Manual (Tanpa Stok Sistem)
              </label>
              <p className="text-[11px] mb-3" style={{ color: 'var(--dim)' }}>
                Khusus gudang pusat (Jombang): karena stok di sini belum tercatat presisi per slot,
                barang bisa diinput manual (tanpa perlu ada di data inventory) dan qty diisi bebas
                sesuai kondisi riil pindah gudang di lapangan.
              </p>

              <div className="space-y-2">
                <div className="relative">
                  <input
                    type="text"
                    value={manualProductQuery}
                    onChange={(e) => {
                      setManualProductQuery(e.target.value);
                      setManualProductId(null);
                    }}
                    placeholder="Cari produk"
                    className="form-input w-full text-xs"
                  />
                  {manualProductSuggestions.length > 0 && !manualProductId && (
                    <div
                      className="absolute left-0 right-0 mt-1 rounded-lg overflow-y-auto z-10 shadow-xl scrollbar-thin"
                      style={{
                        background: 'var(--panel2)',
                        border: '1px solid var(--border)',
                        maxHeight: '240px',
                        WebkitOverflowScrolling: 'touch',
                      }}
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
                    placeholder={manualProductId ? 'SKU' : 'SKU (opsional)'}
                    className="form-input w-full text-xs"
                    readOnly={Boolean(manualProductId)}
                  />
                  <select
                    value={manualUnit}
                    onChange={(e) => setManualUnit(e.target.value)}
                    className="form-input w-full text-xs"
                  >
                    <option value="" disabled hidden>
                      Pilih Satuan
                    </option>
                    {['Karton', 'Pack', 'Pcs', 'Kg', 'Paket'].map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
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
                  <label
                    className="block text-[11px] uppercase tracking-widest mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Tanggal Kedaluwarsa <span style={{ color: 'var(--accent3)' }}>*</span>
                  </label>
                  <input
                    type="date"
                    value={manualExpDate}
                    onChange={(e) => {
                      setManualExpDate(e.target.value);
                      setSubmitError('');
                    }}
                    title="Tanggal kedaluwarsa wajib untuk Input Manual"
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
                  disabled={isManualFormInvalid}
                  className="w-full py-2 rounded-md text-xs font-bold"
                  style={{
                    background: 'var(--panel)',
                    border: '1px solid var(--warn)',
                    color: 'var(--warn)',
                    opacity: isManualFormInvalid ? 0.5 : 1,
                  }}
                >
                  + Tambah ke Daftar Kirim
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ══ KOLOM KANAN: daftar item terpilih, catatan & submit ══ */}
        <div className="space-y-5 lg:sticky lg:top-4">
          {/* Item terpilih (stok sistem) — dikelompokkan per chamber sumber
                        supaya tidak membingungkan kalau ada barang dari beberapa
                        chamber berbeda dalam satu pengiriman yang sama */}
          {selectedItems.length > 0 && (
            <div
              className="rounded-lg overflow-hidden"
              style={{ border: '1px solid var(--border)' }}
            >
              <div
                className="px-4 py-2 text-[11px] font-bold uppercase tracking-widest flex items-center gap-1.5"
                style={{ background: 'var(--header)', color: 'var(--text2)' }}
              >
                <Search size={12} strokeWidth={2} aria-hidden="true" /> Dari Stok Sistem (
                {selectedItems.length} item)
              </div>
              {(() => {
                const chamberIds = Array.from(new Set(selectedItems.map((i) => i.chamberId)));
                const showChamberGroups = chamberIds.length > 1;
                return chamberIds.map((cid) => {
                  const itemsInChamber = selectedItems.filter((i) => i.chamberId === cid);
                  const code = itemsInChamber[0]?.chamberCode ?? '—';
                  return (
                    <div key={cid}>
                      {showChamberGroups && (
                        <div
                          className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-widest flex items-center gap-1.5"
                          style={{
                            background: 'rgb(var(--accent-rgb) / .06)',
                            color: 'var(--accent)',
                            borderBottom: '1px solid var(--border)',
                          }}
                        >
                          Chamber {code} ({itemsInChamber.length} item)
                        </div>
                      )}
                      {itemsInChamber.map(({ inv, qty, chamberCode }) => (
                        <div
                          key={inv.id}
                          className="px-4 py-3 flex items-center gap-3 flex-wrap"
                          style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                        >
                          <div className="flex-1 min-w-0">
                            <div
                              className="text-sm font-semibold truncate"
                              title={inv.product_name}
                            >
                              {inv.product_name}
                              {inv.owner_code && (
                                <span
                                  className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                                  style={{
                                    border: '1px solid var(--accent)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  {inv.owner_code}
                                </span>
                              )}
                            </div>
                            <div className="text-xs" style={{ color: 'var(--dim)' }}>
                              {inv.serial_no} · {inv.address}
                              {!showChamberGroups && (
                                <span
                                  className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                                  style={{
                                    background: 'rgb(var(--accent-rgb) / .1)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  {chamberCode}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs" style={{ color: 'var(--dim)' }}>
                              Maks: {inv.qty}
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={inv.qty}
                              value={qty}
                              onChange={(e) => updateQty(inv.id, e.target.value)}
                              className="form-input w-20 text-center"
                            />
                            <span className="text-xs" style={{ color: 'var(--dim)' }}>
                              {inv.unit}
                            </span>
                            <button
                              onClick={() => removeItem(inv.id)}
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
                  );
                });
              })()}
            </div>
          )}

          {/* Item terpilih (manual) */}
          {manualItems.length > 0 && (
            <div className="rounded-lg overflow-hidden" style={{ border: '1px solid var(--warn)' }}>
              <div
                className="px-4 py-2 text-[11px] font-bold uppercase tracking-widest"
                style={{ background: 'rgba(255,194,53,.1)', color: 'var(--warn)' }}
              >
                Manual — Tanpa Stok Sistem ({manualItems.length} item)
              </div>
              {manualItems.map((m) => (
                <div
                  key={m.clientId}
                  className="px-4 py-3 flex items-center gap-3 flex-wrap"
                  style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate">
                      {m.product_name}
                      {m.owner_code && (
                        <span
                          className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                          style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
                        >
                          {m.owner_code}
                        </span>
                      )}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--dim)' }}>
                      {m.sku ?? 'Tanpa SKU'} · {m.batch_no ? `Batch: ${m.batch_no}` : 'Tanpa batch'}{' '}
                      · {m.exp_date ? `Exp: ${m.exp_date}` : 'Tanpa exp date'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={m.qty}
                      onChange={(e) => updateManualQty(m.clientId, e.target.value)}
                      className="form-input w-20 text-center"
                    />
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      {m.unit}
                    </span>
                    <button
                      onClick={() => removeManualItem(m.clientId)}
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
          )}

          {totalItemCount === 0 && (
            <div
              className="rounded-lg p-6 text-center text-xs"
              style={{
                background: 'var(--panel)',
                border: '1px dashed var(--border)',
                color: 'var(--dim)',
              }}
            >
              Belum ada barang ditambahkan. Cari dari stok sistem
              {isCentral ? ' atau input manual' : ''} di sebelah kiri.
            </div>
          )}

          {/* Catatan */}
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

          {submitError && (
            <div
              className="p-3 rounded text-xs flex items-center gap-1.5"
              style={{
                background: 'rgba(255,92,53,.08)',
                border: '1px solid var(--accent3)',
                color: 'var(--accent3)',
              }}
            >
              <X size={14} strokeWidth={2} aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={handleSaveDraft}
              disabled={savingDraft || loading || totalItemCount === 0}
              className="flex-1 py-3 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-1.5"
              style={{
                background: 'transparent',
                border: '2px solid var(--border)',
                color:
                  savingDraft || loading || totalItemCount === 0 ? 'var(--dim)' : 'var(--text)',
                opacity: savingDraft || loading || totalItemCount === 0 ? 0.5 : 1,
              }}
            >
              {savingDraft ? (
                <>
                  <RefreshCw size={14} strokeWidth={2} aria-hidden="true" /> Menyimpan...
                </>
              ) : (
                <>
                  <FileText size={14} strokeWidth={2} aria-hidden="true" /> Simpan sebagai Draft
                </>
              )}
            </button>
            <button
              onClick={handleSubmit}
              disabled={loading || savingDraft || !toLocationId || totalItemCount === 0}
              className="flex-1 py-3 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-1.5"
              style={{
                background:
                  loading || savingDraft || !toLocationId || totalItemCount === 0
                    ? 'var(--border)'
                    : 'rgb(var(--accent-rgb) / .15)',
                border: '2px solid var(--accent)',
                color: 'var(--accent)',
                opacity: loading || savingDraft || !toLocationId || totalItemCount === 0 ? 0.5 : 1,
              }}
            >
              {loading ? (
                <>
                  <RefreshCw size={14} strokeWidth={2} aria-hidden="true" /> Memproses...
                </>
              ) : (
                <>
                  <Truck size={14} strokeWidth={2} aria-hidden="true" /> Proses Pindah Gudang (
                  {totalItemCount} item)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
