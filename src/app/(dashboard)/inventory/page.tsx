'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useMemo, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Boxes,
  Clock,
  CalendarClock,
  History,
  Printer,
  FileSpreadsheet,
  LayoutGrid,
  List,
  PieChart,
  Package,
  BarChart3,
  ListFilter,
  Search,
  ChevronLeft,
  ChevronRight,
  StickyNote,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPatch, apiPost } from '@/lib/api';
import { compareByAddressSort } from '@/lib/addressSort';
import type { Category, Owner } from '@/types';
import { format, differenceInDays, differenceInCalendarDays, parseISO } from 'date-fns';
import { id } from 'date-fns/locale';
import { printLabel } from '@/lib/printLabel';
import { useChamber } from '@/context/ChamberContext';
import * as XLSX from 'xlsx';
import { Product, PalletSlot } from '@/types';
import InventoryMenuDropdown from '@/components/InventoryMenuDropdown';
import { ProductStatusBadge, STATUS_CONFIG } from '@/components/ProductStatusBadge';
import type { ProductStatus } from '@/types';
import { startOfDay, endOfDay, subDays } from 'date-fns';
import { StatusChangeModal } from '@/components/StatusChangeModal';
import { StatusNoteModal } from '@/components/StatusNoteModal';
import OwnerChangeModal, { type OwnerChangeTarget } from '@/components/OwnerChangeModal';
import { isCartonLikeUnit } from '@/lib/unitConversion';
import OwnerBadge from '@/components/OwnerBadge';
import { resolveOwnerColor } from '@/lib/ownerColor';
import LoadingState from '@/components/LoadingState';

// ── Types ──────────────────────────────────────────────
type SortDir = 'asc' | 'desc';
type SortKeyDetail =
  | 'serial_no'
  | 'owner_code'
  | 'category_name'
  | 'sku'
  | 'product_name'
  | 'qty'
  | 'unit'
  | 'reserved_qty'
  | 'exp_date'
  | 'remaining'
  | 'address'
  | 'product_status'
  | 'batch_no'
  | 'created_at'
  | 'chamber_code'
  | 'stay_days';
type SortKeySummary = 'category_name' | 'product_name' | 'totalQty' | 'minRemaining';

// ── Helpers ─────────────────────────────────────────────
function getRemainingDays(expDate: string | null | undefined): number | null {
  if (!expDate) return null;
  return differenceInDays(parseISO(expDate), new Date());
}

function pcsSubtext(
  qty: number,
  unit: string | null | undefined,
  isiPerCarton: number | null | undefined,
): string | null {
  if (isiPerCarton == null || !isCartonLikeUnit(unit)) return null;
  return `≈ ${(qty * isiPerCarton).toLocaleString('id-ID')} pcs`;
}

function qtyByUnitSorted(map: Map<string, number>): [string, number][] {
  return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b, 'id'));
}

function formatQtyEntries(entries: [string, number][]): string {
  if (!entries.length) return '0';
  return entries.map(([unit, qty]) => `${qty.toLocaleString('id-ID')} ${unit}`).join(' · ');
}

function formatQtyByUnit(map: Map<string, number>): string {
  return formatQtyEntries(qtyByUnitSorted(map));
}

function safeFormatDate(
  dateValue: string | null | undefined,
  formatStr: string = 'dd/MM/yy',
  localeObj?: any,
): string {
  if (!dateValue) return '—';
  try {
    const date = new Date(dateValue);
    if (isNaN(date.getTime())) return '—';
    return format(date, formatStr, localeObj ? { locale: localeObj } : {});
  } catch (error) {
    console.warn('Failed to format date:', dateValue, error);
    return '—';
  }
}

function _autoWidth(ws: XLSX.WorkSheet, rows: Record<string, any>[]) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  ws['!cols'] = keys.map((k) => {
    let maxLen = k.length;
    for (const row of rows) {
      const cellLen = String(row[k] ?? '').length;
      if (cellLen > maxLen) maxLen = cellLen;
    }
    return { wch: maxLen + 2 };
  });
}

function RemainingBadge({ days }: { days: number | null }) {
  if (days === null) return <span style={{ color: 'var(--dim)' }}>—</span>;
  const cls =
    days < 0
      ? 'bg-red-900/40 text-red-400 border-red-800/50'
      : days <= 30
        ? 'bg-orange-900/40 text-orange-400 border-orange-800/50'
        : days <= 90
          ? 'bg-yellow-900/40 text-yellow-400 border-yellow-800/50'
          : 'bg-green-900/30 text-green-700 border-green-800/40';
  const label = days < 0 ? `Exp ${Math.abs(days)}h` : days === 0 ? 'Hari ini' : `${days}h`;
  return (
    <span className={`px-1.5 py-0.5 rounded text-[11px] font-sans font-bold border ${cls}`}>
      {label}
    </span>
  );
}

function getStayDays(createdAt: string | null | undefined): number | null {
  if (!createdAt) return null;
  const d = new Date(createdAt);
  if (isNaN(d.getTime())) return null;
  return Math.max(0, differenceInCalendarDays(new Date(), d));
}

function formatStayDays(stayDays: number | null): string {
  if (stayDays === null) return '—';
  if (stayDays === 0) return 'Hari ini';
  return `${stayDays}h`;
}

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
      style={{ color: activeKey === sortKey ? 'var(--activetext)' : 'var(--text2)' }}
      onClick={() => onSort(sortKey)}
    >
      {label}
      <SortIcon active={activeKey === sortKey} dir={dir} />
    </th>
  );
}

function KpiCard({
  label,
  accent = 'var(--accent)',
  children,
}: {
  label: string;
  accent?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="relative rounded-md px-3 pt-2 pb-2.5 overflow-hidden"
      style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
    >
      <div
        className="text-[11px] uppercase tracking-widest font-sans font-semibold"
        style={{ color: 'var(--text)' }}
      >
        {label}
      </div>
      <div className="mt-1">{children}</div>
      <div
        aria-hidden
        className="absolute left-0 bottom-0 h-[2px] w-full"
        style={{ background: accent }}
      />
    </div>
  );
}

function Pager({
  total,
  page,
  perPage,
  onPageChange,
  onPerPageChange,
  noun = 'baris',
}: {
  total: number;
  page: number;
  perPage: number;
  onPageChange: (p: number) => void;
  onPerPageChange: (n: number) => void;
  noun?: string;
}) {
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const cur = Math.min(Math.max(1, page), totalPages);
  if (total <= 0) return null;
  const start = (cur - 1) * perPage + 1;
  const end = Math.min(cur * perPage, total);

  let pageNumbers: (number | 'ellipsis')[];
  if (totalPages <= 7) {
    pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else if (cur <= 4) {
    pageNumbers = [1, 2, 3, 4, 5, 'ellipsis', totalPages];
  } else if (cur >= totalPages - 3) {
    pageNumbers = [
      1,
      'ellipsis',
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  } else {
    pageNumbers = [1, 'ellipsis', cur - 1, cur, cur + 1, 'ellipsis', totalPages];
  }

  return (
    <div
      className="flex flex-col items-center justify-center gap-1.5 px-3 py-2 text-[11px] font-sans sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-2"
      style={{ borderTop: '1px solid var(--border)' }}
    >
      <div
        className="flex items-center gap-2 sm:justify-self-start"
        style={{ color: 'var(--dim)' }}
      >
        <span>
          Menampilkan{' '}
          <strong style={{ color: 'var(--text)' }}>
            {start.toLocaleString('id-ID')}–{end.toLocaleString('id-ID')}
          </strong>{' '}
          dari <strong style={{ color: 'var(--text)' }}>{total.toLocaleString('id-ID')}</strong>{' '}
          {noun}
        </span>
        <select
          value={perPage}
          onChange={(e) => onPerPageChange(Number(e.target.value))}
          className="form-input text-[11px] py-0.5 px-1"
          aria-label="Jumlah baris per halaman"
        >
          {[25, 50, 100].map((n) => (
            <option key={n} value={n}>
              {n} / halaman
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-1 sm:justify-self-center">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, cur - 1))}
          disabled={cur <= 1}
          className="p-1.5 rounded transition-colors disabled:opacity-30"
          style={{ color: 'var(--text)' }}
          aria-label="Halaman sebelumnya"
        >
          <ChevronLeft size={15} />
        </button>
        {pageNumbers.map((p, idx) =>
          p === 'ellipsis' ? (
            <span key={`e-${idx}`} className="px-1.5 text-[10px]" style={{ color: 'var(--dim)' }}>
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p as number)}
              className="min-w-[26px] h-7 rounded text-[10px] font-semibold tabular-nums transition-all"
              style={{
                background: p === cur ? 'var(--accent)' : 'transparent',
                color: p === cur ? 'var(--on-accent)' : 'var(--dim)',
              }}
              aria-current={p === cur ? 'page' : undefined}
            >
              {p}
            </button>
          ),
        )}
        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, cur + 1))}
          disabled={cur >= totalPages}
          className="p-1.5 rounded transition-colors disabled:opacity-30"
          style={{ color: 'var(--text)' }}
          aria-label="Halaman berikutnya"
        >
          <ChevronRight size={15} />
        </button>
      </div>
      {/* Sel kosong di sisi kanan supaya kontrol halaman benar-benar di tengah */}
      <div className="hidden sm:block" aria-hidden />
    </div>
  );
}

function PanelHeader({
  icon,
  title,
  right,
}: {
  icon: ReactNode;
  title: string;
  right?: ReactNode;
}) {
  return (
    <div
      className="flex items-center justify-between gap-2 px-3 py-1.5"
      style={{ borderBottom: '1px solid var(--border)', background: 'var(--header)' }}
    >
      <div
        className="flex items-center gap-1.5 text-[11px] font-bold tracking-widest uppercase font-sans"
        style={{ color: 'var(--text2)' }}
      >
        <span style={{ color: 'var(--accent)' }}>{icon}</span>
        {title}
      </div>
      {right ? <div className="flex items-center gap-2">{right}</div> : null}
    </div>
  );
}

// ── Page ────────────────────────────────────────────────
export default function InventoryPage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel, chambers, activeLocation } = useChamber();

  // Chamber-filter: "" = semua chamber di lokasi, atau chamber_id tertentu
  const [chamberFilter, setChamberFilter] = useState<string>('');

  // Chamber-chamber di lokasi aktif
  const locationChambers = useMemo(
    () =>
      activeLocation
        ? chambers.filter((c) => c.location_id === activeLocation.id)
        : activeChamber
          ? [activeChamber]
          : [],
    [activeLocation, chambers, activeChamber],
  );

  // IDs chamber yang aktif untuk query
  const activeChamberIds = useMemo(() => {
    if (chamberFilter) return [chamberFilter];
    return locationChambers.map((c) => c.id);
  }, [chamberFilter, locationChambers]);

  // Map id → code untuk label di tabel
  const chamberMap = useMemo(
    () => Object.fromEntries(locationChambers.map((c) => [c.id, c.code])),
    [locationChambers],
  );

  const isMultiChamber = locationChambers.length > 1;

  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusModalData, setStatusModalData] = useState<{
    id: string;
    serial_no: string;
    product_name: string;
    current: ProductStatus;
    reason: string;
  } | null>(null);
  // Popup baca-satu-a catatan status dari kolom aksi (icon StickyNote).
  const [statusNoteModalOpen, setStatusNoteModalOpen] = useState(false);
  const [statusNoteModalData, setStatusNoteModalData] = useState<{
    id: string;
    serial_no: string;
    product_name: string;
    product_status: string;
    status_reason: string | null;
  } | null>(null);
  const [savingStatus, setSavingStatus] = useState(false);
  const [ownerModalTarget, setOwnerModalTarget] = useState<OwnerChangeTarget | null>(null);
  const [selectedLocationItem, setSelectedLocationItem] = useState<any | null>(null);

  const [inventory, setInventory] = useState<any[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [summaryMode, setSummaryMode] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [detailPage, setDetailPage] = useState(1);
  const [summaryPage, setSummaryPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const [dSortKey, setDSortKey] = useState<SortKeyDetail>('created_at');
  const [dSortDir, setDSortDir] = useState<SortDir>('desc');
  const [sSortKey, setSSortKey] = useState<SortKeySummary>('product_name');
  const [sSortDir, setSSortDir] = useState<SortDir>('asc');
  const [activeTab, setActiveTab] = useState<'current' | 'historical'>('current');
  const [histDate, setHistDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [histData, setHistData] = useState<any[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [histSearch, setHistSearch] = useState('');
  const [histCatFilter, setHistCatFilter] = useState('');
  const [histSummaryMode, setHistSummaryMode] = useState(false);
  // Snapshot tutup stok untuk tanggal terpilih: header per chamber + sumber data aktif
  const [histSnapshots, setHistSnapshots] = useState<any[]>([]);
  const [histFromSnapshot, setHistFromSnapshot] = useState(false);
  const [closingStock, setClosingStock] = useState(false);
  const userRole = (session?.user as { role?: string } | undefined)?.role;
  const canCloseStock = !!userRole && userRole !== 'operator';

  // Label lokasi untuk header
  const locationLabel = useMemo(() => {
    if (!activeLocation) return chamberLabel;
    if (chamberFilter) {
      const ch = locationChambers.find((c) => c.id === chamberFilter);
      return `${activeLocation.name} — ${ch?.code ?? ''}`;
    }
    return isMultiChamber ? `${activeLocation.name} (Semua Chamber)` : chamberLabel;
  }, [activeLocation, chamberFilter, isMultiChamber, locationChambers, chamberLabel]);

  // ── Historical ──────────────────────────────────────────
  async function loadHistoricalStock(dateStr: string) {
    if (!activeChamberIds.length) return;
    setHistLoading(true);

    const snap = await apiGet('/api/stock-snapshots', {
      chamber_ids: activeChamberIds.join(','),
      date: dateStr,
    }).catch(() => null);
    const snapHeaders: any[] = Array.isArray(snap?.snapshots) ? snap.snapshots : [];
    setHistSnapshots(snapHeaders);
    const snapChamberIds = new Set(snapHeaders.map((h) => h.chamber_id));
    if (activeChamberIds.every((cid) => snapChamberIds.has(cid))) {
      const items: any[] = Array.isArray(snap?.items) ? snap.items : [];
      setHistData(
        items
          .filter((it) => Number(it.qty) > 0)
          .map((it) => ({
            serial_no: it.serial_no || '—',
            sku: it.sku || null,
            product_name: it.product_name || '—',
            category_id: it.category_id ?? null,
            unit: it.unit || '—',
            address: it.address || '—',
            exp_date: it.exp_date || null,
            batch_no: it.batch_no || null,
            qty_in: 0,
            qty_out: 0,
            qty_move_in: 0,
            qty_move_out: 0,
            qty_adj: 0,
            qty_net: Number(it.qty) || 0,
            last_address: it.address || '—',
            chamber_id: it.chamber_id,
            chamber_code: chamberMap[it.chamber_id] ?? '—',
          }))
          .sort((a, b) => a.product_name.localeCompare(b.product_name)),
      );
      setHistFromSnapshot(true);
      setHistLoading(false);
      return;
    }
    setHistFromSnapshot(false);

    // Batas akhir hari dalam WIB; tanpa offset server (UTC) menggeser cutoff 7 jam.
    const endDate = dateStr + 'T23:59:59.999+07:00';
    const TX_LIMIT = 100000;

    const txsResult = await apiGet('/api/transactions', {
      chamber_ids: activeChamberIds.join(','),
      types: 'IN,OUT,MOVE,ADJ',
      lte_created_at: endDate,
      limit: String(TX_LIMIT),
    });
    const txs = Array.isArray(txsResult) ? txsResult : [];
    if (txs.length >= TX_LIMIT) {
      alert(
        `Data transaksi mencapai batas ${TX_LIMIT} baris sehingga saldo tanggal ini bisa tidak akurat.`,
      );
    }

    if (dateStr === format(new Date(), 'yyyy-MM-dd')) {
      const currentRowsResult = await apiGet('/api/inventory', {
        chamber_ids: activeChamberIds.join(','),
        with_category: 'true',
        with_product: 'true',
        with_chamber: 'true',
        limit: '100000',
      });
      const currentRows = Array.isArray(currentRowsResult) ? currentRowsResult : [];
      const movementByInventoryId = new Map<string, any>();
      const movementBySerial = new Map<string, any>();

      const addMovement = (target: Map<string, any>, key: string | null | undefined, tx: any) => {
        if (!key) return;
        const movement = target.get(key) ?? {
          qty_in: 0,
          qty_out: 0,
          qty_move_in: 0,
          qty_move_out: 0,
          qty_adj: 0,
        };
        const qty = Number(tx.qty) || 0;
        if (tx.type === 'IN') movement.qty_in += qty;
        else if (tx.type === 'OUT') movement.qty_out += qty;
        else if (tx.type === 'MOVE') {
          if (tx.address_from) movement.qty_move_out += qty;
          if (tx.address_to) movement.qty_move_in += qty;
        } else if (tx.type === 'ADJ') {
          movement.qty_adj += (Number(tx.qty_after) || 0) - (Number(tx.qty_before) || 0);
        }
        target.set(key, movement);
      };

      txs.forEach((tx: any) => {
        addMovement(movementByInventoryId, tx.inventory_id, tx);
        addMovement(movementBySerial, tx.serial_no, tx);
      });

      const serialCounts = currentRows.reduce((counts: Map<string, number>, item: any) => {
        if (item.serial_no) counts.set(item.serial_no, (counts.get(item.serial_no) ?? 0) + 1);
        return counts;
      }, new Map<string, number>());

      const currentSnapshot = currentRows
        .filter((item: any) => Number(item.qty) > 0)
        .map((item: any) => {
          const movement =
            movementByInventoryId.get(item.id) ??
            (serialCounts.get(item.serial_no) === 1
              ? movementBySerial.get(item.serial_no)
              : undefined);
          return {
            serial_no: item.serial_no || '—',
            sku: item.sku || null,
            product_name: item.product_name || '—',
            category_id: item.category_id ?? null,
            unit: item.unit || '—',
            address: item.address || '—',
            exp_date: item.exp_date || null,
            batch_no: item.batch_no || null,
            qty_in: movement?.qty_in ?? 0,
            qty_out: movement?.qty_out ?? 0,
            qty_move_in: movement?.qty_move_in ?? 0,
            qty_move_out: movement?.qty_move_out ?? 0,
            qty_adj: movement?.qty_adj ?? 0,
            qty_net: Number(item.qty) || 0,
            last_address: item.address || '—',
            chamber_id: item.chamber_id,
            chamber_code: chamberMap[item.chamber_id] ?? '—',
          };
        });

      setHistData(currentSnapshot);
      setHistLoading(false);
      return;
    }

    if (!txs.length) {
      setHistLoading(false);
      return;
    }

    const stockMap: Record<
      string,
      {
        serial_no: string;
        sku: string | null;
        product_name: string;
        category_id: string | null;
        unit: string;
        address: string;
        exp_date: string | null;
        batch_no: string | null;
        qty_in: number;
        qty_out: number;
        qty_move_in: number;
        qty_move_out: number;
        qty_adj: number;
        last_address: string;
        chamber_id: string;
        chamber_code: string;
      }
    > = {};

    txs.forEach((tx: any) => {
      const key = tx.serial_no || tx.inventory_id || `unknown_${tx.id}`;

      if (!stockMap[key]) {
        stockMap[key] = {
          serial_no: tx.serial_no || '—',
          sku: tx.sku || null,
          product_name: tx.product_name || '—',
          category_id: tx.category_id,
          unit: tx.unit || '—',
          address: tx.address || '—',
          exp_date: tx.exp_date || null,
          batch_no: tx.batch_no || null,
          qty_in: 0,
          qty_out: 0,
          qty_move_in: 0,
          qty_move_out: 0,
          qty_adj: 0,
          last_address: tx.address || '—',
          chamber_id: tx.chamber_id,
          chamber_code: chamberMap[tx.chamber_id] ?? tx.chamber_id,
        };
      }

      const qty = tx.qty || 0;

      if (tx.type === 'IN') {
        stockMap[key].qty_in += qty;
        stockMap[key].last_address = tx.address || stockMap[key].last_address;
      } else if (tx.type === 'OUT') {
        stockMap[key].qty_out += qty;
      } else if (tx.type === 'MOVE') {
        if (tx.address_from) stockMap[key].qty_move_out += qty;
        if (tx.address_to) stockMap[key].qty_move_in += qty;
        stockMap[key].last_address = tx.address_to || tx.address || stockMap[key].last_address;
      } else if (tx.type === 'ADJ') {
        stockMap[key].qty_adj += (Number(tx.qty_after) || 0) - (Number(tx.qty_before) || 0);
      }
    });

    const result = Object.values(stockMap)
      .map((item) => ({
        ...item,
        qty_net: item.qty_in + item.qty_move_in + item.qty_adj - item.qty_out - item.qty_move_out,
      }))
      .filter((item) => item.qty_net > 0)
      .sort((a, b) => a.product_name.localeCompare(b.product_name));

    setHistData(result);
    setHistLoading(false);
  }

  async function closeStockToday() {
    if (!activeChamberIds.length) return;
    if (
      !confirm(
        `Tutup stok hari ini untuk ${locationLabel}?\nIsi inventory saat ini akan disimpan sebagai snapshot tanggal ${format(new Date(), 'd MMM yyyy')}.`,
      )
    )
      return;
    setClosingStock(true);
    try {
      await apiPost('/api/stock-snapshots', { chamber_ids: activeChamberIds });
      alert('Stok berhasil ditutup.');
      if (histDate === format(new Date(), 'yyyy-MM-dd')) await loadHistoricalStock(histDate);
    } catch (e: any) {
      alert(e?.message || 'Gagal menutup stok');
    } finally {
      setClosingStock(false);
    }
  }

  function histPrint() {
    if (!activeChamberIds.length || !histData.length) {
      alert('Tidak ada data');
      return;
    }

    const filtered = histDataFiltered;
    const rows = filtered
      .map(
        (i, idx) => `
    <tr>
      <td>${idx + 1}</td>
      ${isMultiChamber ? `<td style="font-family:monospace;font-size:9pt;color:#1d4ed8">${i.chamber_code}</td>` : ''}
      <td style="font-family:monospace;font-size:10pt">${i.serial_no}</td>
      <td>${i.product_name}</td>
      <td style="text-align:center;font-weight:700">${i.qty_net}</td>
      <td>${i.unit}</td>
      <td style="text-align:center;color:#047857">${i.qty_in}</td>
      <td style="text-align:center;color:#b91c1c">${i.qty_out}</td>
      <td style="text-align:center;color:#1d4ed8">${i.qty_move_in}</td>
      <td style="text-align:center;color:#1d4ed8">${i.qty_move_out}</td>
      <td style="text-align:center;color:#b45309">${i.qty_adj ?? 0}</td>
      <td style="font-family:monospace">${i.last_address}</td>
      <td>${i.exp_date ? safeFormatDate(i.exp_date) : '—'}</td>
      <td>${i.batch_no || '—'}</td>
    </tr>
  `,
      )
      .join('');

    const win = window.open('', '_blank', 'width=1000,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Stok Per Tanggal — ${histDate}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body  { font-family: Arial, sans-serif; font-size: 10pt; color: #111; }
  .hdr  { display:flex; justify-content:space-between; border-bottom:2px solid #111; padding-bottom:6px; margin-bottom:8px; }
  .hdr h1 { font-size:14pt; font-weight:900; margin:0; }
  .hdr p  { font-size:9pt; color:#555; margin:2px 0 0; }
  .meta   { text-align:right; font-size:9pt; color:#555; }
  .info   { display:flex; gap:16px; background:#f5f5f5; padding:6px 10px; border-radius:4px; margin-bottom:8px; font-size:9pt; }
  .info strong { color:#111; }
  table   { width:100%; border-collapse:collapse; }
  th      { background:#1a1a2e; color:#fff; padding:5px 7px; text-align:left; font-size:9pt; border-bottom:2px solid #333; white-space:nowrap; }
  td      { padding:4px 7px; border-bottom:1px solid #ddd; font-size:10pt; }
  tr:nth-child(even) { background:#fafafa; }
  .foot   { margin-top:8mm; font-size:7pt; color:#888; border-top:1px solid #ccc; padding-top:3px; display:flex; justify-content:space-between; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>LAPORAN STOK PER TANGGAL</h1>
    <p>${locationLabel} — Warehouse Management System</p>
  </div>
  <div class="meta">
    <div>Per Tanggal: <strong>${format(new Date(histDate), 'd MMMM yyyy', { locale: id })}</strong></div>
    <div>Total Item: <strong>${filtered.length}</strong></div>
    <div>Total Qty: <strong>${filtered.reduce((s, i) => s + i.qty_net, 0)}</strong></div>
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>
<div class="info">
  <span>📦 Masuk: <strong style="color:#047857">${filtered.reduce((s, i) => s + i.qty_in, 0)}</strong></span>
  <span>🚛 Keluar: <strong style="color:#b91c1c">${filtered.reduce((s, i) => s + i.qty_out, 0)}</strong></span>
  <span>🔀 Pindah Masuk: <strong style="color:#1d4ed8">${filtered.reduce((s, i) => s + i.qty_move_in, 0)}</strong></span>
  <span>🔀 Pindah Keluar: <strong style="color:#1d4ed8">${filtered.reduce((s, i) => s + i.qty_move_out, 0)}</strong></span>
  <span>🛠 Adjustment: <strong style="color:#b45309">${filtered.reduce((s, i) => s + (i.qty_adj ?? 0), 0)}</strong></span>
  <span>✅ Sisa Stok: <strong>${filtered.reduce((s, i) => s + i.qty_net, 0)}</strong></span>
</div>
<table>
  <thead><tr>
    <th>#</th>
    ${isMultiChamber ? '<th>Chamber</th>' : ''}
    <th>Serial No</th><th>Produk</th>
    <th>Sisa Qty</th><th>Satuan</th>
    <th>Masuk</th><th>Keluar</th><th>Pindah Masuk</th><th>Pindah Keluar</th><th>Adjustment</th>
    <th>Alamat Terakhir</th><th>Exp Date</th><th>Batch</th>
  </tr></thead>
  <tbody>${rows}</tbody>
  <tfoot>
    <tr style="background:#f0f0f0;font-weight:700">
      <td colspan="${isMultiChamber ? 4 : 3}" style="text-align:right">TOTAL</td>
      <td style="text-align:center">${filtered.reduce((s, i) => s + i.qty_net, 0)}</td>
      <td></td>
      <td style="text-align:center;color:#047857">${filtered.reduce((s, i) => s + i.qty_in, 0)}</td>
      <td style="text-align:center;color:#b91c1c">${filtered.reduce((s, i) => s + i.qty_out, 0)}</td>
      <td style="text-align:center;color:#1d4ed8">${filtered.reduce((s, i) => s + i.qty_move_in, 0)}</td>
      <td style="text-align:center;color:#1d4ed8">${filtered.reduce((s, i) => s + i.qty_move_out, 0)}</td>
      <td style="text-align:center;color:#b45309">${filtered.reduce((s, i) => s + (i.qty_adj ?? 0), 0)}</td>
      <td colspan="3"></td>
    </tr>
  </tfoot>
</table>
<div class="foot">
  <span>Cold Storage WMS — Laporan Stok Per Tanggal · ${locationLabel}</span>
  <span>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</span>
</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  function histExportExcel() {
    try {
      if (!activeChamberIds.length) {
        alert('Loading...');
        return;
      }
      if (!histData.length) {
        alert('Tidak ada data untuk diekspor');
        return;
      }
      const filtered = histSummaryMode ? histSummaryData : histDataFiltered;
      if (!filtered.length) {
        alert('Tidak ada data untuk diekspor');
        return;
      }

      const rows = filtered.map((i, idx) =>
        histSummaryMode
          ? {
              No: idx + 1,
              ...(isMultiChamber ? { Chamber: i.chamber_code || '—' } : {}),
              SKU: i.sku || '—',
              Produk: i.product_name,
              Item: i.item_count,
              'Sisa Qty': i.qty_net,
              Satuan: i.unit,
              'Qty Masuk': i.qty_in,
              'Qty Keluar': i.qty_out,
              'Pindah Masuk': i.qty_move_in,
              'Pindah Keluar': i.qty_move_out,
              Adjustment: i.qty_adj,
              Lokasi: i.last_address,
            }
          : {
              No: idx + 1,
              ...(isMultiChamber ? { Chamber: i.chamber_code } : {}),
              'Serial No': i.serial_no,
              Pemilik: i.owner_code || '—',
              SKU: i.sku || '—',
              Produk: i.product_name,
              'Sisa Qty': i.qty_net,
              Satuan: i.unit,
              'Qty Masuk': i.qty_in,
              'Qty Keluar': i.qty_out,
              'Pindah Masuk': i.qty_move_in,
              'Pindah Keluar': i.qty_move_out,
              Adjustment: i.qty_adj,
              'Alamat Terakhir': i.last_address,
              'Exp Date': safeFormatDate(i.exp_date),
              Batch: i.batch_no || '—',
            },
      );

      const ws = XLSX.utils.json_to_sheet(rows);
      _autoWidth(ws, rows);

      const infoRows = [
        { Key: 'Lokasi', Value: locationLabel },
        {
          Key: 'Per Tanggal',
          Value: format(new Date(histDate), 'd MMMM yyyy', { locale: id }),
        },
        { Key: 'Mode', Value: histSummaryMode ? 'Ringkasan SKU' : 'Detail' },
        { Key: 'Total Item', Value: filtered.length },
        {
          Key: 'Total Qty',
          Value: filtered.reduce((s, i) => s + i.qty_net, 0),
        },
        {
          Key: 'Diekspor',
          Value: format(new Date(), 'd MMM yyyy HH:mm', { locale: id }),
        },
      ];
      const wsInfo = XLSX.utils.json_to_sheet(infoRows);
      _autoWidth(wsInfo, infoRows);

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        ws,
        histSummaryMode ? 'Ringkasan Per Tanggal' : 'Stok Per Tanggal',
      );
      XLSX.utils.book_append_sheet(wb, wsInfo, 'Info');

      const locCode = (activeLocation?.code || activeChamber?.code || 'wh').replace(
        /[^a-zA-Z0-9_-]/g,
        '_',
      );
      const filename = `stok_${locCode}_${histDate}.xlsx`;
      XLSX.writeFile(wb, filename);
    } catch (error) {
      console.error('Error exporting historical Excel:', error);
      alert(`Gagal export Excel: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  const histDataFiltered = histData.filter((i) => {
    if (histCatFilter && i.category_id !== histCatFilter) return false;
    if (histSearch) {
      const q = histSearch.toLowerCase();
      return (
        i.product_name?.toLowerCase().includes(q) ||
        i.sku?.toLowerCase().includes(q) ||
        i.serial_no?.toLowerCase().includes(q) ||
        i.last_address?.toLowerCase().includes(q) ||
        i.chamber_code?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const histSummaryData = useMemo(() => {
    const summaryMap = new Map<string, any>();

    histDataFiltered.forEach((item) => {
      const sku = item.sku || '';
      const key = `${sku || item.product_name}__${item.unit}`;
      let summary = summaryMap.get(key);
      if (!summary) {
        summary = {
          sku,
          product_name: item.product_name,
          unit: item.unit,
          qty_net: 0,
          qty_in: 0,
          qty_out: 0,
          qty_move_in: 0,
          qty_move_out: 0,
          qty_adj: 0,
          item_count: 0,
          addresses: new Set<string>(),
          chambers: new Set<string>(),
        };
        summaryMap.set(key, summary);
      }

      summary.qty_net += item.qty_net;
      summary.qty_in += item.qty_in;
      summary.qty_out += item.qty_out;
      summary.qty_move_in += item.qty_move_in;
      summary.qty_move_out += item.qty_move_out;
      summary.qty_adj += item.qty_adj ?? 0;
      summary.item_count += 1;
      if (item.last_address && item.last_address !== '—') summary.addresses.add(item.last_address);
      if (item.chamber_code) summary.chambers.add(item.chamber_code);
    });

    return Array.from(summaryMap.values())
      .map((item) => ({
        ...item,
        last_address: Array.from(item.addresses).sort().join(', ') || '—',
        chamber_code: Array.from(item.chambers).sort().join(', '),
      }))
      .sort((a, b) =>
        (a.sku || a.product_name).localeCompare(b.sku || b.product_name, undefined, {
          numeric: true,
          sensitivity: 'base',
        }),
      );
  }, [histDataFiltered]);
  const displayedHistData = histSummaryMode ? histSummaryData : histDataFiltered;

  async function changeStatus(newStatus: ProductStatus, statusReason: string) {
    if (!statusModalData) return;
    setSavingStatus(true);
    const userId = (session?.user as any)?.id;

    try {
      await apiPatch('/api/inventory', {
        id: statusModalData.id,
        product_status: newStatus,
        status_reason: statusReason || null,
        status_changed_by: userId,
        status_changed_at: new Date().toISOString(),
      });
      setInventory((prev) =>
        prev.map((item) =>
          item.id === statusModalData.id
            ? {
                ...item,
                product_status: newStatus,
                status_reason: statusReason || null,
                status_changed_by: userId,
                status_changed_at: new Date().toISOString(),
              }
            : item,
        ),
      );
      setStatusModalOpen(false);
      setStatusModalData(null);
    } catch (err: any) {
      alert('Gagal ubah status: ' + err.message);
    } finally {
      setSavingStatus(false);
    }
  }

  // Buka popup catatan status dari kolom aksi (icon StickyNote) pada baris inventory.
  function openStatusNote(row: any) {
    setStatusNoteModalData({
      id: row.id,
      serial_no: row.serial_no,
      product_name: row.product_name,
      product_status: row.product_status || '',
      status_reason: row.status_reason || null,
    });
    setStatusNoteModalOpen(true);
  }

  const handleDetailSort = useCallback(
    (key: SortKeyDetail) => {
      if (dSortKey === key) setDSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      else {
        setDSortKey(key);
        setDSortDir('asc');
      }
    },
    [dSortKey],
  );

  const handleSummarySort = useCallback(
    (key: SortKeySummary) => {
      if (sSortKey === key) setSSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      else {
        setSSortKey(key);
        setSSortDir('asc');
      }
    },
    [sSortKey],
  );

  const loadData = useCallback(async () => {
    if (!activeChamberIds.length) return;
    setLoading(true);
    try {
      const [invData, catData, ownerData, stdData, prodStdData] = await Promise.all([
        apiGet('/api/inventory', {
          chamber_ids: activeChamberIds.join(','),
          with_category: 'true',
          with_product: 'true',
          with_chamber: 'true',
          limit: '100000',
        }),
        apiGet('/api/categories'),
        apiGet('/api/owners', { location_id: activeLocation?.id }),
        // Satu standar palet per chamber & satuan; boleh gagal (tabel belum ada) -> fallback.
        apiGet('/api/pallet-standards', { chamber_ids: activeChamberIds.join(',') }).catch(
          () => [],
        ),
        // Override per produk; boleh gagal -> abaikan, ikut standar chamber.
        apiGet('/api/pallet-product-standards', {
          chamber_ids: activeChamberIds.join(','),
        }).catch(() => []),
      ]);
      setOwners(ownerData || []);

      const stdMap: Record<string, Record<string, number>> = {};
      for (const s of Array.isArray(stdData) ? stdData : []) {
        const ch = s?.chamber_id;
        const u = String(s?.unit ?? '')
          .trim()
          .toLowerCase();
        const q = Number(s?.max_qty);
        if (!ch || !u || !(q > 0)) continue;
        (stdMap[ch] ??= {})[u] = q;
      }
      setPalletStandards(stdMap);

      const prodStdMap: Record<string, Record<string, Record<string, number>>> = {};
      for (const s of Array.isArray(prodStdData) ? prodStdData : []) {
        const ch = s?.chamber_id;
        const pid = s?.product_id;
        const u = String(s?.unit ?? '')
          .trim()
          .toLowerCase();
        const q = Number(s?.max_qty);
        if (!ch || !pid || !u || !(q > 0)) continue;
        ((prodStdMap[ch] ??= {})[pid] ??= {})[u] = q;
      }
      setProductStandards(prodStdMap);

      const data = (invData || []).map((i: any) => ({
        ...i,
        // category_name, category_color, sku sudah ada dari API (Drizzle join + toSnake)
        chamber_code: chamberMap[i.chamber_id] || '—',
      }));

      setInventory(data);
      setCategories(catData || []);
    } finally {
      setLoading(false);
    }
  }, [activeChamberIds.join(',')]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const isExpSoon = (exp: string) =>
    !!exp && new Date(exp).getTime() - Date.now() < 30 * 24 * 3600 * 1000;

  const [statusFilter, setStatusFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [owners, setOwners] = useState<Owner[]>([]);
  // chamber_id -> satuan (lowercase) -> kapasitas per palet (default chamber)
  const [palletStandards, setPalletStandards] = useState<Record<string, Record<string, number>>>(
    {},
  );
  // chamber_id -> product_id -> satuan (lowercase) -> kapasitas per palet (override produk)
  const [productStandards, setProductStandards] = useState<
    Record<string, Record<string, Record<string, number>>>
  >({});

  const filtered = inventory.filter((i) => {
    if (catFilter && i.category_id !== catFilter) return false;
    if (statusFilter && (i.product_status || '') !== statusFilter) return false;
    if (ownerFilter && i.owner_id !== ownerFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        i.product_name?.toLowerCase().includes(q) ||
        i.owner_code?.toLowerCase().includes(q) ||
        i.owner_name?.toLowerCase().includes(q) ||
        i.serial_no?.toLowerCase().includes(q) ||
        i.address?.toLowerCase().includes(q) ||
        i.batch_no?.toLowerCase().includes(q) ||
        i.chamber_code?.toLowerCase().includes(q)
      );
    }
    return true;
  });

  useEffect(() => {
    setDetailPage(1);
    setSummaryPage(1);
  }, [search, catFilter, statusFilter, ownerFilter, chamberFilter, summaryMode, perPage]);

  // ── Ringkasan inventory (mengikuti filter aktif) ──────────
  const summary360 = useMemo(() => {
    const rows = filtered;
    const unitKey = (u: unknown) => String(u ?? '').trim() || '—';
    const qtyOf = (i: any) => Number(i.qty) || 0;

    const uniqProducts = new Set(rows.map((i: any) => i.product_id || i.sku || i.product_name))
      .size;

    const qtyByUnit = new Map<string, number>();
    const reservedByUnit = new Map<string, number>();
    const availableByUnit = new Map<string, number>();
    rows.forEach((i: any) => {
      const u = unitKey(i.unit);
      const qty = qtyOf(i);
      const res = Number(i.reserved_qty) || 0;
      qtyByUnit.set(u, (qtyByUnit.get(u) ?? 0) + qty);
      if (res > 0) reservedByUnit.set(u, (reservedByUnit.get(u) ?? 0) + res);
      availableByUnit.set(u, (availableByUnit.get(u) ?? 0) + qty - res);
    });

    // Mendekati expired (<= 60 hari, termasuk yang sudah lewat)
    const EXP_SOON_DAYS = 60;
    const expiring = rows
      .map((i: any) => ({ row: i, rem: getRemainingDays(i.exp_date) }))
      .filter((x: any) => x.rem !== null && x.rem <= EXP_SOON_DAYS)
      .sort((a: any, b: any) => a.rem - b.rem);
    const expQtyByUnit = new Map<string, number>();
    expiring.forEach(({ row }: any) => {
      const u = unitKey(row.unit);
      expQtyByUnit.set(u, (expQtyByUnit.get(u) ?? 0) + qtyOf(row));
    });
    const expiringProductCount = new Set(
      expiring.map(({ row }: any) => row.product_id || row.sku || row.product_name),
    ).size;

    // Produk yang tersebar di lebih dari satu alamat
    const productGroups = new Map<
      string,
      {
        name: string;
        productId: string | null;
        totalByUnit: Map<string, number>;
        addresses: Map<
          string,
          {
            address: string;
            chamber_id: string | null | undefined;
            chamber_code: string;
            count: number;
            qtyByUnit: Map<string, number>;
          }
        >;
      }
    >();
    rows.forEach((i: any) => {
      const key = String(i.product_id || i.sku || i.product_name);
      let g = productGroups.get(key);
      if (!g) {
        g = {
          name: i.product_name || '—',
          productId: i.product_id ?? null,
          totalByUnit: new Map(),
          addresses: new Map(),
        };
        productGroups.set(key, g);
      }
      const addrKey = String(i.address || '—');
      let a = g.addresses.get(addrKey);
      if (!a) {
        a = {
          address: addrKey,
          chamber_id: i.chamber_id,
          chamber_code: i.chamber_code || '—',
          count: 0,
          qtyByUnit: new Map(),
        };
        g.addresses.set(addrKey, a);
      }
      a.count += 1;
      const u = unitKey(i.unit);
      const q = qtyOf(i);
      a.qtyByUnit.set(u, (a.qtyByUnit.get(u) ?? 0) + q);
      g.totalByUnit.set(u, (g.totalByUnit.get(u) ?? 0) + q);
    });
    // Kapasitas palet: override produk menang atas default chamber, fallback:
    // 50 untuk satuan karton, 1 untuk satuan lain. Mixed chamber: kapasitas
    // terkecil yang terdaftar dipakai supaya rekomendasi konservatif.
    // Basis hitungan = satuan dominan (karton-like bila ada).
    const capacityFor = (chamberId: unknown, productId: unknown, unit: unknown): number => {
      const u = String(unit ?? '')
        .trim()
        .toLowerCase();
      const perChamber = typeof chamberId === 'string' ? palletStandards[chamberId] : undefined;
      const override =
        typeof chamberId === 'string' && typeof productId === 'string'
          ? productStandards[chamberId]?.[productId]?.[u]
          : undefined;
      const std = override ?? perChamber?.[u];
      if (Number.isFinite(std) && (std as number) > 0) return std as number;
      return isCartonLikeUnit(String(unit ?? '')) ? 50 : 1;
    };
    const multiAddress = Array.from(productGroups.values())
      .map((g) => {
        // Satuan dominan: karton-like dengan qty terbesar, atau satuan dengan qty terbesar
        const unitTotals = new Map<string, number>();
        g.addresses.forEach((a) => {
          a.qtyByUnit.forEach((qty, unit) => {
            unitTotals.set(unit, (unitTotals.get(unit) ?? 0) + qty);
          });
        });
        const cartonEntries = Array.from(unitTotals.entries())
          .filter(([u]) => isCartonLikeUnit(u))
          .sort((a, b) => b[1] - a[1]);
        const allEntries = Array.from(unitTotals.entries()).sort((a, b) => b[1] - a[1]);
        const dominantUnit = cartonEntries[0]?.[0] ?? allEntries[0]?.[0] ?? '';
        const dominantQty = dominantUnit ? (unitTotals.get(dominantUnit) ?? 0) : 0;

        const addrs = Array.from(g.addresses.values())
          .map((a) => {
            const qtyByUnit = qtyByUnitSorted(a.qtyByUnit);
            return {
              address: a.address,
              chamber_id: a.chamber_id,
              chamber_code: a.chamber_code,
              count: a.count,
              qtyByUnit,
              dominantQty: a.qtyByUnit.get(dominantUnit) ?? 0,
              capacity: capacityFor(a.chamber_id, g.productId, dominantUnit),
              qtyTotal: qtyByUnit.reduce((s, [, qty]) => s + qty, 0),
            };
          })
          .sort(
            (a, b) => b.dominantQty - a.dominantQty || b.count - a.count || b.qtyTotal - a.qtyTotal,
          );
        const labelCount = addrs.reduce((s, a) => s + a.count, 0);
        const cap = addrs.length ? Math.min(...addrs.map((a) => a.capacity)) : 1;
        const needed = cap > 1 ? Math.max(1, Math.ceil(dominantQty / cap)) : 1;
        const keptAddrs = addrs.slice(0, needed);
        const movedAddrs = addrs.slice(needed);
        const movedLabels = movedAddrs.reduce((s, a) => s + a.count, 0);

        // Greedy: isi tiap alamat yang dipertahankan sampai kapasitas, lalu tentukan tujuan pindah
        const moves: { from: string; to: string; qty?: number }[] = [];
        if (cap > 1) {
          const avail = keptAddrs.map((a) => Math.max(0, a.capacity - a.dominantQty));
          movedAddrs.forEach((m) => {
            let need = m.dominantQty;
            if (need <= 0) {
              moves.push({ from: m.address, to: keptAddrs[0]?.address ?? '-' });
              return;
            }
            for (let i = 0; i < keptAddrs.length && need > 0; i++) {
              if (avail[i] <= 0) continue;
              const take = Math.min(avail[i], need);
              moves.push({ from: m.address, to: keptAddrs[i].address, qty: take });
              avail[i] -= take;
              need -= take;
            }
          });
        } else {
          movedAddrs.forEach((m) => {
            moves.push({ from: m.address, to: keptAddrs[0]?.address ?? '-' });
          });
        }

        return {
          name: g.name,
          addressCount: addrs.length,
          labelCount,
          addresses: addrs,
          totalByUnit: qtyByUnitSorted(g.totalByUnit),
          unit: dominantUnit,
          unitQty: dominantQty,
          capacity: cap,
          karton: isCartonLikeUnit(dominantUnit),
          needed,
          kept: keptAddrs.map((a) => a.address),
          moved: movedAddrs.map((a) => a.address),
          movedLabels,
          moves,
          target: keptAddrs[0]?.address ?? '-',
        };
      })
      .filter((g) => g.addressCount > 1)
      .sort((a, b) => b.addressCount - a.addressCount || b.labelCount - a.labelCount);

    // FEFO: urutan picking berdasarkan exp terdekat
    const fefo = rows
      .filter((i: any) => i.exp_date)
      .map((i: any) => ({ row: i, rem: getRemainingDays(i.exp_date) as number }))
      .sort((a: any, b: any) => a.rem - b.rem)
      .slice(0, 10);

    // FIFO: urutan picking berdasarkan tanggal masuk terlama
    const fifo = [...rows]
      .sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .slice(0, 10);

    // Aging / stay days per produk
    const agingMap = new Map<
      string,
      { name: string; stays: number[]; labels: number; qtyByUnit: Map<string, number> }
    >();
    rows.forEach((i: any) => {
      const key = String(i.product_id || i.sku || i.product_name);
      let a = agingMap.get(key);
      if (!a) {
        a = { name: i.product_name || '—', stays: [], labels: 0, qtyByUnit: new Map() };
        agingMap.set(key, a);
      }
      const stay = getStayDays(i.created_at);
      if (stay !== null) a.stays.push(stay);
      a.labels += 1;
      const u = unitKey(i.unit);
      a.qtyByUnit.set(u, (a.qtyByUnit.get(u) ?? 0) + qtyOf(i));
    });
    const agingAll = Array.from(agingMap.values())
      .map((a) => {
        const maxStay = a.stays.length ? Math.max(...a.stays) : 0;
        const avgStay = a.stays.length
          ? Math.round(a.stays.reduce((s, v) => s + v, 0) / a.stays.length)
          : 0;
        return { ...a, maxStay, avgStay, qtyByUnit: qtyByUnitSorted(a.qtyByUnit) };
      })
      .sort((a, b) => b.maxStay - a.maxStay);
    const agingOver90 = agingAll.filter((a) => a.maxStay > 90).length;
    const aging = agingAll.slice(0, 8);

    // Konversi ke pcs (isi per karton), khusus satuan karton
    const pcsMap = new Map<
      string,
      { name: string; isi: number; unit: string; qty: number; pcs: number }
    >();
    rows.forEach((i: any) => {
      const isi = Number(i.isi_per_carton) || 0;
      if (isi <= 0 || !isCartonLikeUnit(i.unit)) return;
      const key = String(i.product_id || i.sku || i.product_name);
      let p = pcsMap.get(key);
      if (!p) {
        p = { name: i.product_name || '—', isi, unit: i.unit, qty: 0, pcs: 0 };
        pcsMap.set(key, p);
      }
      p.qty += qtyOf(i);
      p.pcs += qtyOf(i) * isi;
    });
    const pcsList = Array.from(pcsMap.values()).sort((a, b) => b.pcs - a.pcs);
    const totalPcs = pcsList.reduce((s, p) => s + p.pcs, 0);

    // Semua alamat yang isinya di bawah kapasitas (bisa direkomendasikan
    // pindah atau belum bisa digabung), satu baris per alamat.
    const problemRows = multiAddress.flatMap((g: any) =>
      g.addresses
        .filter((a: any) => a.dominantQty < a.capacity)
        .map((a: any) => ({
          name: g.name,
          unit: g.unit,
          capacity: a.capacity,
          address: a.address,
          chamberCode: a.chamber_code,
          qtyByUnit: a.qtyByUnit,
          dominantQty: a.dominantQty,
          labelCount: a.count,
          moves: g.moves.filter((mv: any) => mv.from === a.address),
        })),
    );
    const problemGroupsMap = new Map<
      string,
      { name: string; unit: string; capacity: number; rows: any[] }
    >();
    for (const r of problemRows) {
      const grp = problemGroupsMap.get(r.name) ?? {
        name: r.name,
        unit: r.unit,
        capacity: r.capacity,
        rows: [] as any[],
      };
      grp.rows.push(r);
      problemGroupsMap.set(r.name, grp);
    }
    const problemGroups = Array.from(problemGroupsMap.values()).map((grp) => ({
      ...grp,
      rows: [...grp.rows].sort((a, b) => a.dominantQty - b.dominantQty),
    }));

    return {
      uniqProducts,
      qtyByUnit: qtyByUnitSorted(qtyByUnit),
      reservedByUnit: qtyByUnitSorted(reservedByUnit),
      availableByUnit: qtyByUnitSorted(availableByUnit),
      expiring,
      expiringCount: expiring.length,
      expiringProductCount,
      expQtyByUnit: qtyByUnitSorted(expQtyByUnit),
      multiAddress,
      problemRows,
      problemGroups,
      fefo,
      fifo,
      aging,
      agingOver90,
      pcsList: pcsList.slice(0, 6),
      totalPcs,
      attentionCount: problemRows.length + expiring.length,
    };
  }, [filtered, palletStandards, productStandards]);

  const sortedDetail = useMemo(() => {
    return [...filtered].sort((a, b) => {
      let va: any, vb: any;
      if (dSortKey === 'remaining') {
        va = getRemainingDays(a.exp_date) ?? Infinity;
        vb = getRemainingDays(b.exp_date) ?? Infinity;
      } else if (dSortKey === 'exp_date') {
        va = a.exp_date ? new Date(a.exp_date).getTime() : Infinity;
        vb = b.exp_date ? new Date(b.exp_date).getTime() : Infinity;
      } else if (dSortKey === 'created_at') {
        va = new Date(a.created_at).getTime();
        vb = new Date(b.created_at).getTime();
      } else if (dSortKey === 'stay_days') {
        va = getStayDays(a.created_at) ?? -1;
        vb = getStayDays(b.created_at) ?? -1;
      } else if (dSortKey === 'qty') {
        va = a.qty ?? 0;
        vb = b.qty ?? 0;
      } else if (dSortKey === 'address') {
        return compareByAddressSort(a, b) * (dSortDir === 'asc' ? 1 : -1);
      } else {
        va = (a[dSortKey] ?? '').toString().toLowerCase();
        vb = (b[dSortKey] ?? '').toString().toLowerCase();
      }

      if (va === vb) return 0;
      return (va < vb ? -1 : 1) * (dSortDir === 'asc' ? 1 : -1);
    });
  }, [filtered, dSortKey, dSortDir]);

  const detailPaged = useMemo(
    () => sortedDetail.slice((detailPage - 1) * perPage, detailPage * perPage),
    [sortedDetail, detailPage, perPage],
  );

  const summaryRaw: any[] = useMemo(
    () =>
      (
        Object.values(
          filtered.reduce(
            (acc: Record<string, any>, item) => {
              const key = item.product_id || item.sku || item.product_name;
              if (!acc[key])
                acc[key] = {
                  ...item,
                  totalQty: 0,
                  reservedQty: 0,
                  availableQty: 0,
                  itemCount: 0,
                  minRemaining: Infinity,
                  chamberCodes: new Set<string>(),
                  locationMap: new Map<string, any>(),
                  qtyByUnit: new Map<string, number>(),
                };
              const qty = item.qty || 0;
              const reserved = item.reserved_qty || 0;
              const unitKey = String(item.unit ?? '').trim() || '—';

              acc[key].qtyByUnit.set(unitKey, (acc[key].qtyByUnit.get(unitKey) ?? 0) + qty);

              acc[key].totalQty += qty;
              acc[key].reservedQty += reserved;
              acc[key].availableQty += qty - reserved;
              acc[key].itemCount += 1;
              if (item.chamber_code) acc[key].chamberCodes.add(item.chamber_code);
              const rem = getRemainingDays(item.exp_date);
              if (rem !== null && rem < acc[key].minRemaining) acc[key].minRemaining = rem;

              const locKey = `${item.address || '—'}__${item.chamber_code || '—'}`;
              if (!acc[key].locationMap.has(locKey)) {
                acc[key].locationMap.set(locKey, {
                  address: item.address || '—',
                  address_sort: item.address_sort ?? null,
                  chamber_code: item.chamber_code || '—',
                  qty: 0,
                  unit: item.unit || '—',
                  exp_dates: new Set<string>(),
                  minRemaining: Infinity,
                  product_status: item.product_status || 'release',
                  status_reason: item.status_reason || null,
                });
              }
              const locEntry = acc[key].locationMap.get(locKey);
              locEntry.qty += qty;
              if (item.exp_date) locEntry.exp_dates.add(item.exp_date);
              if (rem !== null && rem < locEntry.minRemaining) locEntry.minRemaining = rem;

              return acc;
            },
            {} as Record<string, any>,
          ),
        ) as any[]
      ).map((i: any) => ({
        ...i,
        minRemaining: i.minRemaining === Infinity ? null : i.minRemaining,
        qtyByUnit: qtyByUnitSorted(i.qtyByUnit as Map<string, number>),
        chamberCodesStr: Array.from(i.chamberCodes as Set<string>)
          .sort()
          .join(', '),
        locations: Array.from(i.locationMap.values())
          .map((loc: any) => ({
            address: loc.address,
            address_sort: loc.address_sort,
            chamber_code: loc.chamber_code,
            qty: loc.qty,
            unit: loc.unit,
            exp_dates: [...loc.exp_dates].sort(),
            minRemaining: loc.minRemaining === Infinity ? null : loc.minRemaining,
            product_status: loc.product_status,
            status_reason: loc.status_reason,
          }))
          .sort(compareByAddressSort),
      })),
    [filtered],
  );

  const sortedSummary = useMemo(() => {
    return [...summaryRaw].sort((a, b) => {
      let va: any, vb: any;
      if (sSortKey === 'totalQty') {
        va = a.totalQty ?? 0;
        vb = b.totalQty ?? 0;
      } else if (sSortKey === 'minRemaining') {
        va = a.minRemaining ?? Infinity;
        vb = b.minRemaining ?? Infinity;
      } else {
        va = (a[sSortKey] ?? '').toString().toLowerCase();
        vb = (b[sSortKey] ?? '').toString().toLowerCase();
      }
      if (va === vb) return 0;
      return (va < vb ? -1 : 1) * (sSortDir === 'asc' ? 1 : -1);
    });
  }, [summaryRaw, sSortKey, sSortDir]);

  const summaryPaged = useMemo(
    () => sortedSummary.slice((summaryPage - 1) * perPage, summaryPage * perPage),
    [sortedSummary, summaryPage, perPage],
  );

  // Total mengikuti data yang sedang tampil (sudah kena filter pemilik/kategori/status/pencarian)
  const totalQty = filtered.reduce((s, i) => s + (i.qty || 0), 0);
  const totalQtyByUnit = new Map<string, number>();
  filtered.forEach((i) => {
    const unitKey = String(i.unit ?? '').trim() || '—';
    totalQtyByUnit.set(unitKey, (totalQtyByUnit.get(unitKey) ?? 0) + (Number(i.qty) || 0));
  });

  // ── Print ──
  function inventoryPrint() {
    if (!activeChamberIds.length) return;
    const printRows = (summaryMode ? sortedSummary : sortedDetail)
      .map(
        (i, idx) => `
      <tr>
        <td>${idx + 1}</td>
        ${isMultiChamber && !summaryMode ? `<td style="font-family:monospace;font-size:9pt;color:#1d4ed8">${i.chamber_code || '—'}</td>` : ''}
        ${!summaryMode ? `<td style="font-family:monospace;font-size:10pt">${i.serial_no || '—'}</td>` : ''}
        <td style="font-weight:700;color:${i.category_color || '#888'}">${i.category_name || '—'}</td>
        <td style="font-family:monospace">${i.sku || '—'}</td>
        <td>${i.product_name || '—'}</td>
        <td style="text-align:center">${summaryMode ? i.totalQty : i.qty}</td>
        <td>${i.unit || '—'}</td>
        ${
          !summaryMode
            ? `
          <td style="text-align:center;font-weight:700;color:#c97706">${i.reserved_qty > 0 ? i.reserved_qty : '—'}</td>
          <td>${safeFormatDate(i.exp_date)}</td>
          <td>${i.exp_date ? getRemainingDays(i.exp_date) + ' hari' : '—'}</td>
          <td style="font-family:monospace;font-weight:700">${i.address || '—'}</td>
          <td>${i.batch_no || '—'}</td>
          <td style="font-size:10pt;color:#555">${i.notes || '—'}</td>
          <td style="font-size:10pt;color:#666">${safeFormatDate(i.created_at, 'd MMM yyyy', id)}</td>
<td style="text-align:center">${formatStayDays(getStayDays(i.created_at))}</td>
        `
            : `
          <td>${i.minRemaining !== null ? i.minRemaining + ' hari' : '—'}</td>
          <td style="text-align:center">${i.itemCount} lokasi</td>
          ${isMultiChamber ? `<td style="font-family:monospace;font-size:9pt">${i.chamberCodesStr || '—'}</td>` : ''}
        `
        }
      </tr>
    `,
      )
      .join('');

    const headers = summaryMode
      ? [
          'No',
          'Kategori',
          'SKU',
          'Produk',
          'Total Qty',
          'Satuan',
          'Min. Sisa Hari',
          'Lokasi',
          'Stay',
          ...(isMultiChamber ? ['Chamber'] : []),
        ]
      : [
          'No',
          ...(isMultiChamber ? ['Chamber'] : []),
          'Serial No',
          'Kategori',
          'SKU',
          'Produk',
          'Qty',
          'Satuan',
          'Reserved',
          'Exp Date',
          'Sisa Hari',
          'Alamat',
          'Batch',
          'Catatan',
          'Tgl Masuk',
          'Stay',
        ];

    const win = window.open('', '_blank', 'width=1000,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Inventory ${locationLabel}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body  { font-family: Arial, sans-serif; font-size: 10pt; color: #111; }
  .hdr  { display:flex; justify-content:space-between; border-bottom:2px solid #111; padding-bottom:6px; margin-bottom:8px; }
  .hdr h1 { font-size:14pt; font-weight:900; margin:0; }
  .hdr p  { font-size:9pt; color:#555; margin:2px 0 0; }
  .meta   { text-align:right; font-size:9pt; color:#555; }
  table   { width:100%; border-collapse:collapse; }
  th      { background:#f0f0f0; padding:5px 7px; text-align:left; font-size:9pt; border-bottom:2px solid #999; white-space:nowrap; }
  td      { padding:4px 7px; border-bottom:1px solid #ddd; font-size:10pt; }
  .foot   { margin-top:8mm; font-size:7pt; color:#888; border-top:1px solid #ccc; padding-top:3px; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>LAPORAN INVENTORY${summaryMode ? ' (RINGKASAN)' : ''}</h1>
    <p>${locationLabel} — Warehouse Management System</p>
  </div>
  <div class="meta">
    <div>Total: ${filtered.length} item · ${totalQty} qty</div>
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>
<table>
  <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
  <tbody>${printRows}</tbody>
</table>
<div class="foot">Cold Storage WMS — Inventory ${locationLabel}</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  function printSelectedSlotLocations(item: any) {
    if (!item) return;
    const rows = item.locations
      .map(
        (loc: any, idx: number) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${loc.address}</td>
          <td>${loc.chamber_code}</td>
          <td style="text-align:center">${loc.qty}</td>
          <td>${loc.unit}</td>
          <td>${loc.exp_dates.length ? loc.exp_dates.join(', ') : '—'}</td>
        </tr>
      `,
      )
      .join('');

    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Lokasi Slot - ${item.product_name}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: Arial, sans-serif; color: #111; font-size: 10pt; }
  .hdr { margin-bottom: 12px; }
  .hdr h1 { font-size: 14pt; margin:0; }
  .hdr p { margin: 4px 0 0; color: #555; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
  th { background: #f5f5f5; }
  .meta { margin-top: 8px; font-size: 9pt; color: #333; }
</style>
</head><body>
<div class="hdr">
  <h1>Lokasi Slot: ${item.product_name}</h1>
  <p>SKU: ${item.sku || '—'} · Total Qty: ${item.totalQty} · Slot: ${item.itemCount}</p>
</div>
<div class="meta">Gudang: ${locationLabel}${isMultiChamber ? ` · Chamber: ${item.chamberCodesStr || '—'}` : ''}</div>
<table>
  <thead>
    <tr>
      <th>No</th>
      <th>Alamat Slot</th>
      <th>Chamber</th>
      <th>Qty</th>
      <th>Satuan</th>
      <th>Exp Date</th>
    </tr>
  </thead>
  <tbody>${rows}</tbody>
</table>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  // ── Export Excel ──
  function exportExcel() {
    try {
      if (!activeChamberIds.length) {
        alert('Pilih lokasi terlebih dahulu');
        return;
      }
      if (filtered.length === 0) {
        alert('Tidak ada data untuk diekspor');
        return;
      }

      const now = format(new Date(), 'd MMM yyyy HH:mm', { locale: id });
      let wb: XLSX.WorkBook;

      if (summaryMode) {
        if (sortedSummary.length === 0) {
          alert('Tidak ada data ringkasan untuk diekspor');
          return;
        }
        const rows = sortedSummary.map((i, idx) => ({
          No: idx + 1,
          Kategori: i.category_name || '—',
          SKU: i.sku || '—',
          Produk: i.product_name || '—',
          'Total Qty': i.totalQty,
          Satuan: i.unit || '—',
          'Min. Sisa Hari': i.minRemaining !== null ? i.minRemaining : '—',
          'Jumlah Lokasi': i.itemCount,
          ...(isMultiChamber ? { Chamber: i.chamberCodesStr } : {}),
        }));
        const ws = XLSX.utils.json_to_sheet(rows);
        _autoWidth(ws, rows);
        wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Ringkasan');
      } else {
        if (sortedDetail.length === 0) {
          alert('Tidak ada data detail untuk diekspor');
          return;
        }
        const rows = sortedDetail.map((i, idx) => ({
          No: idx + 1,
          ...(isMultiChamber ? { Chamber: i.chamber_code } : {}),
          'Serial No': i.serial_no || '—',
          Pemilik: i.owner_code || '—',
          Kategori: i.category_name || '—',
          SKU: i.sku || '—',
          Produk: i.product_name || '—',
          Qty: i.qty,
          Satuan: i.unit || '—',
          Reserved: i.reserved_qty > 0 ? i.reserved_qty : '—',
          'Exp Date': safeFormatDate(i.exp_date),
          'Sisa Hari': getRemainingDays(i.exp_date) !== null ? getRemainingDays(i.exp_date) : '—',
          Alamat: i.address || '—',
          Status: i.product_status || '',
          Batch: i.batch_no || '—',
          Catatan: i.notes || '—',
          'Tgl Masuk': safeFormatDate(i.created_at, 'd MMM yyyy', id),
        }));
        const ws = XLSX.utils.json_to_sheet(rows);
        _autoWidth(ws, rows);
        wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Detail');
      }

      const infoRows = [
        { Key: 'Lokasi', Value: locationLabel },
        { Key: 'Mode', Value: summaryMode ? 'Detail' : 'Ringkasan' },
        { Key: 'Total Item', Value: filtered.length },
        { Key: 'Total Qty', Value: totalQty },
        {
          Key: 'Filter Kategori',
          Value: catFilter
            ? categories.find((c) => c.id === catFilter)?.name || catFilter
            : 'Semua',
        },
        { Key: 'Diekspor', Value: now },
      ];
      const wsInfo = XLSX.utils.json_to_sheet(infoRows);
      _autoWidth(wsInfo, infoRows);
      XLSX.utils.book_append_sheet(wb, wsInfo, 'Info');

      const locCode = (activeLocation?.code || activeChamber?.code || 'wh').replace(
        /[^a-zA-Z0-9_-]/g,
        '_',
      );
      const filename = `inventory_${locCode}_${format(new Date(), 'yyyyMMdd_HHmm')}.xlsx`;
      XLSX.writeFile(wb, filename);
    } catch (error) {
      console.error('Error exporting Excel:', error);
      alert(`Gagal export Excel: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  if (!activeChamber && !activeLocation) return <LoadingState />;
  const isHistoricalTab = () => activeTab === 'historical';

  if (isHistoricalTab())
    return (
      <div>
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <div>
            <h1
              className="font-cond font-black text-xl tracking-widest uppercase"
              style={{ color: 'var(--accent)' }}
            >
              Inventory
            </h1>
            <div className="text-[12px] mt-0.5 font-semibold" style={{ color: 'var(--dim)' }}>
              Lokasi : {locationLabel}
            </div>
          </div>
        </div>

        <div className="mb-4" />

        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-4 text-center">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ color: 'var(--dim)' }}
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M8 14s1.5 2 4 2 4-2 4-2" />
            <line x1="9" y1="9" x2="9.01" y2="9" />
            <line x1="15" y1="9" x2="15.01" y2="9" />
          </svg>
          <p role="status" className="max-w-xl text-sm" style={{ color: 'var(--dim)' }}>
            Mohon maaf yaaa,.. halaman ini sedang dalam pengembangan, sampai dengan waktu yang tidak
            ditentukan. Terima kasih atas pengertiannya.
          </p>
        </div>
      </div>
    );

  return (
    <div>
      {/* ── Judul ── */}
      <div className="mb-2 flex items-end justify-between flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Inventory
          </h1>
          <div className="text-[12px] mt-0.5 font-semibold" style={{ color: 'var(--dim)' }}>
            Lokasi : {locationLabel}
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <InventoryMenuDropdown
            activeTab={activeTab}
            onChangeTab={(v) => setActiveTab(v)}
            view={summaryMode ? 'product' : 'label'}
            onChangeView={(v) => setSummaryMode(v === 'product')}
            analisa={summaryOpen ? 'shown' : 'hidden'}
            onChangeAnalisa={(v) => setSummaryOpen(v === 'shown')}
            canPrint={!loading && filtered.length > 0}
            onPrintPdf={inventoryPrint}
            onPrintExcel={exportExcel}
          />
        </div>
      </div>

      {/* ── Toolbar: filter ── */}
      <div
        className="mb-4 rounded-lg"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        {/* Baris 1: Filter */}
        <div className="flex items-center gap-1.5 flex-wrap px-3 py-2">
          <ListFilter size={13} style={{ color: 'var(--dim)' }} aria-hidden />
          {/* Filter Chamber — hanya tampil jika lokasi punya >1 chamber */}
          {isMultiChamber && (
            <select
              value={chamberFilter}
              onChange={(e) => setChamberFilter(e.target.value)}
              className="form-input text-xs py-1.5"
              style={{
                width: '140px',
                borderColor: chamberFilter ? 'var(--accent)' : undefined,
              }}
              aria-label="Filter chamber"
            >
              <option value="">Semua Chamber</option>
              {locationChambers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code}
                </option>
              ))}
            </select>
          )}
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="form-input text-xs py-1.5"
            style={{ width: '155px' }}
            aria-label="Filter kategori"
          >
            <option value="">Semua Kategori</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="form-input text-xs py-1.5"
            style={{ width: '145px' }}
            aria-label="Filter pemilik"
          >
            <option value="">Semua Pemilik</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id} style={{ color: resolveOwnerColor(o.code, o.color) }}>
                ● {o.code} — {o.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="form-input text-xs py-1.5"
            style={{ width: '115px' }}
            aria-label="Filter status"
          >
            <option value="">Semua Status</option>
            <option value="release">Release</option>
            <option value="hold">Hold</option>
            <option value="damage">Damage</option>
          </select>
          <div className="relative flex-1 min-w-[140px]">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--dim)' }}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari produk / serial / alamat..."
              className="form-input text-xs py-1.5 w-full"
              style={{ paddingLeft: '2.2rem' }}
              aria-label="Cari inventory"
            />
          </div>
        </div>
      </div>

      {/* ══════════════ TAB: STOK SEKARANG ══════════════ */}
      {activeTab === 'current' && (
        <>
          {/* ═══════ RINGKASAN INVENTORY ═══════ */}
          {summaryOpen && (
            <div
              className="mb-4 rounded-lg overflow-hidden"
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--border)',
              }}
            >
              <PanelHeader icon={<PieChart size={13} />} title="Ringkasan Inventory" />
              <div className="p-3 flex flex-col gap-3">
                {/* KPI strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
                  <KpiCard label="Produk" accent="var(--accent)">
                    <div
                      className="text-2xl font-black tabular-nums leading-none"
                      style={{ color: 'var(--text)' }}
                    >
                      {summary360.uniqProducts}
                    </div>
                    <div className="mt-1 text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                      jenis produk
                    </div>
                  </KpiCard>
                  <KpiCard label="Label" accent="var(--accent)">
                    <div
                      className="text-2xl font-black tabular-nums leading-none"
                      style={{ color: 'var(--text)' }}
                    >
                      {filtered.length}
                    </div>
                    <div className="mt-1 text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                      label fisik
                    </div>
                  </KpiCard>
                  <KpiCard label="Total Qty" accent="var(--accent)">
                    {summary360.qtyByUnit.length === 0 ? (
                      <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>
                        0
                      </div>
                    ) : (
                      summary360.qtyByUnit.map(([unit, qty]) => (
                        <div
                          key={unit}
                          className="text-[13px] font-extrabold tabular-nums leading-snug whitespace-nowrap"
                          style={{ color: 'var(--text)' }}
                        >
                          {qty.toLocaleString('id-ID')}{' '}
                          <span className="text-[11px] font-bold" style={{ color: 'var(--text)' }}>
                            {unit}
                          </span>
                        </div>
                      ))
                    )}
                  </KpiCard>
                  <KpiCard label="Available" accent="#34d399">
                    {summary360.availableByUnit.length === 0 ? (
                      <div className="text-sm font-bold" style={{ color: 'var(--text)' }}>
                        0
                      </div>
                    ) : (
                      summary360.availableByUnit.map(([unit, qty]) => (
                        <div
                          key={unit}
                          className="text-[13px] font-extrabold tabular-nums leading-snug whitespace-nowrap"
                          style={{ color: 'var(--text)' }}
                        >
                          {qty.toLocaleString('id-ID')}{' '}
                          <span className="text-[11px] font-bold" style={{ color: 'var(--text)' }}>
                            {unit}
                          </span>
                        </div>
                      ))
                    )}
                    <div className="mt-1 text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                      Reserved: {formatQtyEntries(summary360.reservedByUnit)}
                    </div>
                  </KpiCard>
                  <KpiCard label="Exp ≤ 60 hari" accent="var(--warn)">
                    <div
                      className="text-2xl font-black tabular-nums leading-none"
                      style={{
                        color: summary360.expiringCount > 0 ? 'var(--warn)' : 'var(--text)',
                      }}
                    >
                      {summary360.expiringCount}
                    </div>
                    <div className="mt-1 text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                      {formatQtyEntries(summary360.expQtyByUnit)}
                    </div>
                  </KpiCard>
                  <KpiCard label="Multi Alamat" accent="var(--accent)">
                    <div
                      className="text-2xl font-black tabular-nums leading-none"
                      style={{
                        color: summary360.multiAddress.length > 0 ? 'var(--accent)' : 'var(--text)',
                      }}
                    >
                      {summary360.multiAddress.length}
                    </div>
                    <div className="mt-1 text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                      produk tersebar
                    </div>
                  </KpiCard>
                </div>

                {/* Analisa */}
                <section
                  className="rounded-md overflow-hidden"
                  style={{ border: '1px solid var(--border)' }}
                >
                  <PanelHeader icon={<BarChart3 size={12} />} title="Analisa Stock" />
                  <ul
                    className="p-3 flex flex-col gap-2.5 font-sans text-[12px] leading-snug max-h-96 overflow-y-auto"
                    style={{ color: 'var(--text)' }}
                  >
                    {filtered.length === 0 ? (
                      <li className="flex gap-2">
                        <AlertTriangle
                          size={12}
                          className="shrink-0 mt-0.5"
                          style={{ color: 'var(--dim)' }}
                        />
                        <span style={{ color: 'var(--dim)' }}>
                          Tidak ada data pada filter aktif.
                        </span>
                      </li>
                    ) : (
                      <>
                        <li className="flex gap-2">
                          <Package
                            size={12}
                            className="shrink-0 mt-0.5"
                            style={{ color: 'var(--accent)' }}
                          />
                          <span>
                            <strong>Kuantitas: </strong>
                            {summary360.uniqProducts} jenis produk dalam{' '}
                            <strong>{filtered.length} label</strong>, total{' '}
                            <strong>{formatQtyEntries(summary360.qtyByUnit)}</strong>. Tersedia{' '}
                            <strong>{formatQtyEntries(summary360.availableByUnit)}</strong>
                            {summary360.reservedByUnit.length > 0 && (
                              <span style={{ color: 'var(--dim)' }}>
                                {' '}
                                (reserved {formatQtyEntries(summary360.reservedByUnit)})
                              </span>
                            )}
                            .
                          </span>
                        </li>

                        <li className="flex gap-2">
                          <AlertTriangle
                            size={12}
                            className="shrink-0 mt-0.5"
                            style={{
                              color: summary360.expiringCount > 0 ? 'var(--warn)' : '#34d399',
                            }}
                          />
                          <span>
                            <strong>Mendekati expired: </strong>
                            {summary360.expiringCount > 0 ? (
                              <>
                                <strong>{summary360.expiringCount} label</strong> (
                                {summary360.expiringProductCount} produk) expired atau sisa ≤ 60
                                hari, total{' '}
                                <strong>{formatQtyEntries(summary360.expQtyByUnit)}</strong>. Paling
                                kritis:{' '}
                                {summary360.expiring
                                  .slice(0, 3)
                                  .map(({ row, rem }: any, idx: number) => (
                                    <span key={row.id}>
                                      {idx > 0 && ', '}
                                      <strong>{row.product_name}</strong> (
                                      {rem < 0
                                        ? `lewat ${Math.abs(rem)}h`
                                        : rem === 0
                                          ? 'hari ini'
                                          : `${rem}h`}
                                      , exp {safeFormatDate(row.exp_date, 'dd/MM/yy')})
                                    </span>
                                  ))}
                                .
                              </>
                            ) : (
                              'tidak ada label yang expired atau sisa ≤ 60 hari.'
                            )}
                          </span>
                        </li>

                        {summary360.fefo.length > 0 && (
                          <li className="flex gap-2">
                            <CalendarClock
                              size={12}
                              className="shrink-0 mt-0.5"
                              style={{ color: 'var(--accent)' }}
                            />
                            <span>
                              <strong>FEFO: </strong>dahulukan{' '}
                              {summary360.fefo.slice(0, 3).map(({ row, rem }: any, idx: number) => (
                                <span key={row.id}>
                                  {idx > 0 && ', lalu '}
                                  <strong>{row.product_name}</strong> · {row.serial_no || '-'} (exp{' '}
                                  {safeFormatDate(row.exp_date, 'dd/MM/yy')},{' '}
                                  {rem < 0 ? `lewat ${Math.abs(rem)}h` : `${rem}h`})
                                </span>
                              ))}
                              .
                            </span>
                          </li>
                        )}

                        {summary360.fifo.length > 0 && (
                          <li className="flex gap-2">
                            <History
                              size={12}
                              className="shrink-0 mt-0.5"
                              style={{ color: 'var(--accent)' }}
                            />
                            <span>
                              <strong>FIFO: </strong>yang paling lama masuk{' '}
                              {summary360.fifo.slice(0, 3).map((row: any, idx: number) => (
                                <span key={row.id}>
                                  {idx > 0 && ', lalu '}
                                  <strong>{row.product_name}</strong> · {row.serial_no || '-'}{' '}
                                  (masuk {safeFormatDate(row.created_at, 'dd/MM/yy')},{' '}
                                  {formatStayDays(getStayDays(row.created_at))})
                                </span>
                              ))}
                              .
                            </span>
                          </li>
                        )}

                        {summary360.aging.length > 0 && (
                          <li className="flex gap-2">
                            <Clock
                              size={12}
                              className="shrink-0 mt-0.5"
                              style={{ color: 'var(--text2)' }}
                            />
                            <span>
                              <strong>Umur stok: </strong>paling lama mengendap{' '}
                              {summary360.aging.slice(0, 3).map((a: any, idx: number) => (
                                <span key={a.name}>
                                  {idx > 0 && ', '}
                                  <strong>{a.name}</strong> (terlama {a.maxStay}h, rata-rata{' '}
                                  {a.avgStay}h)
                                </span>
                              ))}
                              {summary360.agingOver90 > 0 && (
                                <>
                                  , <strong>{summary360.agingOver90} produk</strong> lebih dari 90
                                  hari
                                </>
                              )}
                              .
                            </span>
                          </li>
                        )}

                        <li className="flex gap-2">
                          <MapPin
                            size={12}
                            className="shrink-0 mt-0.5"
                            style={{ color: 'var(--accent)' }}
                          />
                          <span>
                            <strong>Konsolidasi alamat: </strong>
                            {summary360.problemRows.length === 0 ? (
                              'semua alamat sudah sesuai standar.'
                            ) : (
                              <>
                                <strong>{summary360.problemRows.length} alamat</strong> di{' '}
                                <strong>{summary360.problemGroups.length} produk</strong> di bawah
                                standar. Paling kosong:{' '}
                                {[...summary360.problemRows]
                                  .sort(
                                    (a: any, b: any) =>
                                      a.dominantQty / a.capacity - b.dominantQty / b.capacity,
                                  )
                                  .slice(0, 3)
                                  .map((r: any, idx: number) => (
                                    <span key={`${r.name}-${r.address}`}>
                                      {idx > 0 && ', '}
                                      <strong>{r.name}</strong> · {r.address} (
                                      {r.dominantQty.toLocaleString('id-ID')}/
                                      {r.capacity.toLocaleString('id-ID')} {r.unit})
                                      {r.moves.length > 0 && (
                                        <>
                                          {' '}
                                          →{' '}
                                          <strong style={{ color: 'var(--accent)' }}>
                                            {r.moves[0].to}
                                          </strong>
                                        </>
                                      )}
                                    </span>
                                  ))}
                                .
                              </>
                            )}
                          </span>
                        </li>
                      </>
                    )}
                  </ul>
                </section>
              </div>
            </div>
          )}

          <div
            className="rounded-lg overflow-hidden"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="px-4 py-2 font-sans"
              style={{
                borderBottom: '1px solid var(--border)',
                color: 'var(--text2)',
                background: 'var(--header)',
              }}
            >
              <div className="flex items-center gap-4 flex-wrap">
                <span
                  className="text-[12px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text2)' }}
                >
                  {summaryMode ? `${sortedSummary.length} produk` : `${sortedDetail.length} label`}
                </span>
                <span
                  className="text-[12px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text2)' }}
                  title="Total qty terfilter, dipisah per UOM"
                >
                  {formatQtyByUnit(totalQtyByUnit)}
                </span>
                {isMultiChamber && !chamberFilter && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[11px] font-semibold font-sans"
                    style={{
                      background: 'rgb(var(--accent-rgb) / .12)',
                      border: '1px solid var(--border)',
                      color: 'var(--text2)',
                    }}
                  >
                    {locationChambers.length} chambers
                  </span>
                )}
              </div>
            </div>

            {loading ? (
              <div
                className="p-8 text-center flex items-center justify-center gap-2 text-xs font-sans"
                style={{ color: 'var(--dim)' }}
              >
                <LoadingState small />
              </div>
            ) : (
              <div className="overflow-x-auto">
                {/* ── SUMMARY MODE ── */}
                {summaryMode ? (
                  <table className="w-full text-xs">
                    <thead>
                      <tr
                        style={{
                          background: 'var(--header)',
                          borderBottom: '2px solid var(--border)',
                        }}
                      >
                        <ThSort
                          label="Kategori"
                          sortKey="category_name"
                          activeKey={sSortKey}
                          dir={sSortDir}
                          onSort={handleSummarySort}
                        />
                        <th
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--text2)' }}
                        >
                          SKU
                        </th>
                        <ThSort
                          label="Produk"
                          sortKey="product_name"
                          activeKey={sSortKey}
                          dir={sSortDir}
                          onSort={handleSummarySort}
                        />
                        <ThSort
                          label="Total Qty"
                          sortKey="totalQty"
                          activeKey={sSortKey}
                          dir={sSortDir}
                          onSort={handleSummarySort}
                        />
                        <th
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--text2)' }}
                        >
                          RESV
                        </th>
                        <th
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--text2)' }}
                        >
                          Available
                        </th>
                        <th
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--text2)' }}
                        >
                          Unit
                        </th>
                        <ThSort
                          label="Min. RD"
                          sortKey="minRemaining"
                          activeKey={sSortKey}
                          dir={sSortDir}
                          onSort={handleSummarySort}
                        />
                        <th
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px]"
                          style={{ color: 'var(--text2)' }}
                        >
                          Lokasi
                        </th>
                        <th
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px]"
                          style={{ color: 'var(--text2)' }}
                        >
                          Lihat Lokasi
                        </th>
                        {isMultiChamber && (
                          <th
                            className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px]"
                            style={{ color: 'var(--accent)' }}
                          >
                            Chamber
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {summaryPaged.length === 0 ? (
                        <tr>
                          <td
                            colSpan={isMultiChamber ? 11 : 10}
                            className="px-3 py-8 text-center"
                            style={{ color: 'var(--text2)' }}
                          >
                            Inventory kosong
                          </td>
                        </tr>
                      ) : (
                        summaryPaged.map((i: any) => (
                          <tr
                            key={i.product_id || i.sku || i.product_name}
                            style={{
                              borderBottom: '1px solid rgba(13,48,85,.4)',
                            }}
                          >
                            <td className="px-3 py-2 align-middle">
                              <span
                                className="px-1.5 py-0.5 rounded-full text-[11px] font-bold font-sans whitespace-nowrap"
                                style={{
                                  background: i.category_color
                                    ? i.category_color + '22'
                                    : 'transparent',
                                  border: `1px solid ${i.category_color || '#888'}66`,
                                  color: i.category_color || '#888',
                                }}
                              >
                                {i.category_name || '—'}
                              </span>
                            </td>
                            <td
                              className="px-3 py-2 align-middle font-sans text-[11px] whitespace-nowrap"
                              style={{ color: 'var(--text)' }}
                            >
                              {i.sku || '—'}
                            </td>
                            <td className="px-3 py-2 align-middle">
                              <span
                                className="block max-w-[260px] truncate font-semibold whitespace-nowrap text-[11px]"
                                title={i.product_name}
                                style={{ color: 'var(--text)' }}
                              >
                                {i.product_name}
                              </span>
                            </td>
                            <td
                              className="px-3 py-2 align-middle font-semibold text-sm tabular-nums whitespace-nowrap text-[11px]"
                              style={{ color: 'var(--text)' }}
                            >
                              {(i.qtyByUnit as [string, number][]).map(([unit, qty]) => (
                                <div key={unit} className="whitespace-nowrap leading-snug">
                                  {qty.toLocaleString('id-ID')}{' '}
                                  <span
                                    className="text-[11px] font-bold"
                                    style={{ color: 'var(--text)' }}
                                  >
                                    {unit}
                                  </span>
                                </div>
                              ))}
                            </td>
                            <td
                              className="px-3 py-2 align-middle font-bold text-[11px] tabular-nums whitespace-nowrap"
                              style={{ color: 'var(--accent7)' }}
                            >
                              {i.reservedQty > 0 ? i.reservedQty : '—'}
                            </td>
                            <td
                              className="px-3 py-2 align-middle font-bold text-[11px] tabular-nums whitespace-nowrap"
                              style={{
                                color:
                                  i.availableQty < i.totalQty ? 'var(--dim)' : 'var(--accent3)',
                              }}
                            >
                              {i.availableQty}
                            </td>
                            <td
                              className="px-3 py-2 align-middle text-[11px] whitespace-nowrap"
                              style={{ color: 'var(--text)' }}
                            >
                              {i.unit}
                            </td>
                            <td className="px-3 py-2 align-middle">
                              <RemainingBadge days={i.minRemaining} />
                            </td>
                            <td
                              className="px-3 py-2 align-middle text-center font-sans text-[11px] tabular-nums"
                              style={{ color: 'var(--text)' }}
                            >
                              {i.itemCount}
                            </td>
                            <td className="px-3 py-2 align-middle">
                              <button
                                onClick={() => setSelectedLocationItem(i)}
                                className="px-2 py-1 rounded font-sans text-[11px] whitespace-nowrap transition"
                                style={{
                                  border: '1px solid var(--border)',
                                  color: 'var(--accent)',
                                }}
                                title="Lihat lokasi slot produk ini"
                              >
                                Lihat Lokasi
                              </button>
                            </td>
                            {isMultiChamber && (
                              <td className="px-3 py-2 align-middle">
                                <span
                                  className="font-sans text-[11px] font-bold whitespace-nowrap"
                                  style={{ color: 'var(--text2)' }}
                                >
                                  {i.chamberCodesStr || '—'}
                                </span>
                              </td>
                            )}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : (
                  /* ── DETAIL MODE ── */
                  <div className="overflow-x-auto">
                    <table
                      className="w-full text-xs"
                      style={{ minWidth: isMultiChamber ? '1320px' : '1200px' }}
                    >
                      <thead>
                        <tr
                          style={{
                            background: 'var(--header)',
                            borderBottom: '2px solid var(--border)',
                          }}
                        >
                          {isMultiChamber && (
                            <ThSort
                              label="CS"
                              sortKey="chamber_code"
                              activeKey={dSortKey}
                              dir={dSortDir}
                              onSort={handleDetailSort}
                            />
                          )}
                          <ThSort
                            label="Serial No"
                            sortKey="serial_no"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Owner"
                            sortKey="owner_code"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Cat."
                            sortKey="category_name"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="SKU"
                            sortKey="sku"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Produk"
                            sortKey="product_name"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Qty"
                            sortKey="qty"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="UOM"
                            sortKey="unit"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Resv"
                            sortKey="reserved_qty"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Alamat"
                            sortKey="address"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Exp"
                            sortKey="exp_date"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="RD"
                            sortKey="remaining"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />

                          <ThSort
                            label="Status"
                            sortKey="product_status"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Batch"
                            sortKey="batch_no"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Masuk"
                            sortKey="created_at"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <ThSort
                            label="Stay"
                            sortKey="stay_days"
                            activeKey={dSortKey}
                            dir={dSortDir}
                            onSort={handleDetailSort}
                          />
                          <th className="px-2 py-1.5 text-xs" style={{ color: 'var(--text2)' }}>
                            Aksi
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailPaged.length === 0 ? (
                          <tr>
                            <td
                              colSpan={isMultiChamber ? 17 : 16}
                              className="px-3 py-8 text-center"
                              style={{ color: 'var(--dim)' }}
                            >
                              Inventory kosong
                            </td>
                          </tr>
                        ) : (
                          detailPaged.map((i) => {
                            return (
                              <tr
                                key={i.id}
                                className="border-b border-[rgba(13,48,85,0.4)] hover:bg-white/5 transition-colors"
                              >
                                {/* Kolom Chamber — hanya jika multi-chamber */}
                                {isMultiChamber && (
                                  <td className="px-2 py-1.5 whitespace-nowrap">
                                    <span
                                      className="px-1.5 py-0.5 rounded text-[11px] font-sans font-bold"
                                      style={{
                                        background: 'rgb(var(--accent-rgb) / .10)',
                                        border: '1px solid rgb(var(--accent-rgb) / .3)',
                                        color: 'var(--accent)',
                                      }}
                                    >
                                      {i.chamber_code || '—'}
                                    </span>
                                  </td>
                                )}

                                {/* Serial Number — garis kiri = warna pemilik */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-semibold whitespace-nowrap"
                                  style={{
                                    color: 'var(--text)',
                                    borderLeft: `4px solid ${resolveOwnerColor(i.owner_code, i.owner_color)}`,
                                  }}
                                >
                                  {i.serial_no}
                                </td>

                                {/* Owner Code */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-bold whitespace-nowrap"
                                  title={i.owner_name || ''}
                                >
                                  {canCloseStock ? (
                                    <button
                                      type="button"
                                      title="Klik untuk ubah pemilik"
                                      className="underline decoration-dotted underline-offset-2 hover:opacity-80"
                                      onClick={() =>
                                        setOwnerModalTarget({
                                          id: i.id,
                                          serial_no: i.serial_no,
                                          product_name: i.product_name,
                                          address: i.address,
                                          slot_id: i.slot_id ?? null,
                                          owner_id: i.owner_id,
                                          owner_code: i.owner_code,
                                        })
                                      }
                                    >
                                      <OwnerBadge
                                        code={i.owner_code}
                                        color={i.owner_color}
                                        name={i.owner_name}
                                      />
                                    </button>
                                  ) : (
                                    <OwnerBadge
                                      code={i.owner_code}
                                      color={i.owner_color}
                                      name={i.owner_name}
                                    />
                                  )}
                                </td>

                                {/* Kategori Badge */}
                                <td className="px-2 py-1.5 whitespace-nowrap">
                                  <span
                                    className="px-1.5 py-0.5 rounded-full text-[11px] font-bold font-sans"
                                    style={{
                                      background: i.category_color
                                        ? `${i.category_color}22`
                                        : 'transparent',
                                      border: `1px solid ${i.category_color || '#888'}66`,
                                      color: i.category_color || '#888',
                                    }}
                                  >
                                    {i.category_name || '—'}
                                  </span>
                                </td>

                                {/* SKU */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-semibold whitespace-nowrap"
                                  style={{ color: 'var(--text)' }}
                                >
                                  {i.sku || '—'}
                                </td>

                                {/* Product Name */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-bold uppercase whitespace-nowrap"
                                  title={i.product_name}
                                >
                                  {i.product_name}
                                </td>

                                {/* Qty */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-semibold"
                                  style={{ color: 'var(--text)' }}
                                >
                                  {i.qty}
                                </td>

                                {/* Unit */}
                                <td className="px-2 py-1.5 font-sans text-[11px] font-semibold">
                                  {i.unit}
                                </td>

                                {/* Reserved Qty */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-semibold"
                                  style={{ color: 'var(--accent2)' }}
                                >
                                  {i.reserved_qty > 0 ? i.reserved_qty : '—'}
                                </td>

                                {/* Address */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] font-semibold"
                                  style={{ color: 'var(--accent)' }}
                                >
                                  {i.address}
                                </td>

                                {/* Expire Date */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] whitespace-nowrap"
                                  style={{
                                    color: isExpSoon(i.exp_date) ? 'var(--accent2)' : 'inherit',
                                  }}
                                >
                                  {safeFormatDate(i.exp_date)}
                                </td>

                                {/* Remaining Days Badge */}
                                <td className="px-2 py-1.5 whitespace-nowrap">
                                  <RemainingBadge days={getRemainingDays(i.exp_date)} />
                                </td>

                                {/* Product Status */}
                                <td className="px-2 py-1.5 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setStatusModalData({
                                        id: i.id,
                                        serial_no: i.serial_no,
                                        product_name: i.product_name,
                                        current: i.product_status || '',
                                        reason: i.status_reason || '',
                                      });
                                      setStatusModalOpen(true);
                                    }}
                                  >
                                    <ProductStatusBadge status={i.product_status || ''} />
                                  </button>
                                </td>

                                {/* Batch No */}
                                <td className="px-2 py-1.5 font-sans text-[11px] whitespace-nowrap">
                                  {i.batch_no || '—'}
                                </td>

                                {/* Created Date */}
                                <td
                                  className="px-2 py-1.5 font-sans text-[11px] whitespace-nowrap"
                                  style={{ color: 'var(--dim)' }}
                                >
                                  {safeFormatDate(i.created_at, 'dd/MM/yy', id)}
                                </td>

                                {/* Stay Days */}
                                <td className="px-2 py-1.5 font-sans text-[11px] font-semibold whitespace-nowrap">
                                  {formatStayDays(getStayDays(i.created_at))}
                                </td>

                                {/* Action Note: catatan status (Hold/Damage) */}
                                <td className="px-2 py-1.5 whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      title="Lihat catatan status"
                                      aria-label="Lihat catatan status"
                                      className="inline-flex items-center px-1.5 py-0.5 rounded transition-all hover:bg-white/10"
                                      style={{
                                        border: '1px solid var(--border)',
                                        color: 'var(--dim)',
                                      }}
                                      onClick={() => openStatusNote(i)}
                                    >
                                      <StickyNote size={12} strokeWidth={2} aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        printLabel({
                                          serialNo: i.serial_no,
                                          gudang: `${locationLabel}${isMultiChamber ? ` (${i.chamber_code})` : ''}`,
                                          produk: i.product_name,
                                          qty: i.qty,
                                          satuan: i.unit,
                                          exp: i.exp_date || '',
                                          alamat: i.address,
                                          status: i.product_status || '',
                                          batch: i.batch_no,
                                          kategori: i.category_name,
                                          pemilik: i.owner_code || '',
                                          created_by: i.created_by_name || '-',
                                          printed_by:
                                            session?.user?.name || session?.user?.email || '-',
                                        })
                                      }
                                      className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] transition-all hover:bg-white/10"
                                      style={{
                                        border: '1px solid var(--border)',
                                        color: 'var(--dim)',
                                      }}
                                    >
                                      <Printer size={12} />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
                {summaryMode ? (
                  <Pager
                    total={sortedSummary.length}
                    page={summaryPage}
                    perPage={perPage}
                    onPageChange={setSummaryPage}
                    onPerPageChange={setPerPage}
                    noun="produk"
                  />
                ) : (
                  <Pager
                    total={sortedDetail.length}
                    page={detailPage}
                    perPage={perPage}
                    onPageChange={setDetailPage}
                    onPerPageChange={setPerPage}
                    noun="label"
                  />
                )}
              </div>
            )}
          </div>

          {selectedLocationItem && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div
                className="absolute inset-0 bg-black/40"
                onClick={() => setSelectedLocationItem(null)}
              />
              <div className="relative z-10 w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-700">
                  <div>
                    <div className="text-sm font-semibold">Lokasi Slot</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedLocationItem.product_name} · {selectedLocationItem.sku || '—'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => printSelectedSlotLocations(selectedLocationItem)}
                      className="px-3 py-1 rounded border border-slate-300 text-[11px] font-semibold text-slate-400 hover:bg-slate-100 transition flex items-center gap-1.5"
                    >
                      <Printer size={12} />
                      Print
                    </button>
                    <button
                      onClick={() => setSelectedLocationItem(null)}
                      className="px-3 py-1 rounded border border-slate-300 text-[11px] font-semibold text-slate-400 hover:bg-slate-100 transition"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
                <div className="max-h-[65vh] overflow-y-auto p-5 space-y-4">
                  <div className="grid grid-cols-[1fr_auto] gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        Total Qty
                      </div>
                      <div className="mt-1 flex flex-col gap-1">
                        {(selectedLocationItem.qtyByUnit as [string, number][]).map(
                          ([unit, qty]) => (
                            <div
                              key={unit}
                              className="text-xl font-black tabular-nums leading-none text-slate-900 dark:text-slate-100"
                            >
                              {qty.toLocaleString('id-ID')}{' '}
                              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                                {unit}
                              </span>
                              {pcsSubtext(qty, unit, selectedLocationItem.isi_per_carton) && (
                                <span className="ml-1 font-sans text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                  ({pcsSubtext(qty, unit, selectedLocationItem.isi_per_carton)})
                                </span>
                              )}
                            </div>
                          ),
                        )}
                      </div>
                    </div>
                    <div className="self-start pt-5 text-sm">
                      Slot: <strong>{selectedLocationItem.itemCount}</strong>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            No
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            Alamat Slot
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            Chamber
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2 text-center">
                            Qty
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            Satuan
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            Exp Date
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            Status Product
                          </th>
                          <th className="border-b border-slate-200 dark:border-slate-700 px-3 py-2">
                            Keterangan Exp
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedLocationItem.locations.map((loc: any, idx: number) => (
                          <tr
                            key={`${loc.address}-${loc.chamber_code}-${idx}`}
                            className="border-b border-slate-100 dark:border-slate-800"
                          >
                            <td className="px-3 py-2 align-top">{idx + 1}</td>
                            <td className="px-3 py-2 align-top font-sans">{loc.address}</td>
                            <td className="px-3 py-2 align-top font-sans">{loc.chamber_code}</td>
                            <td className="px-3 py-2 align-top text-center">{loc.qty}</td>
                            <td className="px-3 py-2 align-top">{loc.unit}</td>
                            <td className="px-3 py-2 align-top">
                              {loc.exp_dates.length
                                ? loc.exp_dates
                                    .map((date: string) => safeFormatDate(date))
                                    .join(', ')
                                : '—'}
                            </td>
                            <td className="px-3 py-2 align-top">
                              <ProductStatusBadge status={loc.product_status || 'release'} />
                              {loc.status_reason && (
                                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                  {loc.status_reason}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 align-top">
                              <RemainingBadge days={loc.minRemaining} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ══════════════ TAB: STOK PER TANGGAL ══════════════ */}
      {isHistoricalTab() && (
        <div className="space-y-4">
          <div
            className="rounded-lg p-4 flex flex-wrap gap-3 items-end"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Tanggal
              </label>
              <input
                type="date"
                value={histDate}
                onChange={(e) => setHistDate(e.target.value)}
                className="form-input"
              />
            </div>

            {/* Shortcut tanggal */}
            <div className="flex gap-1 flex-wrap">
              {[
                { label: 'Kemarin', days: 1 },
                { label: '7 hari lalu', days: 7 },
                { label: '30 hari lalu', days: 30 },
                { label: 'Awal bulan', days: -1 },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    if (s.days === -1) {
                      const now = new Date();
                      setHistDate(
                        format(new Date(now.getFullYear(), now.getMonth(), 1), 'yyyy-MM-dd'),
                      );
                    } else {
                      setHistDate(format(subDays(new Date(), s.days), 'yyyy-MM-dd'));
                    }
                  }}
                  className="px-2 py-1 rounded text-[11px] font-semibold"
                  style={{
                    border: '1px solid var(--border)',
                    color: 'var(--dim)',
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <select
              value={histCatFilter}
              onChange={(e) => setHistCatFilter(e.target.value)}
              className="form-input text-xs py-1.5"
              style={{ width: '150px' }}
            >
              <option value="">Semua Kategori</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              value={histSearch}
              onChange={(e) => setHistSearch(e.target.value)}
              placeholder="Cari produk / serial / chamber..."
              className="form-input text-xs py-1.5 pl-10"
              style={{ width: '200px' }}
            />

            <div
              role="group"
              aria-label="Mode stok per tanggal"
              className="flex gap-1 p-1 rounded-md"
              style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              {[
                { value: false, label: 'Detail' },
                { value: true, label: 'Ringkasan SKU' },
              ].map((mode) => (
                <button
                  key={mode.label}
                  type="button"
                  aria-pressed={histSummaryMode === mode.value}
                  onClick={() => setHistSummaryMode(mode.value)}
                  className="px-2.5 py-1.5 rounded text-xs font-semibold"
                  style={{
                    background: histSummaryMode === mode.value ? 'var(--header)' : 'transparent',
                    color: histSummaryMode === mode.value ? 'var(--text2)' : 'var(--dim)',
                  }}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <div className="flex gap-2 ml-auto">
              <button
                onClick={histPrint}
                className="px-3 py-1.5 rounded text-xs font-semibold"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
                title={
                  histDataFiltered.length === 0
                    ? 'Tidak ada data untuk dicetak'
                    : 'Cetak stok per tanggal'
                }
              >
                <span className="flex items-center gap-1.5">
                  <Printer size={12} />
                  Print
                </span>
              </button>
              <button
                onClick={histExportExcel}
                className="px-3 py-1.5 rounded text-xs font-semibold"
                style={{
                  color: 'var(--accent)',
                }}
                title={
                  histDataFiltered.length === 0
                    ? 'Tidak ada data untuk diexport'
                    : 'Export stok per tanggal ke Excel'
                }
              >
                <span className="flex items-center gap-1.5">
                  <FileSpreadsheet size={12} />
                  .xlsx
                </span>
              </button>
            </div>
          </div>

          {!histLoading && (
            <div
              className="rounded-lg px-3 py-2 text-[11px] flex flex-wrap items-center gap-3"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
            >
              {histFromSnapshot ? (
                <span style={{ color: 'var(--accent2)' }}>
                  ✅ Snapshot tutup stok tersimpan (
                  {histSnapshots
                    .map((h) => format(new Date(h.created_at), 'd MMM yyyy HH:mm', { locale: id }))
                    .filter((v, i, a) => a.indexOf(v) === i)
                    .join(', ')}
                  ). Kolom pergerakan tidak tersedia pada mode snapshot.
                </span>
              ) : (
                <span style={{ color: 'var(--dim)' }}>
                  Belum ada snapshot untuk{histSnapshots.length ? ' semua chamber pada' : ''}{' '}
                  tanggal ini — angka dihitung ulang dari riwayat transaksi.
                </span>
              )}
              {canCloseStock && (
                <button
                  type="button"
                  disabled={closingStock}
                  onClick={closeStockToday}
                  className="px-3 py-1.5 rounded text-xs font-semibold ml-auto disabled:opacity-50"
                  style={{ color: 'var(--accent)', border: '1px solid var(--border)' }}
                >
                  {closingStock ? 'Menyimpan…' : '🔒 Tutup Stok Hari Ini'}
                </button>
              )}
            </div>
          )}

          {/* Summary cards */}
          {!histLoading && histDataFiltered.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
              {[
                {
                  label: 'Sisa Stok',
                  val: histDataFiltered.reduce((s, i) => s + i.qty_net, 0),
                  col: 'var(--accent2)',
                },
                {
                  label: 'Total Masuk',
                  val: histDataFiltered.reduce((s, i) => s + i.qty_in, 0),
                  col: 'var(--accent2)',
                },
                {
                  label: 'Total Keluar',
                  val: histDataFiltered.reduce((s, i) => s + i.qty_out, 0),
                  col: 'var(--accent2)',
                },
                {
                  label: 'Pindah Masuk',
                  val: histDataFiltered.reduce((s, i) => s + i.qty_move_in, 0),
                  col: 'var(--accent2)',
                },
                {
                  label: 'Pindah Keluar',
                  val: histDataFiltered.reduce((s, i) => s + i.qty_move_out, 0),
                  col: 'var(--accent2)',
                },
                {
                  label: 'Adjustment',
                  val: histDataFiltered.reduce((s, i) => s + (i.qty_adj ?? 0), 0),
                  col: 'var(--accent2)',
                },
              ].map((s) => (
                <div
                  key={s.label}
                  className="rounded-lg px-3 py-2.5 text-center"
                  style={{
                    background: 'var(--panel)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="font-black text-lg font-sans" style={{ color: s.col }}>
                    {s.val}
                  </div>
                  <div
                    className="text-[11px] uppercase tracking-widest mt-0.5"
                    style={{ color: 'var(--dim)' }}
                  >
                    {s.label}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Tabel historis */}
          <div
            className="rounded-lg overflow-hidden"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="px-4 py-2 text-[11px] font-sans flex items-center justify-between"
              style={{
                borderBottom: '1px solid var(--border)',
                color: 'var(--text2)',
                background: 'var(--header)',
              }}
            >
              <span>
                Stok per{' '}
                <span className="font-bold" style={{ color: 'var(--text2)' }}>
                  {format(new Date(histDate), 'd MMM yyyy', { locale: id })}
                </span>
                {' · '}
                {histSummaryMode ? histSummaryData.length : histDataFiltered.length}{' '}
                {histSummaryMode ? 'produk' : 'item'}
                {isMultiChamber && !chamberFilter && (
                  <span className="ml-1 opacity-60">· {locationChambers.length} chambers</span>
                )}
              </span>
              {histLoading && <span>Loading...</span>}
            </div>

            {histLoading ? (
              <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
                <div className="animate-pulse">...</div>
              </div>
            ) : histDataFiltered.length === 0 ? (
              <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
                Tidak ada stok pada tanggal ini.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table
                  className="w-full text-xs"
                  style={{
                    minWidth: histSummaryMode
                      ? isMultiChamber
                        ? '1180px'
                        : '1040px'
                      : isMultiChamber
                        ? '1100px'
                        : '960px',
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        background: 'var(--header)',
                        borderBottom: '2px solid var(--border)',
                      }}
                    >
                      {[
                        ...(isMultiChamber ? [{ label: 'Chamber', col: 'var(--accent)' }] : []),
                        ...(!histSummaryMode ? [{ label: 'Serial No', col: 'var(--text2)' }] : []),
                        { label: 'SKU', col: 'var(--text2)' },
                        { label: 'Produk', col: 'var(--text2)' },
                        ...(histSummaryMode ? [{ label: 'Jumlah Item', col: 'var(--text2)' }] : []),
                        { label: 'Sisa Qty', col: 'var(--text2)' },
                        { label: 'Satuan', col: 'var(--text2)' },
                        { label: 'Masuk', col: 'var(--text2)' },
                        { label: 'Keluar', col: 'var(--text2)' },
                        { label: 'Pindah Masuk', col: 'var(--text2)' },
                        { label: 'Pindah Keluar', col: 'var(--text2)' },
                        { label: 'Adjustment', col: 'var(--text2)' },
                        { label: 'Alamat Terakhir', col: 'var(--text2)' },
                        { label: 'Exp Date', col: 'var(--text2)' },
                        { label: 'Batch', col: 'var(--text2)' },
                      ].map((h) => (
                        <th
                          key={h.label}
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                          style={{ color: h.col }}
                        >
                          {h.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayedHistData.map((i, idx) => (
                      <tr
                        key={
                          histSummaryMode
                            ? `${i.sku || i.product_name}-${i.unit}-${idx}`
                            : i.serial_no + idx
                        }
                        style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                      >
                        {isMultiChamber && (
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span
                              className="px-1.5 py-0.5 rounded text-[11px] font-sans font-bold"
                              style={{
                                background: 'rgb(var(--accent-rgb) / .10)',
                                border: '1px solid rgb(var(--accent-rgb) / .3)',
                                color: 'var(--accent)',
                              }}
                            >
                              {i.chamber_code || '—'}
                            </span>
                          </td>
                        )}
                        {!histSummaryMode && (
                          <td
                            className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                            style={{ color: 'var(--accent2)' }}
                          >
                            {i.serial_no}
                          </td>
                        )}
                        <td className="px-3 py-2 font-sans text-[11px] whitespace-nowrap">
                          {i.sku || '—'}
                        </td>
                        <td className="px-3 py-2 font-semibold text-[11px] whitespace-nowrap">
                          {i.product_name}
                        </td>
                        {histSummaryMode && (
                          <td className="px-3 py-2 text-center text-[11px]">{i.item_count}</td>
                        )}
                        <td
                          className="px-3 py-2 text-semibold text-[11px]"
                          style={{ color: 'var(--accent2)' }}
                        >
                          {i.qty_net}
                        </td>
                        <td className="px-3 py-2">{i.unit}</td>
                        <td
                          className="px-3 py-2 text-semibold text-[11px] font-sans text-center"
                          style={{ color: 'var(--dim)' }}
                        >
                          {i.qty_in > 0 ? `+${i.qty_in}` : '—'}
                        </td>
                        <td
                          className="px-3 py-2 text-semibold text-[11px] font-sans text-center"
                          style={{ color: 'var(--dim)' }}
                        >
                          {i.qty_out > 0 ? `-${i.qty_out}` : '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-center"
                          style={{ color: 'var(--dim)' }}
                        >
                          {i.qty_move_in > 0 ? `+${i.qty_move_in}` : '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-center"
                          style={{ color: 'var(--dim)' }}
                        >
                          {i.qty_move_out > 0 ? `-${i.qty_move_out}` : '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-center"
                          style={{ color: 'var(--dim)' }}
                        >
                          {i.qty_adj ? (i.qty_adj > 0 ? `+${i.qty_adj}` : `${i.qty_adj}`) : '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--accent)' }}
                        >
                          {i.last_address}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-[11px]">
                          {i.exp_date ? (
                            <span
                              style={{
                                color:
                                  getRemainingDays(i.exp_date) !== null &&
                                  getRemainingDays(i.exp_date)! <= 30
                                    ? 'var(--accent3)'
                                    : 'inherit',
                              }}
                            >
                              {safeFormatDate(i.exp_date)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-2">{i.batch_no || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <OwnerChangeModal
        target={ownerModalTarget}
        owners={owners}
        onClose={() => setOwnerModalTarget(null)}
        onSaved={(invId, o) => {
          setInventory((prev) =>
            prev.map((item) =>
              item.id === invId
                ? {
                    ...item,
                    owner_id: o.id,
                    owner_code: o.code,
                    owner_name: o.name,
                    owner_color: o.color ?? null,
                  }
                : item,
            ),
          );
          setOwnerModalTarget(null);
        }}
      />

      {/* Status Change Modal */}
      <StatusChangeModal
        isOpen={statusModalOpen}
        serialNo={statusModalData?.serial_no || ''}
        productName={statusModalData?.product_name || ''}
        currentStatus={statusModalData?.current || 'release'}
        currentReason={statusModalData?.reason || ''}
        onClose={() => {
          setStatusModalOpen(false);
          setStatusModalData(null);
        }}
        onSave={changeStatus}
        isSaving={savingStatus}
      />

      {/* Status Note Modal — baca-satu-a catatan status dari kolom aksi */}
      <StatusNoteModal
        isOpen={statusNoteModalOpen}
        serialNo={statusNoteModalData?.serial_no || ''}
        productName={statusNoteModalData?.product_name || ''}
        status={statusNoteModalData?.product_status || ''}
        reason={statusNoteModalData?.status_reason}
        onClose={() => {
          setStatusNoteModalOpen(false);
          setStatusNoteModalData(null);
        }}
      />
    </div>
  );
}
