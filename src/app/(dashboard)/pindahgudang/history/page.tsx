'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { apiGet, apiDelete, apiPatch } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { getReceiptLabels } from '@/lib/transferUtils';
import { printMultipleLabels } from '@/lib/printLabel';
import type { WarehouseTransfer, WarehouseTransferItem, TransferReceivedLabel } from '@/types';
import { Center } from '@react-three/drei';
import LoadingState from '@/components/LoadingState';
import ReportMenuDropdown from '@/components/ReportMenuDropdown';

type Direction = 'all' | 'out' | 'in';
type StatusFilter = 'all' | 'draft' | 'in_transit' | 'received';

const STATUS_STYLE: Record<string, { bg: string; border: string; color: string; label: string }> = {
  draft: {
    bg: 'rgba(180,180,180,.12)',
    border: 'rgba(180,180,180,.4)',
    color: '#aaa',
    label: 'Draft',
  },
  in_transit: {
    bg: 'rgba(255,194,53,.12)',
    border: 'rgba(255,194,53,.4)',
    color: 'var(--accent2)',
    label: '🚚 On The Way',
  },
  received: {
    bg: 'rgba(0,255,157,.12)',
    border: 'rgba(0,255,157,.4)',
    color: 'var(--accent3)',
    label: '✅ Di Terima',
  },
};

function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  try {
    return format(new Date(d), 'd MMM yyyy HH:mm', { locale: id });
  } catch {
    return '—';
  }
}

type ItemGroup = {
  key: string;
  sku: string | null;
  product_name: string | null;
  unit: string | null;
  qtyTransferTotal: number;
  qtyReceivedTotal: number | null;
  hasManual: boolean;
  owner_code: string | null;
  items: WarehouseTransferItem[];
};

function groupItemsByProduct(items: WarehouseTransferItem[]): ItemGroup[] {
  const map = new Map<string, ItemGroup>();
  for (const it of items) {
    const normalizedName = (it.product_name ?? '').trim().toLowerCase();
    // Pemilik ikut menentukan grup: produk yang sama tapi beda pemilik
    // (perusahaan A vs B) TIDAK boleh digabung jadi satu baris ringkasan.
    const key = normalizedName
      ? `name:${normalizedName}|owner:${it.owner_id ?? ''}`
      : `id:${it.id}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        sku: it.sku,
        product_name: it.product_name,
        unit: it.unit,
        qtyTransferTotal: 0,
        qtyReceivedTotal: 0,
        hasManual: false,
        owner_code: it.owner_code ?? null,
        items: [],
      };
      map.set(key, g);
    }
    g.qtyTransferTotal += it.qty_transfer ?? 0;
    if (it.qty_received === null) {
      g.qtyReceivedTotal = null;
    } else if (g.qtyReceivedTotal !== null) {
      g.qtyReceivedTotal += it.qty_received;
    }
    if (!it.address_from) g.hasManual = true;
    if (!g.sku && it.sku) g.sku = it.sku;
    g.items.push(it);
  }
  return Array.from(map.values());
}

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function fmtItemExpDate(exp: string | null | undefined): string {
  if (!exp) return '—';
  try {
    const date = new Date(exp);
    if (isNaN(date.getTime())) return '—';
    return format(date, 'dd/MM/yyyy');
  } catch {
    return '—';
  }
}

// ── Cetak ulang surat jalan dari data transfer yang sudah tersimpan.
// Format disamakan dengan cetak surat jalan saat transfer baru dibuat
// (lihat pindahgudang/page.tsx), supaya dokumen yang dicetak ulang dari
// Riwayat terlihat identik dengan yang pertama kali diserahkan ke sopir. ──
function printTransferDocument(t: WarehouseTransfer) {
  const items = t.items ?? [];

  const totalQtyByUnit = new Map<string, number>();
  for (const it of items) {
    const unit = it.unit === 'Karton' ? 'Ctn' : (it.unit ?? '—');
    totalQtyByUnit.set(unit, (totalQtyByUnit.get(unit) ?? 0) + (it.qty_transfer ?? 0));
  }
  const totalQty = Array.from(totalQtyByUnit.entries())
    .map(([unit, qty]) => `${qty} ${unit}`)
    .join(' | ');
  const variantCount = groupItemsByProduct(items).length;
  const rowsHtml = items
    .map(
      (it, idx) => `<tr>
        <td style="text-align:center">${idx + 1}</td>
        <td>${escapeHtml(it.product_name) || '—'}${
          it.owner_code ? ` <b style="font-size:9px;border:1px solid #444;padding:0 4px;border-radius:3px">${escapeHtml(it.owner_code)}</b>` : ''
        }</td>
        <td style="font-family:monospace;text-align:center">${escapeHtml(it.sku) || '—'}</td>
        <td style="text-align:center;font-weight:600">${it.qty_transfer} ${escapeHtml(it.unit === 'Karton' ? 'Ctn' : it.unit)}</td>
        <td style="text-align:center">${escapeHtml(it.batch_no) || '—'}</td>
        <td style="text-align:center">${fmtItemExpDate(it.exp_date)}</td>
    </tr>`,
    )
    .join('');

  const win = window.open('', '_blank', 'width=1000,height=750');
  if (!win) return;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Surat Jalan Pindah Gudang ${t.transfer_code}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 8pt; color: #111; }
  .hdr { display:flex; justify-content:space-between; align-items:flex-start; border-bottom:1px solid #111; padding-bottom:10px; margin-bottom:14px; }
  .hdr h1 { font-size:14pt; font-weight:700; margin:0; }
  .hdr p { font-size:8pt; color:#555; margin:2px 0 0; }
  .reprint-badge { font-size:8pt; color:#b91c1c; font-weight:500; text-transform:uppercase; letter-spacing:.05em; margin-top:4px; }
  .token-box { text-align:center; border:2px solid #000; border-radius:10px; padding:12px 20px; }
  .token-box .lbl { font-size:8pt; color:#000; text-transform:uppercase; letter-spacing:.05em; }
  .token-box .val { font-size:16pt; font-weight:550; letter-spacing:.2em; color:#92400e; }
  .meta-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px 20px; margin-bottom:8px; font-size:8pt; }
  .meta-grid .lbl { color:#666; font-size:8pt; text-transform:uppercase; letter-spacing:.03em; }
  table { width:100%; border-collapse:collapse; margin-bottom:14px; }
  thead { display: table-header-group; }
  th { background:#f0f0f0; padding:6px 6px; text-align:center; font-size:8pt; border-bottom:2px solid #999; }
  td { padding:5px 6px; border-bottom:1px solid #ddd; font-size:8pt; }
  .notes-box {font-size:8pt; margin-bottom:7px; }
  .sign3 { display:grid; grid-template-columns:1fr 1fr 1fr 1fr; gap:12px; margin-top:20px; page-break-inside:avoid; }
  .sign-box { text-align:center; font-size:8pt; }
  .sign-box .stitle { font-weight:500; font-size:8pt; margin-bottom:4px; padding:2px 4px; background:#f0f0f0;}
  .sign-box .sline { border-bottom:1px solid #111; height:40px; margin-bottom:1px; }
  .sign-box .slabel { font-size:6pt; color:#555; font-style:italic; }
  .foot { margin-top:14px; font-size:8pt; color:#888; border-top:1px solid #ccc; padding-top:5px; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>SURAT JALAN — PINDAH GUDANG</h1>
    <p>Kode Transfer: <strong>${escapeHtml(t.transfer_code)}</strong></p>
    <p>Dicetak ulang: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</p>
    <div class="reprint-badge">Reprint</div>
  </div>
  <div class="token-box">
    <div class="lbl">Token</div>
    <div class="val">${escapeHtml(t.token) || '—'}</div>
  </div>
</div>

<div class="meta-grid">
  <div>
    <div class="lbl">Dari : <strong>${escapeHtml(t.from_location?.name) || '—'}</strong></div>
  </div>
  <div>
    <div class="lbl"> Tujuan : <strong>${escapeHtml(t.to_location?.name) || '—'}</strong></div>
  </div>
</div>

${t.notes ? `<div class="notes-box">Catatan: ${escapeHtml(t.notes)}</div>` : ''}

<table>
  <thead><tr>
    <th style="width:4%">No</th><th style="width:38%">Produk</th><th style="width:10%">SKU</th>
    <th style="width:11%">Qty</th><th style="width:11%">Batch</th><th style="width:11%">Exp Date</th>
  </tr></thead>
  <tbody>${rowsHtml}</tbody>
</table>

<div style="font-size:8pt;color:#555;margin-bottom:6px;">Varian: <strong>${variantCount}</strong> | Total Qty: <strong>${escapeHtml(totalQty)}</strong></div>

<div class="sign3">
  <div class="sign-box">
    <div class="stitle">Pengirim</div>
    <div class="sline"></div>
    <div class="slabel">Inventory Control (IC)</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Mengetahui</div>
    <div class="sline"></div>
    <div class="slabel">SPV / Kadept</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Sopir / Ekspedisi</div>
    <div class="sline"></div>
    <div class="slabel">Nama, No. Kendaraan &amp; Tanda Tangan</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Penerima</div>
    <div class="sline"></div>
    <div class="slabel">Nama &amp; Tanda Tangan</div>
  </div>
</div>

<div class="foot">
  Coldia WMS - Warehouse Management System
</div>
</body></html>`);
  win.document.close();
  setTimeout(() => {
    win.print();
  }, 500);
}

export default function TransferHistoryPage() {
  const { data: session } = useSession();
  const isSuperAdmin = session?.user?.role === 'superadmin';
  const isOperator = session?.user?.role === 'operator';
  const { activeLocation, locations, chambers } = useChamber();

  const [transfers, setTransfers] = useState<WarehouseTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [direction, setDirection] = useState<Direction>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [userProfiles, setUserProfiles] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<WarehouseTransfer | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [selectedMonth, setSelectedMonth] = useState(() => format(new Date(), 'yyyy-MM'));
  const [destFilter, setDestFilter] = useState('all');
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [printingLabelsId, setPrintingLabelsId] = useState<string | null>(null);
  const [showStats, setShowStats] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savingNotesId, setSavingNotesId] = useState<string | null>(null);
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);

  const loadTransfers = useCallback(async () => {
    if (!activeLocation) return;
    setLoading(true);
    const params: Record<string, string> = { location_id: activeLocation.id, limit: '200' };
    if (statusFilter !== 'all') params.status = statusFilter;
    const data = await apiGet<WarehouseTransfer[]>('/api/warehouse-transfers', params);
    setTransfers(data ?? []);
    setLoading(false);
  }, [activeLocation, statusFilter]);

  useEffect(() => {
    loadTransfers();
  }, [loadTransfers]);

  useEffect(() => {
    async function fetchProfiles() {
      const data = await apiGet<any>('/api/profiles', { basic: 'true' });
      if (data) {
        const rows = Array.isArray(data) ? data : [data];
        const map: Record<string, string> = {};
        rows.forEach((p: any) => {
          map[p.id] = p.full_name || p.email || p.id;
        });
        setUserProfiles(map);
      }
    }
    fetchProfiles();
  }, []);

  async function openDetail(transferId: string) {
    setShowDetailModal(true);
    setDetailLoading(true);
    setExpandedGroups(new Set());
    try {
      const data = await apiGet<WarehouseTransfer | null>('/api/warehouse-transfers', {
        id: transferId,
      });
      setDetail(data ?? null);
    } finally {
      setDetailLoading(false);
    }
  }

  function closeDetail() {
    setShowDetailModal(false);
    setDetail(null);
    setDetailLoading(false);
    setExpandedGroups(new Set());
  }

  async function handlePrintRow(transferId: string) {
    setPrintingId(transferId);
    try {
      const data = await apiGet<WarehouseTransfer | null>('/api/warehouse-transfers', {
        id: transferId,
      });
      if (data) printTransferDocument(data);
    } finally {
      setPrintingId(null);
    }
  }

  function labelsToPrintData(
    labels: TransferReceivedLabel[],
    toLocationName: string | null | undefined,
  ) {
    const userName = session?.user?.name || session?.user?.email || '-';
    return labels.map((l) => {
      const chamber = chambers.find((c) => c.id === l.chamber_to_id);
      const gudang =
        toLocationName && chamber ? `${toLocationName} — ${chamber.code}` : (toLocationName ?? '—');
      return {
        serialNo: l.serial_no,
        gudang,
        produk: l.product_name || '—',
        qty: l.qty,
        satuan: l.unit || '',
        exp: l.exp_date || '',
        alamat: l.address,
        status: l.status,
        batch: l.batch_no || undefined,
        pemilik: l.owner_code || undefined,
        created_by: userName,
        printed_by: userName,
      };
    });
  }

  async function handlePrintLabels(transferId: string, toLocationName: string | null | undefined) {
    setPrintingLabelsId(transferId);
    try {
      const labels = await getReceiptLabels(transferId);
      if (labels.length === 0) {
        alert('Tidak ada label untuk dicetak ulang pada transfer ini.');
        return;
      }
      printMultipleLabels(labelsToPrintData(labels, toLocationName));
    } catch (e) {
      alert('Gagal memuat label: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setPrintingLabelsId(null);
    }
  }

  async function handleDelete(t: WarehouseTransfer) {
    const confirmMsg =
      t.status === 'draft'
        ? `Hapus draft transfer ${t.transfer_code}? Tindakan ini tidak dapat dibatalkan.`
        : `Transfer ${t.transfer_code} sudah berstatus "${STATUS_STYLE[t.status]?.label ?? t.status}" — stok yang sudah berpindah TIDAK akan otomatis disesuaikan. Yakin ingin menghapus riwayat ini secara permanen?`;
    if (!confirm(confirmMsg)) return;
    setDeletingId(t.id);
    try {
      await apiDelete('/api/warehouse-transfers', { id: t.id });
      if (detail?.id === t.id) closeDetail();
      await loadTransfers();
    } catch (e) {
      alert(`Gagal menghapus transfer: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeletingId(null);
    }
  }

  const [togglingFullTolId, setTogglingFullTolId] = useState<string | null>(null);
  async function handleToggleFullTol(t: WarehouseTransfer) {
    setTogglingFullTolId(t.id);
    try {
      const next = !t.full_tol;
      await apiPatch('/api/warehouse-transfers', { id: t.id, full_tol: next });
      setTransfers((prev) => prev.map((x) => (x.id === t.id ? { ...x, full_tol: next } : x)));
      if (detail?.id === t.id) setDetail({ ...detail, full_tol: next });
    } catch (e) {
      alert(`Gagal mengubah status Full Tol: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTogglingFullTolId(null);
    }
  }

  async function handleEditNotes(t: WarehouseTransfer) {
    const next = window.prompt(`Edit catatan untuk ${t.transfer_code}:`, t.notes ?? '');
    if (next === null) return;
    setSavingNotesId(t.id);
    try {
      await apiPatch('/api/warehouse-transfers', { id: t.id, notes: next });
      if (detail?.id === t.id) setDetail({ ...detail, notes: next });
      await loadTransfers();
    } catch (e) {
      alert(`Gagal menyimpan catatan: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingNotesId(null);
    }
  }

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  const destinationOptions = Array.from(
    transfers.reduce((map, t) => {
      if (t.to_location_id && !map.has(t.to_location_id)) {
        map.set(t.to_location_id, t.to_location?.name ?? t.to_location_id);
      }
      return map;
    }, new Map<string, string>()),
  ).sort((a, b) => a[1].localeCompare(b[1]));

  const monthRange = (() => {
    if (!selectedMonth) return null;
    const [y, m] = selectedMonth.split('-').map(Number);
    if (!y || !m) return null;
    const from = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const to = new Date(y, m, 0, 23, 59, 59, 999);
    return { from, to };
  })();

  const filtered = transfers.filter((t) => {
    const isOutgoing = t.from_location_id === activeLocation?.id;
    const isIncoming = t.to_location_id === activeLocation?.id;
    if (direction === 'out' && !isOutgoing) return false;
    if (direction === 'in' && !isIncoming) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!t.transfer_code.toLowerCase().includes(q) && !(t.token ?? '').toLowerCase().includes(q))
        return false;
    }
    if (destFilter !== 'all' && t.to_location_id !== destFilter) return false;
    if (monthRange) {
      const created = new Date(t.created_at);
      if (created < monthRange.from || created > monthRange.to) return false;
    }
    return true;
  });

  useEffect(() => {
    setPage(1);
  }, [direction, statusFilter, destFilter, search, selectedMonth]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const summary = {
    total: filtered.length,
    inTransit: filtered.filter((t) => t.status === 'in_transit').length,
    received: filtered.filter((t) => t.status === 'received').length,
  };

  if (!activeLocation) {
    return (
      <LoadingState />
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
            Pindah Gudang — Riwayat
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
            Lokasi: <span style={{ color: 'var(--accent2)' }}>{activeLocation.name}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ReportMenuDropdown showStats={showStats} onToggleStats={setShowStats} />
        </div>
      </div>

      {showStats && (
        <div className="grid grid-cols-3 gap-3">
        <div
          className="rounded-lg p-3 text-center"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <div className="text-xl font-black" style={{ color: 'var(--accent)' }}>
            {summary.total}
          </div>
          <div className="text-[11px] uppercase tracking-widest" style={{ color: 'var(--dim)' }}>
            Total
          </div>
        </div>
        <div
          className="rounded-lg p-3 text-center"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <div className="text-xl font-black" style={{ color: 'var(--warn)' }}>
            {summary.inTransit}
          </div>
          <div className="text-[11px] uppercase tracking-widest" style={{ color: 'var(--dim)' }}>
            Dalam Perjalanan
          </div>
        </div>
        <div
          className="rounded-lg p-3 text-center"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <div className="text-xl font-black" style={{ color: 'var(--accent3)' }}>
            {summary.received}
          </div>
          <div className="text-[11px] uppercase tracking-widest" style={{ color: 'var(--dim)' }}>
            Selesai Diterima
          </div>
        </div>
        </div>
      )}

      <div
        className="rounded-lg p-4 flex flex-wrap items-center gap-3"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        <div
          className="flex rounded-md overflow-hidden"
          style={{ border: '1px solid var(--border)' }}
        >
          {(
            [
              { v: 'all', label: 'Semua Arah' },
              { v: 'out', label: 'Kirim' },
              { v: 'in', label: 'Terima' },
            ] as { v: Direction; label: string }[]
          ).map((opt) => (
            <button
              key={opt.v}
              onClick={() => setDirection(opt.v)}
              className="px-3 py-1.5 text-xs font-semibold"
              style={{
                background: direction === opt.v ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
                color: direction === opt.v ? 'var(--accent)' : 'var(--dim)',
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          className="form-input text-xs"
          style={{ width: '180px' }}
        >
          <option value="all">Semua Status</option>
          <option value="draft">Draft</option>
          <option value="in_transit">Dalam Perjalanan</option>
          <option value="received">Selesai Diterima</option>
        </select>

        <select
          value={destFilter}
          onChange={(e) => setDestFilter(e.target.value)}
          className="form-input text-xs"
          style={{ width: '180px' }}
        >
          <option value="all">Semua Gudang Tujuan</option>
          {destinationOptions.map(([locId, locName]) => (
            <option key={locId} value={locId}>
              {locName}
            </option>
          ))}
        </select>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kode transfer / token..."
          className="form-input text-xs flex-1 min-w-[180px]"
        />

        <div className="flex items-center gap-1.5">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            title="Filter riwayat per bulan"
            className="form-input text-xs"
            style={{ width: '150px' }}
          />
          {selectedMonth && (
            <button
              onClick={() => setSelectedMonth('')}
              title="Tampilkan semua bulan"
              className="px-2 py-1.5 rounded-md text-xs whitespace-nowrap"
              style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
            >
              ✕ Semua Bulan
            </button>
          )}
        </div>
      </div>

      <div
        className="rounded-lg overflow-hidden"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        {loading ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--dim)' }}>
            <LoadingState small />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--dim)' }}>
            Belum ada riwayat pindah gudang
            {direction !== 'all' ||
            statusFilter !== 'all' ||
            destFilter !== 'all' ||
            search ||
            selectedMonth
              ? ' yang cocok dengan filter.'
              : '.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{ background: 'var(--header)', borderBottom: '2px solid var(--border)' }}
                >
                  {[
                    'Kode',
                    'Arah',
                    'Dari → Ke',
                    'Tipe Jalur',
                    'Item (Qty)',
                    'Status',
                    'Catatan',
                    'Dibuat Oleh',
                    'Dibuat',
                    'Diterima',
                    'Aksi',
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                      style={{ color: 'var(--text2)', textAlign: 'center' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paginated.map((t) => {
                  const isOutgoing = t.from_location_id === activeLocation.id;
                  const isIncoming = t.to_location_id === activeLocation.id;
                  const st = STATUS_STYLE[t.status] ?? STATUS_STYLE.draft;
                  const canPrintLabels = isIncoming || isSuperAdmin;
                  const labelsReady = t.status === 'received';
                  return (
                    <tr key={t.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                      <td
                        className="px-3 py-2 font-sans font-semibold whitespace-nowrap"
                        style={{ color: 'var(--text)' }}
                      >
                        {t.transfer_code}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {isOutgoing ? (
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                            style={{
                              border: '1px solid var(--accent3)',
                              color: 'var(--accent3)',
                            }}
                          >
                            Kirim
                          </span>
                        ) : (
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                            style={{
                              background: 'rgba(0,255,157,.1)',
                              border: '1px solid var(--accent2)',
                              color: 'var(--accent2)',
                            }}
                          >
                            Terima
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {t.from_location?.name ?? '—'}{' '}
                        <span style={{ color: 'var(--dim)' }}>→</span> {t.to_location?.name ?? '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          onClick={() => handleToggleFullTol(t)}
                          disabled={togglingFullTolId === t.id}
                          title="Klik untuk ubah tipe jalur"
                          className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                          style={{
                            background: t.full_tol
                              ? 'rgba(0,255,157,.12)'
                              : 'rgba(180,180,180,.12)',
                            border: `1px solid ${t.full_tol ? 'var(--accent2)' : 'var(--border)'}`,
                            color: t.full_tol ? 'var(--accent2)' : 'var(--dim)',
                            opacity: togglingFullTolId === t.id ? 0.5 : 1,
                          }}
                        >
                          {togglingFullTolId === t.id
                            ? '⏳'
                            : t.full_tol
                              ? '🛣️ Full Tol'
                              : '🛤️ Normal'}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        {t.item_count ?? 0} item
                        {typeof t.total_qty === 'number' && (
                          <span style={{ color: 'var(--dim)' }}> ({t.total_qty})</span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                          style={{
                            background: st.bg,
                            border: `1px solid ${st.border}`,
                            color: st.color,
                          }}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td
                        className="px-3 py-2 whitespace-nowrap *:overflow-hidden *:text-ellipsis *:whitespace-nowrap"
                        title={t.notes ?? undefined}
                        style={{ color: t.notes ? 'var(--text)' : 'var(--dim)' }}
                      >
                        {t.notes || '—'}
                      </td>
                      <td className="px-3 py-2 text-[11px] whitespace-nowrap">
                        {t.created_by
                          ? userProfiles[t.created_by] || t.created_by.slice(0, 8) + '...'
                          : '—'}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {fmtDate(t.created_at)}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                        style={{
                          color: t.status === 'received' ? 'var(--accent3)' : 'var(--accent2)',
                        }}
                      >
                        {t.status === 'received' ? fmtDate(t.received_at) : 'waiting...'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => openDetail(t.id)}
                            className="px-2 py-1 rounded text-[11px]"
                            style={{ border: '1px solid var(--dim)', color: 'var(--dim)' }}
                          >
                            👁{' '}
                          </button>
                          {(isOutgoing || isSuperAdmin) && (
                            <button
                              onClick={() => handlePrintRow(t.id)}
                              disabled={printingId === t.id}
                              className="px-2 py-1 rounded text-[11px] font-semibold"
                              style={{
                                border: '1px solid var(--dim)',
                                color: 'var(--dim)',
                              }}
                            >
                              {printingId === t.id ? '⏳' : '🖨️'}
                            </button>
                          )}
                          {canPrintLabels && (
                            <button
                              onClick={() => handlePrintLabels(t.id, t.to_location?.name)}
                              disabled={!labelsReady || printingLabelsId === t.id}
                              title={
                                labelsReady
                                  ? 'Cetak ulang label barcode'
                                  : 'Label tersedia setelah transfer diterima'
                              }
                              className="px-2 py-1 rounded text-[11px] font-semibold"
                              style={{
                                border: `1px solid ${labelsReady ? 'var(--accent3)' : 'var(--border)'}`,
                                color: labelsReady ? 'var(--dim)' : 'var(--dim)',
                                opacity: labelsReady ? 1 : 0.5,
                                cursor: labelsReady ? 'pointer' : 'not-allowed',
                              }}
                            >
                              {printingLabelsId === t.id ? '⏳' : '🏷️'}
                            </button>
                          )}
                          {t.status === 'draft' && !isOperator && (
                            <Link
                              href={`/pindahgudang/draft?id=${t.id}`}
                              className="px-2 py-1 rounded text-[11px] font-semibold"
                              style={{
                                border: '1px solid var(--dim)',
                                color: 'var(--dim)',
                              }}
                            >
                              ✏️ Edit
                            </Link>
                          )}
                          {isSuperAdmin && t.status !== 'draft' && (
                            <button
                              onClick={() => handleEditNotes(t)}
                              disabled={savingNotesId === t.id}
                              className="px-2 py-1 rounded text-[11px] font-semibold"
                              style={{ border: '1px solid var(--dim)', color: 'var(--dim)' }}
                            >
                              {savingNotesId === t.id ? '⏳' : 'Notes'}
                            </button>
                          )}
                          {isSuperAdmin && (
                            <button
                              onClick={() => handleDelete(t)}
                              disabled={deletingId === t.id}
                              className="px-2 py-1 rounded text-[11px] font-semibold"
                              style={{
                                border: '1px solid var(--accent7)',
                                color: 'var(--accent7)',
                              }}
                            >
                              {deletingId === t.id ? '⏳' : 'Delete'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
            style={{ borderTop: '1px solid var(--border)' }}
          >
            <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
              Menampilkan <strong>{(safePage - 1) * PAGE_SIZE + 1}</strong>–
              <strong>{Math.min(safePage * PAGE_SIZE, filtered.length)}</strong> dari{' '}
              <strong>{filtered.length}</strong> transfer
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold"
                style={{
                  border: '1px solid var(--border)',
                  color: safePage <= 1 ? 'var(--dim)' : 'var(--text)',
                  opacity: safePage <= 1 ? 0.5 : 1,
                }}
              >
                ← Sebelumnya
              </button>
              <span className="text-[11px] whitespace-nowrap" style={{ color: 'var(--dim)' }}>
                Halaman <strong style={{ color: 'var(--accent)' }}>{safePage}</strong> /{' '}
                {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold"
                style={{
                  border: '1px solid var(--border)',
                  color: safePage >= totalPages ? 'var(--dim)' : 'var(--text)',
                  opacity: safePage >= totalPages ? 0.5 : 1,
                }}
              >
                Berikutnya →
              </button>
            </div>
          </div>
        )}
      </div>

      {showDetailModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,.7)' }}
          onClick={closeDetail}
        >
          <div
            className="rounded-xl w-full max-w-2xl max-h-[85vh] overflow-y-auto"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {detailLoading || !detail ? (
              <div className="p-8 text-center text-xs" style={{ color: 'var(--dim)' }}>
                <LoadingState small />
              </div>
            ) : (
              <>
                <div
                  className="px-5 py-4 flex items-start justify-between"
                  style={{ borderBottom: '1px solid var(--border)' }}
                >
                  <div>
                    <div className="text-sm font-bold font-sans" style={{ color: 'var(--accent)' }}>
                      {detail.transfer_code}
                    </div>
                    <div
                      className="text-xs mt-1 flex items-center gap-2 flex-wrap"
                      style={{ color: 'var(--dim)' }}
                    >
                      <span>
                        {detail.from_location?.name ?? '—'} → {detail.to_location?.name ?? '—'}
                      </span>
                      <button
                        onClick={() => handleToggleFullTol(detail)}
                        disabled={togglingFullTolId === detail.id}
                        title="Klik untuk ubah tipe jalur"
                        className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                        style={{
                          background: detail.full_tol
                            ? 'rgba(0,255,157,.12)'
                            : 'rgba(180,180,180,.12)',
                          border: `1px solid ${detail.full_tol ? 'var(--accent2)' : 'var(--border)'}`,
                          color: detail.full_tol ? 'var(--accent2)' : 'var(--dim)',
                          opacity: togglingFullTolId === detail.id ? 0.5 : 1,
                        }}
                      >
                        {togglingFullTolId === detail.id
                          ? '⏳'
                          : detail.full_tol
                            ? '🛣️ Full Tol'
                            : '🛤️ Normal'}
                      </button>
                    </div>
                    {detail.notes && (
                      <div className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
                        Catatan: {detail.notes}
                      </div>
                    )}
                  </div>
                  <span
                    className="px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap"
                    style={{
                      background: (STATUS_STYLE[detail.status] ?? STATUS_STYLE.draft).bg,
                      border: `1px solid ${(STATUS_STYLE[detail.status] ?? STATUS_STYLE.draft).border}`,
                      color: (STATUS_STYLE[detail.status] ?? STATUS_STYLE.draft).color,
                    }}
                  >
                    {(STATUS_STYLE[detail.status] ?? STATUS_STYLE.draft).label}
                  </span>
                </div>

                <div
                  className="px-5 py-3 grid grid-cols-2 gap-3 text-xs"
                  style={{ borderBottom: '1px solid var(--border)' }}
                >
                  <div>
                    <div style={{ color: 'var(--dim)' }}>Dibuat Oleh</div>
                    <div className="font-semibold">
                      {detail.created_by
                        ? userProfiles[detail.created_by] || detail.created_by.slice(0, 8) + '...'
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--dim)' }}>Dibuat Pada</div>
                    <div className="font-semibold">{fmtDate(detail.created_at)}</div>
                  </div>
                  {detail.status === 'in_transit' &&
                    detail.from_location_id === activeLocation.id && (
                      <div>
                        <div style={{ color: 'var(--dim)' }}>Token</div>
                        <div className="font-sans font-bold" style={{ color: 'var(--accent)' }}>
                          {detail.token}
                        </div>
                      </div>
                    )}
                  {detail.received_at && (
                    <div>
                      <div style={{ color: 'var(--dim)' }}>Diterima Pada</div>
                      <div className="font-semibold">{fmtDate(detail.received_at)}</div>
                    </div>
                  )}
                </div>

                {detail.status === 'draft' && detail.restricted ? (
                  <div className="px-5 py-3">
                    <div
                      className="rounded-lg p-4 text-xs"
                      style={{
                        background: 'rgba(255,194,53,.08)',
                        border: '1px dashed var(--warn)',
                        color: 'var(--warn)',
                      }}
                    >
                      🔒 Draft ini belum dikirim dan hanya bisa dilihat lengkap oleh gudang
                      pengirim. Isi barang akan terlihat setelah statusnya berubah menjadi
                      &quot;Dalam Perjalanan&quot;.
                    </div>
                  </div>
                ) : (
                  <div className="px-5 py-3">
                    <div
                      className="text-[11px] uppercase tracking-widest font-bold mb-2"
                      style={{ color: 'var(--dim)' }}
                    >
                      Barang ({detail.items?.length ?? 0} item ·{' '}
                      {groupItemsByProduct(detail.items ?? []).length} produk)
                    </div>
                    <div
                      className="rounded-lg overflow-hidden"
                      style={{ border: '1px solid var(--border)' }}
                    >
                      {groupItemsByProduct(detail.items ?? []).map((g) => {
                        const isExpanded = expandedGroups.has(g.key);
                        return (
                          <div key={g.key} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                            <div className="p-3 text-xs">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="font-semibold">
                                    {g.product_name || '—'}
                                    {g.owner_code && (
                                      <span
                                        className="ml-2 text-[11px] font-bold px-1.5 py-0.5 rounded"
                                        style={{
                                          background: 'rgba(0,200,255,.12)',
                                          border: '1px solid rgba(0,200,255,.4)',
                                          color: 'var(--accent)',
                                        }}
                                      >
                                        {g.owner_code}
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ color: 'var(--dim)' }}>
                                    {g.sku ?? '—'}
                                    {g.hasManual && (
                                      <span
                                        className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                                        style={{
                                          background: 'rgba(255,194,53,.12)',
                                          border: '1px solid var(--warn)',
                                          color: 'var(--warn)',
                                        }}
                                      >
                                        Manual
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="text-right">
                                  <div
                                    className="font-sans font-bold"
                                    style={{ color: 'var(--accent2)' }}
                                  >
                                    {g.qtyTransferTotal} {g.unit}
                                  </div>
                                  {g.qtyReceivedTotal !== null &&
                                    g.qtyReceivedTotal !== g.qtyTransferTotal && (
                                      <div style={{ color: 'var(--warn)' }}>
                                        Diterima: {g.qtyReceivedTotal}
                                      </div>
                                    )}
                                </div>
                              </div>
                              {g.items.length > 1 && (
                                <button
                                  onClick={() => toggleGroup(g.key)}
                                  className="mt-2 px-2 py-1 rounded text-[11px] font-semibold"
                                  style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                                >
                                  {isExpanded
                                    ? '▲ Sembunyikan Rincian'
                                    : `▼ Rincian (${g.items.length} alamat)`}
                                </button>
                              )}
                            </div>
                            {isExpanded && (
                              <div className="px-3 pb-3 space-y-1.5">
                                {g.items.map((it) => (
                                  <div
                                    key={it.id}
                                    className="rounded-md p-2 text-[11px]"
                                    style={{
                                      background: 'rgba(255,255,255,.03)',
                                      border: '1px solid var(--border)',
                                    }}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div style={{ color: 'var(--dim)' }}>
                                        {it.address_from ?? '—'} → {it.address_to ?? '—'}
                                        {!it.address_from && (
                                          <span
                                            className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                                            style={{
                                              background: 'rgba(255,194,53,.12)',
                                              border: '1px solid var(--warn)',
                                              color: 'var(--warn)',
                                            }}
                                          >
                                            Manual
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-right">
                                        <div className="font-sans font-bold">
                                          {it.qty_transfer} {it.unit}
                                        </div>
                                        {it.qty_received !== null &&
                                          it.qty_received !== it.qty_transfer && (
                                            <div style={{ color: 'var(--warn)' }}>
                                              Diterima: {it.qty_received}
                                            </div>
                                          )}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="px-5 py-3 flex flex-wrap items-center gap-2">
                  {(detail.from_location_id === activeLocation.id || isSuperAdmin) && (
                    <button
                      onClick={() => printTransferDocument(detail)}
                      className="flex-1 min-w-[140px] py-2 rounded-md text-sm font-semibold"
                      style={{ border: '1px solid var(--accent2)', color: 'var(--accent2)' }}
                    >
                      🖨️ Cetak Surat Jalan
                    </button>
                  )}
                  {(detail.to_location_id === activeLocation.id || isSuperAdmin) && (
                    <button
                      onClick={() => handlePrintLabels(detail.id, detail.to_location?.name)}
                      disabled={detail.status !== 'received' || printingLabelsId === detail.id}
                      title={
                        detail.status === 'received'
                          ? 'Cetak ulang label barang hasil penerimaan'
                          : 'Label baru tersedia setelah transfer diterima'
                      }
                      className="flex-1 min-w-[140px] py-2 rounded-md text-sm font-semibold"
                      style={{
                        border: `1px solid ${detail.status === 'received' ? '#ffc235' : 'var(--border)'}`,
                        color: detail.status === 'received' ? '#ffc235' : 'var(--dim)',
                        opacity: detail.status === 'received' ? 1 : 0.5,
                        cursor: detail.status === 'received' ? 'pointer' : 'not-allowed',
                      }}
                    >
                      {printingLabelsId === detail.id ? <LoadingState small /> : '🏷️ Cetak Ulang Label'}
                    </button>
                  )}
                  {detail.status === 'draft' &&
                    !isOperator &&
                    (detail.from_location_id === activeLocation.id || isSuperAdmin) && (
                      <Link
                        href={`/pindahgudang/draft?id=${detail.id}`}
                        className="flex-1 min-w-[140px] py-2 rounded-md text-sm font-semibold text-center"
                        style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
                      >
                        ✏️ Edit
                      </Link>
                    )}
                  {isSuperAdmin && detail.status !== 'draft' && (
                    <button
                      onClick={() => handleEditNotes(detail)}
                      disabled={savingNotesId === detail.id}
                      className="flex-1 min-w-[140px] py-2 rounded-md text-sm font-semibold"
                      style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
                    >
                      {savingNotesId === detail.id ? '⏳ Menyimpan...' : '✏️ Edit Catatan'}
                    </button>
                  )}
                  {isSuperAdmin && (
                    <button
                      onClick={() => handleDelete(detail)}
                      disabled={deletingId === detail.id}
                      className="flex-1 min-w-[140px] py-2 rounded-md text-sm font-semibold"
                      style={{ border: '1px solid #ff5c5c', color: '#ff5c5c' }}
                    >
                      {deletingId === detail.id ? '⏳ Menghapus...' : '🗑️ Hapus'}
                    </button>
                  )}
                </div>
                <div className="px-5 pb-3">
                  <button
                    onClick={closeDetail}
                    className="w-full py-2 rounded-md text-sm"
                    style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
                  >
                    Tutup
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
