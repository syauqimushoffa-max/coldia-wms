'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { apiGet } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import type { Transaction } from '@/types';
import {
  format,
  eachDayOfInterval,
  eachMonthOfInterval,
  subDays,
  addDays,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  parseISO,
  differenceInDays,
  differenceInCalendarDays,
} from 'date-fns';
import { id } from 'date-fns/locale';
import { AlertTriangle, BarChart3, CalendarClock, Clock, History } from 'lucide-react';
import { SalesLineChart } from '@/components/SalesLineChart';
import LoadingState from '@/components/LoadingState';
import { estimateRowsWeightKg } from '@/lib/unitConversion';

interface Stats {
  totalSlots: number;
  occupied: number;
  empty: number;
  pct: number;
  totalQtyKarton: number;
  totalQtyPack: number;
  rack: Record<string | number, { occ: number; total: number }>;
}

type DateRangeMode = '7d' | '30d' | 'month' | 'custom';
type GroupByMode = 'day' | 'month';

interface FlowChartData {
  labels: string[];
  out: number[]; // pengeluaran job order (karton)
  move: number[]; // pindah gudang (karton)
  inbound: number[]; // pemasukan (karton)
  totalOut: number;
  totalMove: number;
  totalIn: number;
}

interface DailyFlowSummary {
  date: string; // yyyy-MM-dd
  label: string;
  qtyInKarton: number;
  qtyInPack: number;
  qtyOutKarton: number;
  qtyOutPack: number;
  weightInKg: number;
  weightOutKg: number;
}

type SummaryDateMode = '7d' | '30d' | 'month-week';

const BADGE: Record<string, string> = {
  IN: 'bg-[var(--accent3)]/15 text-emerald-800 dark:text-[var(--accent3)] border-[var(--border)]/40 border',
  OUT: 'bg-[var(--accent2)]/15 text-rose-700 dark:text-[var(--accent2)] border-[var(--border)]/40 border',
  MOVE: 'bg-[var(--accent)]/15 text-blue-800 dark:text-[color:var(--accent)] border-[var(--accent)]/40 border',
  ADJ: 'bg-[var(--warn)]/25 text-amber-900 dark:text-[var(--warn)] border-[var(--warn)]/50 border',
};

// Slot rak fisik saja: kecualikan lantai dasar (rack_number 0), lantai 0,
// dan slot transit (address mengandung TRANSIT, ditulis sebagai rak "T" di DB).
function isRackSlot(s: any): boolean {
  const rack = Number(s?.rack_number ?? 0);
  const level = Number(s?.level ?? 0);
  const addr = String(s?.address ?? '').toUpperCase();
  if (!Number.isFinite(rack) || rack === 0) return false;
  if (!Number.isFinite(level) || level === 0) return false;
  if (addr.includes('TRANSIT')) return false;
  return true;
}

function getRemainingDaysExp(expDate: string | null | undefined): number | null {
  if (!expDate) return null;
  return differenceInDays(parseISO(expDate), new Date());
}

function getStayDays(createdAt: string | null | undefined): number | null {
  if (!createdAt) return null;
  const d = new Date(createdAt);
  if (isNaN(d.getTime())) return null;
  return Math.max(0, differenceInCalendarDays(new Date(), d));
}

const unitKey = (u: unknown) => String(u ?? '').trim() || '—';

function qtyByUnitSorted(map: Map<string, number>): [string, number][] {
  return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b, 'id'));
}

function formatQtyEntries(entries: [string, number][]): string {
  if (!entries.length) return '0';
  return entries.map(([unit, qty]) => `${qty.toLocaleString('id-ID')} ${unit}`).join(' · ');
}

function safeShortDate(dateValue: string | null | undefined): string {
  if (!dateValue) return '—';
  const d = new Date(dateValue);
  if (isNaN(d.getTime())) return '—';
  return format(d, 'dd/MM/yy');
}

function stayDaysLabel(stayDays: number | null): string {
  if (stayDays === null) return '—';
  if (stayDays === 0) return 'baru hari ini';
  return `${stayDays} hari lalu`;
}

function qtyText(row: any): string {
  const q = Number(row?.qty) || 0;
  const u = String(row?.unit ?? '').trim() || '—';
  return `${q.toLocaleString('id-ID')} ${u}`;
}

export default function DashboardPage() {
  const {
    activeChamber,
    activeLocation,
    chambers,
    chamberLabel,
    loading: chamberLoading,
  } = useChamber();

  const [stats, setStats] = useState<Stats | null>(null);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [insightRows, setInsightRows] = useState<any[]>([]);
  const [flowChart, setFlowChart] = useState<FlowChartData | null>(null);
  const [topOutbound, setTopOutbound] = useState<{ name: string; qty: number }[]>([]);
  const [now, setNow] = useState(new Date());

  const [locationSummary, setLocationSummary] = useState<DailyFlowSummary[] | null>(null);
  const [locationSummaryLoading, setLocationSummaryLoading] = useState(false);

  const [summaryDateMode, setSummaryDateMode] = useState<SummaryDateMode>('7d');
  const [summaryMonth, setSummaryMonth] = useState<string>(format(new Date(), 'yyyy-MM'));
  const [summaryWeek, setSummaryWeek] = useState<number>(1);

  const [beratPerCartonBySku, setBeratPerCartonBySku] = useState<Map<string, number>>(new Map());

  // ── State Loading Terpisah ──────────────────────────────────────────────
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [chartLoading, setChartLoading] = useState(false);
  const [rackAnimated, setRackAnimated] = useState(false);

  // ── State Filter Rentang Tanggal & Mode Tampilan ─────────────────────
  const [dateMode, setDateMode] = useState<DateRangeMode>('30d');
  const [groupBy, setGroupBy] = useState<GroupByMode>('day');
  const [selectedMonth, setSelectedMonth] = useState<string>(format(new Date(), 'yyyy-MM'));
  const [customStart, setCustomStart] = useState<string>(
    format(subDays(new Date(), 29), 'yyyy-MM-dd'),
  );
  const [customEnd, setCustomEnd] = useState<string>(format(new Date(), 'yyyy-MM-dd'));

  // Hitung Tanggal Mulai & Akhir berdasarkan Filter
  const getRangeDates = useCallback(() => {
    let start: Date;
    let end: Date = new Date();

    if (dateMode === '7d') {
      start = subDays(end, 6);
    } else if (dateMode === '30d') {
      start = subDays(end, 29);
    } else if (dateMode === 'month') {
      const [y, m] = selectedMonth.split('-').map(Number);
      const targetDate = new Date(y, m - 1, 1);
      start = startOfMonth(targetDate);
      end = endOfMonth(targetDate);
    } else {
      start = customStart ? parseISO(customStart) : subDays(end, 29);
      end = customEnd ? parseISO(customEnd) : new Date();
    }

    return { start, end };
  }, [dateMode, selectedMonth, customStart, customEnd]);

  const getWeeksInMonth = useCallback((monthStr: string) => {
    const [y, m] = monthStr.split('-').map(Number);
    const monthStart = startOfMonth(new Date(y, m - 1, 1));
    const monthEnd = endOfMonth(monthStart);
    const firstWeekStart = startOfWeek(monthStart, { weekStartsOn: 0 }); // Minggu
    const lastWeekEnd = endOfWeek(monthEnd, { weekStartsOn: 0 }); // Sabtu

    const weeks: { week: number; start: Date; end: Date }[] = [];
    let cursor = firstWeekStart;
    let week = 1;
    while (cursor <= lastWeekEnd) {
      const weekEnd = endOfWeek(cursor, { weekStartsOn: 0 });
      weeks.push({ week, start: cursor, end: weekEnd });
      cursor = addDays(weekEnd, 1);
      week++;
    }
    return weeks;
  }, []);

  const getSummaryRangeDates = useCallback(() => {
    if (summaryDateMode === 'month-week') {
      const weeks = getWeeksInMonth(summaryMonth);
      const picked = weeks.find((w) => w.week === summaryWeek) || weeks[0];
      return { start: picked.start, end: picked.end };
    }
    const end = new Date();
    const start = summaryDateMode === '30d' ? subDays(end, 29) : subDays(end, 6);
    return { start, end };
  }, [summaryDateMode, summaryMonth, summaryWeek, getWeeksInMonth]);

  // 1. Load Data Statistik Ringkasan & Transaksi Terakhir (Halaman Utama)
  const loadOverviewData = useCallback(async () => {
    if (!activeChamber) return;
    setOverviewLoading(true);

    try {
      const chamberId = activeChamber.id;

      const [allSlots, allInventory, txData] = await Promise.all([
        apiGet('/api/pallet-slots', {
          chamber_id: chamberId,
          fields: 'rack_number,level,address,is_occupied',
          limit: '100000',
        }),
        apiGet('/api/inventory', {
          chamber_id: chamberId,
          with_category: 'true',
          with_product: 'true',
          with_chamber: 'true',
          limit: '100000',
        }),
        apiGet('/api/transactions', { chamber_id: chamberId, limit: '10' }),
      ]);

      const slots = allSlots || [];
      const inventory = allInventory || [];

      // Bangun peta slot -> inventories-nya dari data inventory yang sudah di-fetch
      const slotToInv: Record<string, any[]> = {};
      (inventory || []).forEach((inv: any) => {
        const sid = inv.slot_id;
        if (!slotToInv[sid]) slotToInv[sid] = [];
        slotToInv[sid].push(inv);
      });

      const total = slots.length;
      // Occupied = slot punya setidaknya 1 inventory dengan qty > 0
      const occupied = slots.filter(
        (s: any) => (slotToInv[s.id] || []).filter((inv: any) => (inv.qty || 0) > 0).length > 0,
      ).length;

      const totalQtyKarton = inventory
        .filter((i: any) => i.unit?.toLowerCase() === 'karton')
        .reduce((sum: number, i: any) => sum + (i.qty || 0), 0);

      const totalQtyPack = inventory
        .filter((i: any) => i.unit?.toLowerCase() === 'pack')
        .reduce((sum: number, i: any) => sum + (i.qty || 0), 0);

      const rackMap: Record<number, { occ: number; total: number }> = {};
      for (const s of slots) {
        const key = Number(s.rack_number);
        if (!rackMap[key]) rackMap[key] = { occ: 0, total: 0 };
        rackMap[key].total++;
        if (s.is_occupied) rackMap[key].occ++;
      }

      setStats({
        totalSlots: total,
        occupied,
        empty: total - occupied,
        pct: total ? Math.round((occupied / total) * 100) : 0,
        totalQtyKarton,
        totalQtyPack,
        rack: rackMap,
      });

      setTxs(txData || []);
      setInsightRows(inventory);
    } finally {
      setOverviewLoading(false);
    }
  }, [activeChamber]);

  // 2. Load Khusus Data Grafik Pergerakan Stok (karton saja)
  const loadFlowChartData = useCallback(async () => {
    if (!activeChamber) return;
    setChartLoading(true);

    try {
      const chamberIds = activeLocation
        ? chambers.filter((c) => c.location_id === activeLocation.id).map((c) => c.id)
        : [];
      const { start: rangeStart, end: rangeEnd } = getRangeDates();

      const commonParams: Record<string, string> = {
        date_from: format(rangeStart, 'yyyy-MM-dd'),
        date_to: format(rangeEnd, 'yyyy-MM-dd'),
        limit: '100000',
      };
      if (chamberIds.length > 0) {
        commonParams.chamber_ids = chamberIds.join(',');
      } else if (activeChamber) {
        commonParams.chamber_id = activeChamber.id;
      } else {
        return;
      }

      const [outTxData, inTxData, moveTxData] = await Promise.all([
        apiGet('/api/transactions', {
          ...commonParams,
          type: 'OUT',
          do_number_required: 'true',
        }),
        apiGet('/api/transactions', { ...commonParams, type: 'IN' }),
        apiGet('/api/transactions', { ...commonParams, type: 'MOVE' }),
      ]);

      const aggregateKarton = (
        txs: any[],
        keyOf: (tx: any) => string,
        keys: string[],
      ): number[] => {
        const sums: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
        for (const tx of txs || []) {
          if ((tx.unit || '').toLowerCase() !== 'karton') continue;
          const key = keyOf(tx);
          if (!(key in sums)) continue;
          sums[key] += tx.qty || 0;
        }
        return keys.map((k) => sums[k]);
      };

      let labels: string[] = [];
      let outSeries: number[] = [];
      let moveSeries: number[] = [];
      let inSeries: number[] = [];

      if (groupBy === 'day') {
        const days = eachDayOfInterval({ start: rangeStart, end: rangeEnd });
        const dayKeys = days.map((d) => format(d, 'yyyy-MM-dd'));
        const keyOf = (tx: any) => format(new Date(tx.created_at), 'yyyy-MM-dd');

        labels = days.map((d) => format(d, 'd MMM', { locale: id }));
        outSeries = aggregateKarton(outTxData || [], keyOf, dayKeys);
        moveSeries = aggregateKarton(moveTxData || [], keyOf, dayKeys);
        inSeries = aggregateKarton(inTxData || [], keyOf, dayKeys);
      } else {
        const months = eachMonthOfInterval({ start: rangeStart, end: rangeEnd });
        const monthKeys = months.map((m) => format(m, 'yyyy-MM'));
        const keyOf = (tx: any) => format(new Date(tx.created_at), 'yyyy-MM');

        labels = months.map((m) => format(m, 'MMM yyyy', { locale: id }));
        outSeries = aggregateKarton(outTxData || [], keyOf, monthKeys);
        moveSeries = aggregateKarton(moveTxData || [], keyOf, monthKeys);
        inSeries = aggregateKarton(inTxData || [], keyOf, monthKeys);
      }

      setFlowChart({
        labels,
        out: outSeries,
        move: moveSeries,
        inbound: inSeries,
        totalOut: outSeries.reduce((a, b) => a + b, 0),
        totalMove: moveSeries.reduce((a, b) => a + b, 0),
        totalIn: inSeries.reduce((a, b) => a + b, 0),
      });
    } finally {
      setChartLoading(false);
    }
  }, [activeChamber, activeLocation, chambers, getRangeDates, groupBy]);

  const loadTopOutbound = useCallback(async () => {
    if (!activeLocation && !activeChamber) return;
    try {
      const chamberIds = activeLocation
        ? chambers.filter((c) => c.location_id === activeLocation.id).map((c) => c.id)
        : activeChamber
          ? [activeChamber.id]
          : [];
      if (chamberIds.length === 0) return;

      const monthStart = format(startOfMonth(new Date()), 'yyyy-MM-dd');
      const monthEnd = format(new Date(), 'yyyy-MM-dd');
      const txs = await apiGet('/api/transactions', {
        chamber_ids: chamberIds.join(','),
        type: 'OUT',
        date_from: monthStart,
        date_to: monthEnd,
        limit: '100000',
      });
      const agg = new Map<string, number>();
      for (const tx of txs || []) {
        if ((tx.unit || '').toLowerCase() !== 'karton') continue;
        const name = (tx.product_name || tx.sku || '').trim() || '(tanpa nama)';
        agg.set(name, (agg.get(name) || 0) + (tx.qty || 0));
      }
      const rows = Array.from(agg.entries())
        .filter(([, q]) => q > 0)
        .map(([name, qty]) => ({ name, qty }))
        .sort((a, b) => b.qty - a.qty);
      setTopOutbound(rows);
    } catch (err) {
      console.error('Gagal memuat top item keluar', err);
      setTopOutbound([]);
    }
  }, [activeChamber, activeLocation, chambers]);

  useEffect(() => {
    (async () => {
      try {
        const allProducts = await apiGet('/api/products', { limit: '10000' });
        const map = new Map<string, number>();
        for (const p of allProducts || []) {
          if (p.sku && p.berat_per_carton != null) {
            map.set(String(p.sku).trim().toLowerCase(), Number(p.berat_per_carton));
          }
        }
        setBeratPerCartonBySku(map);
      } catch (err) {
        console.error('Gagal memuat data berat per carton produk', err);
      }
    })();
  }, []);

  const loadLocationSummary = useCallback(async () => {
    if (!activeLocation) return;

    const chamberIds = chambers.filter((c) => c.location_id === activeLocation.id).map((c) => c.id);
    if (chamberIds.length === 0) {
      setLocationSummary([]);
      return;
    }

    setLocationSummaryLoading(true);

    try {
      const { start, end } = getSummaryRangeDates();

      const data = await apiGet('/api/transactions', {
        chamber_ids: chamberIds.join(','),
        types: 'IN,OUT',
        date_from: format(start, 'yyyy-MM-dd'),
        date_to: format(end, 'yyyy-MM-dd'),
        limit: '100000',
      });

      const days = eachDayOfInterval({ start, end });
      const byDay: Record<string, { in: any[]; out: any[] }> = {};
      for (const d of days) byDay[format(d, 'yyyy-MM-dd')] = { in: [], out: [] };

      for (const tx of data || []) {
        const key = format(new Date(tx.created_at), 'yyyy-MM-dd');
        if (!byDay[key]) continue;
        if (tx.type === 'IN') byDay[key].in.push(tx);
        else if (tx.type === 'OUT') byDay[key].out.push(tx);
      }

      const sumByUnit = (rows: any[], unitMatch: string) =>
        rows
          .filter((r) => (r.unit || '').toLowerCase() === unitMatch)
          .reduce((s, r) => s + (r.qty || 0), 0);

      const summary: DailyFlowSummary[] = days.map((d) => {
        const key = format(d, 'yyyy-MM-dd');
        const { in: inRows, out: outRows } = byDay[key];

        const { totalKg: weightInKg } = estimateRowsWeightKg(
          inRows.map((r) => ({ qty: r.qty, unit: r.unit, sku: r.sku })),
          beratPerCartonBySku,
        );
        const { totalKg: weightOutKg } = estimateRowsWeightKg(
          outRows.map((r) => ({ qty: r.qty, unit: r.unit, sku: r.sku })),
          beratPerCartonBySku,
        );

        return {
          date: key,
          label: format(d, 'EEE, d MMM', { locale: id }),
          qtyInKarton: sumByUnit(inRows, 'karton'),
          qtyInPack: sumByUnit(inRows, 'pack'),
          qtyOutKarton: sumByUnit(outRows, 'karton'),
          qtyOutPack: sumByUnit(outRows, 'pack'),
          weightInKg,
          weightOutKg,
        };
      });

      setLocationSummary(summary);
    } finally {
      setLocationSummaryLoading(false);
    }
  }, [activeLocation, chambers, beratPerCartonBySku, getSummaryRangeDates]);

  // Trigger pengambilan data overview saat ganti chamber
  useEffect(() => {
    loadOverviewData();
  }, [loadOverviewData]);

  // Animasi bar kapasitas per rak saat pertama buka dashboard
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setRackAnimated(true);
      return;
    }
    const t = setTimeout(() => setRackAnimated(true), 80);
    return () => clearTimeout(t);
  }, []);

  // Trigger pengambilan data grafik saat filter/periode berubah
  useEffect(() => {
    loadFlowChartData();
  }, [loadFlowChartData]);

  useEffect(() => {
    loadTopOutbound();
  }, [loadTopOutbound]);

  useEffect(() => {
    loadLocationSummary();
  }, [loadLocationSummary]);

  useEffect(() => {
    const weeks = getWeeksInMonth(summaryMonth);
    if (summaryWeek > weeks.length) setSummaryWeek(weeks.length || 1);
  }, [summaryMonth, summaryWeek, getWeeksInMonth]);

  useEffect(() => {
    const int = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(int);
  }, []);

  const insight = useMemo(() => {
    const rows = insightRows;
    const qtyOf = (i: any) => Number(i.qty) || 0;

    // Mendekati expired (<= 60 hari, termasuk yang sudah lewat)
    const EXP_SOON_DAYS = 60;
    const expiring = rows
      .map((i: any) => ({ row: i, rem: getRemainingDaysExp(i.exp_date) }))
      .filter((x) => x.rem !== null && x.rem <= EXP_SOON_DAYS)
      .sort((a, b) => (a.rem as number) - (b.rem as number));
    const expQtyByUnit = new Map<string, number>();
    expiring.forEach(({ row }: any) => {
      const u = unitKey(row.unit);
      expQtyByUnit.set(u, (expQtyByUnit.get(u) ?? 0) + qtyOf(row));
    });
    const expiringProductCount = new Set(
      expiring.map(({ row }: any) => row.product_id || row.sku || row.product_name),
    ).size;

    // FEFO: urutan picking berdasarkan exp terdekat
    const fefo = rows
      .filter((i: any) => i.exp_date)
      .map((i: any) => ({ row: i, rem: getRemainingDaysExp(i.exp_date) as number }))
      .sort((a, b) => a.rem - b.rem)
      .slice(0, 10);

    // FIFO: urutan picking berdasarkan tanggal masuk terlama
    const fifo = [...rows]
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
      .slice(0, 10);

    // Umur stok (aging) per produk, diurutkan dari yang paling lama mengendap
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
        return { ...a, maxStay, avgStay };
      })
      .sort((a, b) => b.maxStay - a.maxStay);
    const agingOver90 = agingAll.filter((a) => a.maxStay > 90).length;

    return {
      expiring,
      expQtyByUnit,
      expiringProductCount,
      fefo,
      fifo,
      aging: agingAll,
      agingOver90,
    };
  }, [insightRows]);

  function getRackLabel(rackId: number | string) {
    if (rackId === 0) return 'FL';
    const num = Number(rackId);
    if (chamberLabel?.toLowerCase().includes('boyolali')) return num;
    if (!isNaN(num) && num >= 1) return String.fromCharCode(64 + num);
    return rackId;
  }

  if (chamberLoading) return <LoadingState />;

  if (!activeChamber) return <LoadingState fullScreen />;

  const rackEntries = Object.entries(stats?.rack || {}).sort((a, b) => Number(a[0]) - Number(b[0]));

  if (overviewLoading) {
    return <LoadingState fullScreen />;
  }

  return (
    <>
      <div>
        {/* ── Header ─────────────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Dashboard
          </h1>
          <div className="flex items-center gap-3">
            <span
              className="font-sans text-xs px-2 py-1 rounded"
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--border)',
                color: 'var(--accent)',
              }}
            >
              {chamberLabel}
            </span>
            <div className="font-sans text-xs" style={{ color: 'var(--text)' }}>
              {format(now, 'EEEE, d MMM yyyy · HH:mm:ss', { locale: id })}
            </div>
          </div>
        </div>

        {/* ── Stats cards ────────────────────────────────────────────────────── */}
        <div
          className="grid grid-cols-3 md:grid-cols-6 gap-2 mb-4 p-3 rounded-lg"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          {[
            { label: 'Total Slot', value: stats?.totalSlots ?? '—', cls: '' },
            { label: 'Slot Kosong', value: stats?.empty ?? '—', cls: 'g' },
            { label: 'Slot Terisi', value: stats?.occupied ?? '—', cls: 'o' },
            { label: 'Terpakai', value: stats ? stats.pct + '%' : '—', cls: 'y' },
            {
              label: 'Stok Karton',
              value:
                stats?.totalQtyKarton != null ? stats.totalQtyKarton.toLocaleString('id') : '—',
              cls: 'c',
            },
            {
              label: 'Stok Pack',
              value: stats?.totalQtyPack != null ? stats.totalQtyPack.toLocaleString('id') : '—',
              cls: 'p',
            },
          ].map((s, i) => (
            <div
              key={i}
              className="rounded-lg p-3 relative overflow-hidden"
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--border)',
              }}
            >
              <div
                className="font-sans font-black text-2xl leading-none"
                style={{
                  color:
                    s.cls === 'g'
                      ? 'var(--accent)'
                      : s.cls === 'o'
                        ? 'var(--accent)'
                        : s.cls === 'y'
                          ? 'var(--accent)'
                          : s.cls === 'c'
                            ? 'var(--accent)'
                            : s.cls === 'p'
                              ? 'var(--accent)'
                              : 'var(--accent)',
                }}
              >
                {s.value}
              </div>
              <div
                className="text-[11px] uppercase tracking-widest mt-1"
                style={{ color: 'var(--dim)' }}
              >
                {s.label}
              </div>
              <div
                className="absolute bottom-0 left-0 right-0 h-0.5"
                style={{
                  background:
                    s.cls === 'g'
                      ? 'var(--accent)'
                      : s.cls === 'o'
                        ? 'var(--accent)'
                        : s.cls === 'y'
                          ? 'var(--accent)'
                          : s.cls === 'c'
                            ? 'var(--accent)'
                            : s.cls === 'p'
                              ? 'var(--accent)'
                              : 'var(--accent)',
                }}
              />
            </div>
          ))}
        </div>

        {/* ── Insight ─────────────────────────────────────────────────────── */}
        <div
          className="mb-4 rounded-lg overflow-hidden"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <div
            className="px-4 py-2 flex items-center justify-between gap-2"
            style={{
              background: 'var(--header)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-1.5">
              <BarChart3 size={13} style={{ color: 'var(--accent)' }} aria-hidden />
              <span
                className="text-[11px] font-bold tracking-widest uppercase font-sans"
                style={{ color: 'var(--text2)' }}
              >
                Highlight
              </span>
            </div>
            <span className="font-sans text-[11px]" style={{ color: 'var(--text2)' }}>
              {insightRows.length} label
            </span>
          </div>
          <ul
            className="p-3 flex flex-col gap-2.5 font-sans text-[12px] leading-snug"
            style={{ color: 'var(--text)' }}
          >
            {insightRows.length === 0 ? (
              <li className="flex gap-2">
                <AlertTriangle
                  size={12}
                  className="shrink-0 mt-0.5"
                  style={{ color: 'var(--dim)' }}
                />
                <span style={{ color: 'var(--dim)' }}>Tidak ada data pada chamber aktif.</span>
              </li>
            ) : (
              <>
                {/* Mendekati expired */}
                <li className="flex gap-2">
                  <AlertTriangle
                    size={12}
                    className="shrink-0 mt-0.5"
                    style={{
                      color: insight.expiring.length > 0 ? 'var(--warn)' : '#34d399',
                    }}
                  />
                  <span>
                    <strong>Mendekati Expired: </strong>
                    {insight.expiring.length > 0 ? (
                      <>
                        <strong>{insight.expiring.length} label</strong> (
                        {insight.expiringProductCount} produk) expired atau sisa ≤ 60 hari, total{' '}
                        <strong>{formatQtyEntries(qtyByUnitSorted(insight.expQtyByUnit))}</strong>.
                        Paling kritis:{' '}
                        {insight.expiring.slice(0, 3).map(({ row, rem }: any, idx: number) => (
                          <span key={row.id}>
                            {idx > 0 && ', '}
                            <strong>{row.product_name}</strong> · {qtyText(row)} (
                            {(rem as number) < 0
                              ? `lewat ${Math.abs(rem as number)}h`
                              : rem === 0
                                ? 'hari ini'
                                : `${rem}h`}
                            , exp {safeShortDate(row.exp_date)})
                          </span>
                        ))}
                        .
                      </>
                    ) : (
                      'tidak ada label yang expired atau sisa ≤ 60 hari.'
                    )}
                  </span>
                </li>

                {/* FEFO */}
                {insight.fefo.length > 0 && (
                  <li className="flex gap-2">
                    <CalendarClock
                      size={12}
                      className="shrink-0 mt-0.5"
                      style={{ color: 'var(--accent)' }}
                    />
                    <span>
                      <strong>FEFO: </strong>dahulukan{' '}
                      {insight.fefo.slice(0, 3).map(({ row, rem }: any, idx: number) => (
                        <span key={row.id}>
                          {idx > 0 && ', lalu '}
                          <strong>{row.product_name}</strong> · {row.serial_no || '-'} ·{' '}
                          {qtyText(row)} (exp {safeShortDate(row.exp_date)},{' '}
                          {(rem as number) < 0 ? `lewat ${Math.abs(rem as number)}h` : `${rem}h`})
                        </span>
                      ))}
                      .
                    </span>
                  </li>
                )}

                {/* FIFO */}
                {insight.fifo.length > 0 && (
                  <li className="flex gap-2">
                    <History
                      size={12}
                      className="shrink-0 mt-0.5"
                      style={{ color: 'var(--accent)' }}
                    />
                    <span>
                      <strong>FIFO: </strong>yang paling lama masuk{' '}
                      {insight.fifo.slice(0, 3).map((row: any, idx: number) => (
                        <span key={row.id}>
                          {idx > 0 && ', lalu '}
                          <strong>{row.product_name}</strong> · {row.serial_no || '-'} ·{' '}
                          {qtyText(row)} (masuk {safeShortDate(row.created_at)},{' '}
                          {stayDaysLabel(getStayDays(row.created_at))})
                        </span>
                      ))}
                      .
                    </span>
                  </li>
                )}

                {/* Umur stok */}
                {insight.aging.length > 0 && (
                  <li className="flex gap-2">
                    <Clock size={12} className="shrink-0 mt-0.5" style={{ color: 'var(--dim)' }} />
                    <span>
                      <strong>Umur stok: </strong>paling lama mengendap{' '}
                      {insight.aging.slice(0, 3).map((a: any, idx: number) => (
                        <span key={a.name}>
                          {idx > 0 && ', '}
                          <strong>{a.name}</strong> (terlama {a.maxStay}h, rata-rata {a.avgStay}h)
                        </span>
                      ))}
                      {insight.agingOver90 > 0 && (
                        <>
                          , <strong>{insight.agingOver90} produk</strong> lebih dari 90 hari
                        </>
                      )}
                      .
                    </span>
                  </li>
                )}
              </>
            )}
          </ul>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
          {/* ── Rack occupancy ─────────────────────────────────────────────── */}
          <div
            className="rounded-lg overflow-hidden"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="px-4 py-2.5 flex items-center justify-between"
              style={{
                background: 'var(--header)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <span
                className="text-xs font-bold tracking-widest uppercase"
                style={{ color: 'var(--text2)' }}
              >
                Warehouse Storage Capacity per Shelf
              </span>
              <span className="font-sans text-[11px]" style={{ color: 'var(--text2)' }}>
                {rackEntries.length} rak
              </span>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto" style={{ maxHeight: '400px' }}>
              {rackEntries.length === 0 ? (
                <div className="text-center text-xs py-4" style={{ color: 'var(--dim)' }}>
                  <LoadingState small />
                </div>
              ) : (
                rackEntries.map(([rn, r]) => {
                  const pct = r.total ? Math.round((r.occ / r.total) * 100) : 0;
                  const barColor =
                    pct >= 90 ? 'var(--accent2)' : pct >= 70 ? 'var(--accent)' : 'var(--accent3)';

                  return (
                    <div key={rn}>
                      <div className="flex justify-between text-xs mb-1">
                        <span style={{ color: 'var(--text)' }}>Rak {getRackLabel(rn)}</span>
                        <span
                          className="font-sans"
                          style={{
                            color:
                              pct >= 90
                                ? 'var(--accent2)'
                                : pct >= 70
                                  ? 'var(--accent)'
                                  : 'var(--accent3)',
                          }}
                        >
                          {r.occ}/{r.total}
                          <span className="ml-1" style={{ color: 'var(--dim)' }}>
                            ({pct}%)
                          </span>
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full" style={{ background: 'var(--panel)' }}>
                        <div
                          className="h-full rounded-full transition-all duration-700"
                          style={{ width: rackAnimated ? `${pct}%` : '0%', background: barColor }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {rackEntries.length > 0 && stats && (
              <div
                className="px-4 py-2.5 flex font-bold uppercase items-center justify-between text-[11px]"
                style={{
                  borderTop: '1px solid var(--dim)',
                  background: 'var(--header)',
                }}
              >
                <span style={{ color: 'var(--text2)' }}>TOTAL KESELURUHAN</span>
                <span className="font-sans font-bold text-[11px]" style={{ color: 'var(--text2)' }}>
                  {stats.occupied}/{stats.totalSlots}
                  <span className="ml-2 font-normal text-[11px]" style={{ color: 'var(--text2)' }}>
                    ({stats.pct}%)
                  </span>
                </span>
              </div>
            )}
          </div>

          {/* ── Grafik penjualan (outbound) + Controls Filter ──────────────── */}
          <div
            className="rounded-lg overflow-hidden relative"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            {/* Header Grafik */}
            <div
              className="px-4 py-2.5 flex items-center justify-between flex-wrap gap-2"
              style={{
                background: 'var(--header)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <span
                className="text-xs font-bold tracking-widest uppercase"
                style={{ color: 'var(--text2)' }}
              >
                Chart of Cardboard Inventory Trends
              </span>
              {flowChart && (
                <span
                  className="font-sans text-[11px] flex items-center gap-3 flex-wrap"
                  style={{ color: 'var(--text2)' }}
                >
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="inline-block w-2 h-2 rounded-full"
                      style={{ background: 'var(--accent)' }}
                    />
                    Keluar JO: {flowChart.totalOut.toLocaleString('id')}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="inline-block w-2 h-2 rounded-full"
                      style={{ background: '#3b82f6' }}
                    />
                    Pindah: {flowChart.totalMove.toLocaleString('id')}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="inline-block w-2 h-2 rounded-full"
                      style={{ background: '#22c55e' }}
                    />
                    Masuk: {flowChart.totalIn.toLocaleString('id')}
                  </span>
                  <span style={{ color: 'var(--dim)' }}>Karton</span>
                </span>
              )}
            </div>

            {/* Toolbar Filter */}
            <div
              className="p-3 flex flex-wrap items-center justify-between gap-3 border-b text-xs font-sans"
              style={{ borderColor: 'var(--border)' }}
            >
              {/* Pilihan Opsi Preset Periode */}
              <div className="flex items-center font-sans gap-1.5 flex-wrap">
                <span className="text-[11px] mr-1" style={{ color: 'var(--text)' }}>
                  Periode:
                </span>
                {[
                  { id: '7d', label: 'Last 7 Days' },
                  { id: '30d', label: 'Last 30 Days' },
                  { id: 'month', label: 'Custom Month' },
                  { id: 'custom', label: 'Custom Date' },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    onClick={() => setDateMode(mode.id as DateRangeMode)}
                    className="px-2.5 py-1 rounded text-[11px] transition-colors"
                    style={{
                      background: dateMode === mode.id ? 'var(--accent)' : 'transparent',
                      color: dateMode === mode.id ? 'var(--black' : 'var(--dim)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {/* Input Kontrol Tambahan */}
              <div className="flex items-center gap-2 flex-wrap">
                {dateMode === 'month' && (
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="px-2 py-1 rounded border text-[11px]"
                    style={{
                      background: 'var(--panel)',
                      borderColor: 'var(--border)',
                      color: 'var(--text)',
                    }}
                  />
                )}

                {dateMode === 'custom' && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <input
                      type="date"
                      value={customStart}
                      onChange={(e) => setCustomStart(e.target.value)}
                      className="px-2 py-1 rounded border"
                      style={{
                        background: 'var(--panel)',
                        borderColor: 'var(--border)',
                        color: 'var(--text)',
                      }}
                    />
                    <span style={{ color: 'var(--dim)' }}>s/d</span>
                    <input
                      type="date"
                      value={customEnd}
                      onChange={(e) => setCustomEnd(e.target.value)}
                      className="px-2 py-1 rounded border"
                      style={{
                        background: 'var(--panel)',
                        borderColor: 'var(--border)',
                        color: 'var(--text)',
                      }}
                    />
                  </div>
                )}

                {/* Switch Mode Agregasi */}
                <div
                  className="flex items-center border rounded p-0.5 ml-auto"
                  style={{ borderColor: 'var(--header)' }}
                >
                  <button
                    onClick={() => setGroupBy('day')}
                    className="px-2 py-0.5 font-sans rounded text-[11px]"
                    style={{
                      background: groupBy === 'day' ? 'var(--header)' : 'transparent',
                      color: groupBy === 'day' ? 'var(--text2)' : 'var(--dim)',
                    }}
                  >
                    Per Hari
                  </button>
                  <button
                    onClick={() => setGroupBy('month')}
                    className="px-2 py-0.5 font-sans rounded text-[11px]"
                    style={{
                      background: groupBy === 'month' ? 'var(--header)' : 'transparent',
                      color: groupBy === 'month' ? 'var(--text2)' : 'var(--dim)',
                    }}
                  >
                    Per Bulan
                  </button>
                </div>
              </div>
            </div>

            {/* Visualisasi Line Chart dengan Indikator Loading khusus */}
            <div className="p-4 relative min-h-[260px]">
              {chartLoading && (
                <div
                  className="absolute inset-0 bg-black/20 backdrop-blur-[1px] flex items-center justify-center z-10 text-xs font-sans rounded-b-lg"
                  style={{ color: 'var(--accent)' }}
                >
                  <LoadingState small />
                </div>
              )}

              {flowChart ? (
                <SalesLineChart
                  labels={flowChart.labels}
                  series={[
                    { label: 'Pengeluaran Job Order', color: 'var(--accent)', data: flowChart.out },
                    { label: 'Pindah Gudang', color: '#3b82f6', data: flowChart.move },
                    { label: 'Pemasukan', color: '#22c55e', data: flowChart.inbound },
                  ]}
                />
              ) : (
                <div className="text-center text-xs py-8" style={{ color: 'var(--dim)' }}>
                  <LoadingState small />
                </div>
              )}
            </div>
          </div>

          {/* ── Transaksi Terakhir ── */}
          <div
            className="rounded-lg overflow-hidden xl:col-span-1"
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
              Transaksi Terakhir
            </div>
            <div className="overflow-x-auto overflow-y-auto" style={{ maxHeight: '420px' }}>
              <table className="w-full text-xs">
                <thead>
                  <tr
                    style={{
                      background: 'var(--header)',
                      borderBottom: '2px solid var(--border)',
                    }}
                  >
                    {['Waktu', 'Tipe', 'Produk', 'Kuantitas', 'Alamat'].map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px]"
                        style={{ color: 'var(--text2)', whiteSpace: 'nowrap' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {txs.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-6 text-center"
                        style={{ color: 'var(--dim)' }}
                      >
                        Belum ada transaksi
                      </td>
                    </tr>
                  ) : (
                    txs.map((tx) => (
                      <tr
                        key={tx.id}
                        className="transition-colors"
                        style={{ borderBottom: '1px solid rgba(13,48,85,.3)' }}
                      >
                        <td
                          className="px-3 py-2 font-sans whitespace-nowrap"
                          style={{ fontSize: '10px', color: 'var(--dim)' }}
                        >
                          {format(new Date(tx.created_at), 'd MMM HH:mm', { locale: id })}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[11px] font-bold font-sans ${BADGE[tx.type] || ''}`}
                          >
                            {tx.type}
                          </span>
                        </td>
                        <td
                          className="px-3 py-2 font-sans whitespace-nowrap overflow-hidden text-ellipsis"
                          style={{ color: 'var(--text)' }}
                          title={tx.product_name ?? undefined}
                        >
                          {tx.product_name || '—'}
                        </td>
                        <td className="px-3 py-2" style={{ color: 'var(--dim)' }}>
                          {tx.qty ? `${tx.qty} ${tx.unit || ''}` : '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans font-semibold text-[11px]"
                          style={{ color: 'var(--accent)' }}
                        >
                          {tx.address || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ── Ringkasan barang masuk/keluar per lokasi (akumulasi semua chamber
          dalam 1 lokasi) beserta tonasenya ─────────────────────────────── */}
          <div
            className="rounded-lg overflow-hidden xl:col-span-1"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="px-4 py-2.5 flex items-center justify-between flex-wrap gap-2"
              style={{
                background: 'var(--header)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <span
                className="text-xs font-bold tracking-widest uppercase"
                style={{ color: 'var(--text2)' }}
              >
                Summary of Goods Received/Shipped
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[11px] mr-1 font-sans" style={{ color: 'var(--text)' }}>
                  Periode:
                </span>
                <select
                  value={summaryDateMode}
                  onChange={(e) => setSummaryDateMode(e.target.value as SummaryDateMode)}
                  className="form-input text-right text-xs py-1"
                  style={{ minWidth: '70px', maxWidth: '130px', borderColor: 'var(--border)' }}
                >
                  <option value="7d">7 Hari Terakhir</option>
                  <option value="30d">30 Hari Terakhir</option>
                  <option value="month-week">Per Minggu</option>
                </select>
                {summaryDateMode === 'month-week' && (
                  <>
                    <span
                      className="text-[11px] ml-1 mr-1 font-sans"
                      style={{ color: 'var(--text)' }}
                    >
                      Bulan:
                    </span>
                    <input
                      type="month"
                      value={summaryMonth}
                      onChange={(e) => setSummaryMonth(e.target.value)}
                      className="form-input text-xs py-1"
                      style={{
                        minWidth: '90px',
                        maxWidth: '130px',
                        background: 'var(--panel)',
                        borderColor: 'var(--border)',
                        color: 'var(--text)',
                      }}
                    />
                    <span
                      className="text-[11px] ml-1 mr-1 font-sans"
                      style={{ color: 'var(--text)' }}
                    >
                      Minggu:
                    </span>
                    <select
                      value={summaryWeek}
                      onChange={(e) => setSummaryWeek(Number(e.target.value))}
                      className="form-input text-xs py-1"
                      style={{ minWidth: '70px', maxWidth: '110px', borderColor: 'var(--border)' }}
                    >
                      {getWeeksInMonth(summaryMonth).map((w) => (
                        <option key={w.week} value={w.week}>
                          Week {w.week}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{
                    background: 'var(--header)',
                  }}
                >
                  {[
                    'Tanggal',
                    'Barang Masuk',
                    'Tonase Masuk',
                    'Barang Keluar',
                    'Tonase Keluar',
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px]"
                      style={{ color: 'var(--text2)', whiteSpace: 'nowrap' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!locationSummary || locationSummary.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-3 py-6 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      {locationSummaryLoading ? <LoadingState small /> : 'Belum ada data'}
                    </td>
                  </tr>
                ) : (
                  <>
                    {locationSummary.map((d) => (
                      <tr
                        key={d.date}
                        className="transition-colors"
                        style={{ borderBottom: '1px solid rgba(13,48,85,.3)' }}
                      >
                        <td
                          className="px-3 py-2 font-sans whitespace-nowrap"
                          style={{ color: 'var(--text)' }}
                        >
                          {d.label}
                        </td>
                        <td className="px-3 py-2 font-sans" style={{ color: 'var(--accent3)' }}>
                          {d.qtyInKarton === 0 && d.qtyInPack === 0 ? (
                            <span style={{ color: 'var(--dim)' }}>—</span>
                          ) : (
                            <>
                              {d.qtyInKarton > 0 && <>{d.qtyInKarton.toLocaleString('id')} Ctn</>}
                              {d.qtyInKarton > 0 && d.qtyInPack > 0 && ' · '}
                              {d.qtyInPack > 0 && <>{d.qtyInPack.toLocaleString('id')} Pck</>}
                            </>
                          )}
                        </td>
                        <td className="px-3 py-2 font-sans" style={{ color: 'var(--text)' }}>
                          {d.weightInKg > 0 ? (
                            `${(d.weightInKg / 1000).toLocaleString('id', { maximumFractionDigits: 2 })} Ton`
                          ) : (
                            <span style={{ color: 'var(--dim)' }}>—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-sans" style={{ color: 'var(--accent2)' }}>
                          {d.qtyOutKarton === 0 && d.qtyOutPack === 0 ? (
                            <span style={{ color: 'var(--dim)' }}>—</span>
                          ) : (
                            <>
                              {d.qtyOutKarton > 0 && <>{d.qtyOutKarton.toLocaleString('id')} Ctn</>}
                              {d.qtyOutKarton > 0 && d.qtyOutPack > 0 && ' · '}
                              {d.qtyOutPack > 0 && <>{d.qtyOutPack.toLocaleString('id')} Pck</>}
                            </>
                          )}
                        </td>
                        <td className="px-3 py-2 font-sans" style={{ color: 'var(--text)' }}>
                          {d.weightOutKg > 0 ? (
                            `${(d.weightOutKg / 1000).toLocaleString('id', { maximumFractionDigits: 2 })} Ton`
                          ) : (
                            <span style={{ color: 'var(--dim)' }}>—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {/* Baris total periode */}
                    <tr
                      style={{
                        background: 'var(--header)',
                        borderTop: '2px solid var(--border)',
                      }}
                    >
                      <td
                        className="px-3 py-2 font-bold uppercase tracking-widest text-[11px]"
                        style={{ color: 'var(--text)' }}
                      >
                        Total Periode
                      </td>
                      <td
                        className="px-3 py-2 font-sans font-bold"
                        style={{ color: 'var(--text)' }}
                      >
                        {locationSummary
                          .reduce((s, d) => s + d.qtyInKarton, 0)
                          .toLocaleString('id')}{' '}
                        Ctn ·{' '}
                        {locationSummary.reduce((s, d) => s + d.qtyInPack, 0).toLocaleString('id')}{' '}
                        Pck
                      </td>
                      <td
                        className="px-3 py-2 font-sans font-bold"
                        style={{ color: 'var(--text)' }}
                      >
                        {(
                          locationSummary.reduce((s, d) => s + d.weightInKg, 0) / 1000
                        ).toLocaleString('id', { maximumFractionDigits: 2 })}{' '}
                        Ton
                      </td>
                      <td
                        className="px-3 py-2 font-sans font-bold"
                        style={{ color: 'var(--text)' }}
                      >
                        {locationSummary
                          .reduce((s, d) => s + d.qtyOutKarton, 0)
                          .toLocaleString('id')}{' '}
                        Ctn ·{' '}
                        {locationSummary.reduce((s, d) => s + d.qtyOutPack, 0).toLocaleString('id')}{' '}
                        Pck
                      </td>
                      <td
                        className="px-3 py-2 font-sans font-bold"
                        style={{ color: 'var(--text)' }}
                      >
                        {(
                          locationSummary.reduce((s, d) => s + d.weightOutKg, 0) / 1000
                        ).toLocaleString('id', { maximumFractionDigits: 2 })}{' '}
                        Ton
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>

<div
            className="rounded-lg overflow-hidden"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <div
              className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
              style={{
                background: 'var(--header)',
                borderBottom: '1px solid var(--border)',
                color: 'var(--text2)',
              }}
            >
              Top 10 Item Out this month
            </div>
            <div className="p-2">
              {topOutbound.length === 0 ? (
                <div className="text-center text-xs py-6" style={{ color: 'var(--dim)' }}>
                  No items have been released this month
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <th
                        className="px-2 py-1.5 text-left font-semibold"
                        style={{ color: 'var(--text)' }}
                      >
                        No.
                      </th>
                      <th
                        className="px-2 py-1.5 text-left font-semibold"
                        style={{ color: 'var(--text)' }}
                      >
                        Produk
                      </th>
                      <th
                        className="px-2 py-1.5 text-right font-semibold"
                        style={{ color: 'var(--text)' }}
                      >
                        Qty (karton)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {topOutbound.slice(0, 10).map((r, i) => (
                      <tr key={r.name} style={{ borderBottom: '1px solid rgba(13,48,85,.3)' }}>
                        <td className="px-2 py-1.5 font-sans" style={{ color: 'var(--dim)' }}>
                          {i + 1}
                        </td>
                        <td className="px-2 py-1.5" style={{ color: 'var(--text)' }} title={r.name}>
                          {r.name}
                        </td>
                        <td
                          className="px-2 py-1.5 text-right font-bold"
                          style={{ color: 'var(--accent)' }}
                        >
                          {r.qty.toLocaleString('id')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

<div
            className="rounded-lg overflow-hidden"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <div
              className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
              style={{
                background: 'var(--header)',
                borderBottom: '1px solid var(--border)',
                color: 'var(--text2)',
              }}
            >
              Top 10 Lowest Expenses this month
            </div>
            <div className="p-2">
              {topOutbound.filter((r) => r.qty > 0).length === 0 ? (
                <div className="text-center text-xs py-6" style={{ color: 'var(--dim)' }}>
                  No items have been released this month
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      <th
                        className="px-2 py-1.5 text-left font-semibold"
                        style={{ color: 'var(--text)' }}
                      >
                        No.
                      </th>
                      <th
                        className="px-2 py-1.5 text-left font-semibold"
                        style={{ color: 'var(--text)' }}
                      >
                        Produk
                      </th>
                      <th
                        className="px-2 py-1.5 text-right font-semibold"
                        style={{ color: 'var(--text)' }}
                      >
                        Qty (karton)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {topOutbound
                      .filter((r) => r.qty > 0)
                      .slice()
                      .sort((a, b) => a.qty - b.qty)
                      .slice(0, 10)
                      .map((r, i) => (
                        <tr key={r.name} style={{ borderBottom: '1px solid rgba(13,48,85,.3)' }}>
                          <td className="px-2 py-1.5 font-sans" style={{ color: 'var(--dim)' }}>
                            {i + 1}
                          </td>
                          <td
                            className="px-2 py-1.5"
                            style={{ color: 'var(--text)' }}
                            title={r.name}
                          >
                            {r.name}
                          </td>
                          <td
                            className="px-2 py-1.5 text-right font-bold"
                            style={{ color: 'var(--accent2)' }}
                          >
                            {r.qty.toLocaleString('id')}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
