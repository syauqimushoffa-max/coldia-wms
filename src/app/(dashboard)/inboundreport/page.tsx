'use client';
export const dynamic = 'force-dynamic';

import { useEffect, useState, useCallback, useMemo } from 'react';
import OwnerFilter from '@/components/OwnerFilter';
import FilterField from '@/components/FilterField';
import { apiGet } from '@/lib/api';
import { format, startOfMonth } from 'date-fns';
import { id } from 'date-fns/locale';
import { useLocation } from '@/context/ChamberContext';
import * as XLSX from 'xlsx';
import { estimateRowsWeightKg } from '@/lib/unitConversion';
import Pagination from '@/components/Pagination';
import LoadingState from '@/components/LoadingState';
import ReportMenuDropdown from '@/components/ReportMenuDropdown';

interface InboundRecord {
  id: string;
  created_at: string;
  owner_code?: string | null;
  serial_no: string;
  product_name: string;
  sku: string | null;
  qty: number;
  unit: string;
  address: string;
  recipient: string | null;
  do_number: string | null;
  chamber_id: string;
  warehouse: string;
  reason: string | null;
  notes: string | null;
}

interface Chamber {
  id: string;
  name: string;
  location_id: string;
}

interface ProductSummary {
  product_name: string;
  sku: string | null;
  unit: string;
  total_qty: number;
  tx_count: number;
}

export default function InboundReportPage() {
  const { activeLocation } = useLocation();

  const today = new Date();
  const firstDay = startOfMonth(today);
  const [dateFrom, setDateFrom] = useState(format(firstDay, 'yyyy-MM-dd'));
  const [dateTo, setDateTo] = useState(format(today, 'yyyy-MM-dd'));
  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [chamberFilter, setChamberFilter] = useState<string>('all');

  const [showStats, setShowStats] = useState(false);

  const [records, setRecords] = useState<InboundRecord[]>([]);
  const [chambers, setChambers] = useState<Chamber[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'detail' | 'summary'>('detail');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Peta berat_per_carton per SKU, dipakai untuk estimasi total berat.
  // Dimuat sekali; produk yang datanya belum lengkap otomatis dihitung
  // sebagai estimasi parsial (lihat estimateRowsWeightKg).
  const [beratPerCartonBySku, setBeratPerCartonBySku] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    (async () => {
      const allProducts = await apiGet('/api/products', { limit: '10000' });
      const map = new Map<string, number>();
      for (const p of allProducts || []) {
        if (p.sku && p.berat_per_carton != null) {
          map.set(String(p.sku).trim().toLowerCase(), Number(p.berat_per_carton));
        }
      }
      setBeratPerCartonBySku(map);
    })();
  }, []);

  const loadChambers = useCallback(async () => {
    if (!activeLocation) return;
    const data = await apiGet('/api/chambers', { location_id: activeLocation.id });
    setChambers(data || []);
    setChamberFilter('all');
  }, [activeLocation]);

  useEffect(() => {
    loadChambers();
  }, [loadChambers]);

  const loadReport = useCallback(async () => {
    if (!activeLocation) return;
    setLoading(true);
    try {
      const params: Record<string, string> = {
        type: 'IN',
        date_from: dateFrom,
        date_to: dateTo,
        limit: '100000',
      };
      if (ownerFilter) params.owner_id = ownerFilter;

      if (chamberFilter !== 'all') {
        params.chamber_id = chamberFilter;
      } else {
        const chamberIds = chambers.map((c) => c.id);
        if (chamberIds.length === 0) {
          setRecords([]);
          setLoading(false);
          return;
        }
        params.chamber_ids = chamberIds.join(',');
      }

      const data = await apiGet('/api/transactions', params);
      setRecords(data || []);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, chamberFilter, chambers, activeLocation, ownerFilter]);

  useEffect(() => {
    if (chambers.length > 0 || chamberFilter !== 'all') {
      loadReport();
    }
  }, [loadReport, chambers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (!q) return true;
      return (
        r.product_name.toLowerCase().includes(q) ||
        (r.sku || '').toLowerCase().includes(q) ||
        (r.serial_no || '').toLowerCase().includes(q) ||
        (r.do_number || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
      );
    });
  }, [records, search]);

  const summary = useMemo<ProductSummary[]>(() => {
    const map: Record<string, ProductSummary> = {};
    for (const r of filtered) {
      if (!map[r.product_name]) {
        map[r.product_name] = {
          product_name: r.product_name,
          sku: r.sku,
          unit: r.unit,
          total_qty: 0,
          tx_count: 0,
        };
      }
      map[r.product_name].total_qty += r.qty;
      map[r.product_name].tx_count += 1;
    }
    return Object.values(map).sort((a, b) => b.total_qty - a.total_qty);
  }, [filtered]);

  useEffect(() => {
    setPage(1);
  }, [dateFrom, dateTo, search, chamberFilter, ownerFilter, tab]);

  const pagedFiltered = filtered.slice((page - 1) * pageSize, page * pageSize);
  const pagedSummary = summary.slice((page - 1) * pageSize, page * pageSize);

  const totalQty = useMemo(() => filtered.reduce((s, r) => s + r.qty, 0), [filtered]);

  const { totalKg: totalWeightKg, incompleteCount: weightIncompleteCount } = useMemo(
    () =>
      estimateRowsWeightKg(
        filtered.map((r) => ({ qty: r.qty, unit: r.unit, sku: r.sku })),
        beratPerCartonBySku,
      ),
    [filtered, beratPerCartonBySku],
  );

  const chamberName = (cid: string) => chambers.find((c) => c.id === cid)?.name || '—';

  const exportExcel = useCallback(() => {
    const dateLabel = `${dateFrom}_${dateTo}`;

    if (tab === 'detail') {
      const rows = filtered.map((r) => ({
        Waktu: format(new Date(r.created_at), 'dd/MM/yy HH:mm', {
          locale: id,
        }),
        'Serial No': r.serial_no,
        Pemilik: r.owner_code || '—',
        SKU: r.sku || '',
        Produk: r.product_name,
        Qty: r.qty,
        Satuan: r.unit,
        Alamat: r.address,
        Chamber: chamberName(r.chamber_id),
        Penerima: r.recipient || '',
        Notes: r.notes || '',
        'Estimasi Berat (kg)': (() => {
          const { totalKg } = estimateRowsWeightKg(
            [{ qty: r.qty, unit: r.unit, sku: r.sku }],
            beratPerCartonBySku,
          );
          return totalKg > 0 ? Number(totalKg.toFixed(2)) : '';
        })(),
      }));

      // Baris total
      rows.push({
        Waktu: `TOTAL (${filtered.length} transaksi)`,
        Pemilik: '',
        'Serial No': '',
        SKU: '',
        Produk: '',
        Qty: totalQty,
        Satuan: '',
        Alamat: '',
        Chamber: '',
        Penerima: '',
        Notes: '',
        'Estimasi Berat (kg)': totalWeightKg > 0 ? Number(totalWeightKg.toFixed(2)) : '',
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Inbound Detail');
      XLSX.writeFile(wb, `Laporan_Masuk_Detail_${dateLabel}.xlsx`);
    } else {
      const rows = summary.map((s, i) => {
        const { totalKg } = estimateRowsWeightKg(
          [{ qty: s.total_qty, unit: s.unit, sku: s.sku }],
          beratPerCartonBySku,
        );
        return {
          No: i + 1,
          'Nama Produk': s.product_name,
          Satuan: s.unit,
          'Jml Transaksi': s.tx_count,
          'Total Qty Masuk': s.total_qty,
          'Estimasi Berat (kg)': totalKg > 0 ? Number(totalKg.toFixed(2)) : '',
        };
      });

      rows.push({
        No: 0,
        'Nama Produk': `TOTAL (${summary.length} produk)`,
        Satuan: '',
        'Jml Transaksi': filtered.length,
        'Total Qty Masuk': totalQty,
        'Estimasi Berat (kg)': totalWeightKg > 0 ? Number(totalWeightKg.toFixed(2)) : '',
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Inbound Summary');
      XLSX.writeFile(wb, `Laporan_Masuk_Ringkasan_${dateLabel}.xlsx`);
    }
  }, [
    filtered,
    summary,
    tab,
    dateFrom,
    dateTo,
    totalQty,
    chamberName,
    id,
    beratPerCartonBySku,
    totalWeightKg,
  ]);

  // ── Cetak (print) — buka jendela baru berisi tabel siap-cetak, mengikuti
  // pola yang sudah dipakai di halaman lain (mis. histPrint di Inventory).
  const printReport = useCallback(() => {
    if (!filtered.length) {
      alert('Tidak ada data untuk dicetak');
      return;
    }

    const rowsHtml =
      tab === 'detail'
        ? filtered
            .map(
              (r, i) => `
        <tr>
          <td>${i + 1}</td>
          <td style="font-family:monospace">${format(new Date(r.created_at), 'dd/MM/yy HH:mm', { locale: id })}</td>
          <td style="font-family:monospace">${r.serial_no}</td>
          <td style="font-family:monospace">${r.sku || '—'}</td>
          <td>${r.product_name}</td>
          <td style="text-align:right;font-weight:700">${r.qty.toLocaleString('id')}</td>
          <td>${r.unit}</td>
          <td style="font-family:monospace">${r.address}</td>
          <td>${chamberName(r.chamber_id)}</td>
          <td>${r.notes || '—'}</td>
        </tr>`,
            )
            .join('')
        : summary
            .map(
              (s, i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${s.product_name}</td>
          <td>${s.unit}</td>
          <td style="text-align:center">${s.tx_count}</td>
          <td style="text-align:right;font-weight:700">${s.total_qty.toLocaleString('id')}</td>
        </tr>`,
            )
            .join('');

    const headHtml =
      tab === 'detail'
        ? `<th>#</th><th>Waktu</th><th>Serial No</th><th>SKU</th><th>Produk</th><th>Qty</th><th>Satuan</th><th>Alamat</th><th>Chamber</th><th>No. Ref</th>`
        : `<th>#</th><th>Nama Produk</th><th>Satuan</th><th>Jml Transaksi</th><th>Total Qty Masuk</th>`;

    const win = window.open('', '_blank', 'width=1000,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Riwayat Barang Masuk — ${dateFrom} s/d ${dateTo}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body  { font-family: Arial, sans-serif; font-size: 10pt; color: #111; }
  .hdr  { display:flex; justify-content:space-between; border-bottom:2px solid #111; padding-bottom:6px; margin-bottom:8px; }
  .hdr h1 { font-size:14pt; font-weight:900; margin:0; }
  .hdr p  { font-size:9pt; color:#555; margin:2px 0 0; }
  .meta   { text-align:right; font-size:9pt; color:#555; }
  table   { width:100%; border-collapse:collapse; }
  th      { background:#1a1a2e; color:#fff; padding:5px 7px; text-align:left; font-size:9pt; border-bottom:2px solid #333; white-space:nowrap; }
  td      { padding:4px 7px; border-bottom:1px solid #ddd; font-size:9pt; }
  tr:nth-child(even) { background:#fafafa; }
  .foot   { margin-top:8mm; font-size:7pt; color:#888; border-top:1px solid #ccc; padding-top:3px; display:flex; justify-content:space-between; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>RIWAYAT BARANG MASUK</h1>
    <p>${activeLocation?.name ?? ''} — Warehouse Management System</p>
  </div>
  <div class="meta">
    <div>Periode: <strong>${dateFrom} s/d ${dateTo}</strong></div>
    <div>Total Transaksi: <strong>${filtered.length}</strong></div>
    <div>Total Qty: <strong>${totalQty.toLocaleString('id')}</strong></div>
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>
<table>
  <thead><tr>${headHtml}</tr></thead>
  <tbody>${rowsHtml}</tbody>
</table>
<div class="foot">
  <span>Cold Storage WMS — Riwayat Barang Masuk · ${activeLocation?.name ?? ''}</span>
  <span>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</span>
</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 300);
  }, [filtered, summary, tab, dateFrom, dateTo, totalQty, chamberName, activeLocation, id]);

  if (!activeLocation)
    return (
      <LoadingState />
    );

  // Kolom detail: Waktu | Serial No | SKU | Produk | Qty | Satuan | Alamat | Chamber | Penerima
  const detailHeaders = [
    'Waktu',
    'Serial No',
    'SKU',
    'Produk',
    'Qty',
    'Satuan',
    'Alamat',
    'Chamber',
    'No. Ref',
  ];
  const DETAIL_COLS = detailHeaders.length; // 9

  return (
    <div>
      {/* Header */}
      <div className="mb-4">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Riwayat Barang Masuk
        </h1>
        <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
          {activeLocation.name}
        </div>
      </div>

      {/* Filter Panel */}
      <div
        className="rounded-lg overflow-hidden mb-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="p-3 flex flex-wrap items-end gap-2">
          <FilterField label="Dari Tanggal" className="w-[150px]">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="form-input w-full date-white"
            />
          </FilterField>
          <FilterField label="Sampai Tanggal" className="w-[150px]">
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="form-input w-full date-white"
            />
          </FilterField>
          <FilterField label="Chamber" className="w-[170px]">
            <select
              value={chamberFilter}
              onChange={(e) => setChamberFilter(e.target.value)}
              className="form-input w-full"
            >
              <option value="all">Semua Chamber</option>
              {chambers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Cari" className="flex-1 min-w-[180px]">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Produk, SKU, serial, No. Ref, catatan..."
              className="form-input w-full"
            />
          </FilterField>
          <OwnerFilter value={ownerFilter} onChange={setOwnerFilter} className="w-[170px]" />
          <div className="flex items-center gap-2 ml-auto">
          <button
            onClick={loadReport}
            disabled={loading}
            className="px-3 py-1.5 rounded text-xs font-semibold transition-all"
            style={{
              border: '1px solid var(--border)',
              color: 'var(--dim)',
              opacity: loading ? 0.6 : 1,
            }}
          >
            🔍 Tampilkan
          </button>

          <ReportMenuDropdown
            tab={tab}
            onChangeTab={setTab}
            showStats={showStats}
            onToggleStats={setShowStats}
            onExportExcel={exportExcel}
            onPrint={printReport}
            canExport={filtered.length > 0}
          />
        </div>
        </div>
      </div>

      {/* Stats Bar */}
      {showStats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        {[
          {
            label: 'Total Transaksi',
            value: filtered.length,
            color: 'var(--accent3)',
          },
          {
            label: 'Total Qty Masuk',
            value: totalQty.toLocaleString('id'),
            color: 'var(--accent3)',
          },
          {
            label: 'Varian Produk',
            value: summary.length,
            color: 'var(--accent3)',
          },
          {
            label: 'Estimasi Total Berat',
            value:
              totalWeightKg > 0
                ? `${totalWeightKg.toLocaleString('id-ID', { maximumFractionDigits: 1 })} kg${weightIncompleteCount > 0 ? ' *' : ''}`
                : '—',
            color: 'var(--accent3)',
          },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-lg p-3 text-center"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="text-[11px] uppercase tracking-widest font-semibold mb-1"
              style={{ color: 'var(--dim)' }}
            >
              {s.label}
            </div>
            <div className="text-2xl font-black font-cond" style={{ color: s.color }}>
              {s.value}
            </div>
          </div>
        ))}
        </div>
      )}
      {showStats && weightIncompleteCount > 0 && totalWeightKg > 0 && (
        <div className="text-[11px] -mt-3 mb-4" style={{ color: 'var(--dim)' }}>
          * Estimasi berat parsial — {weightIncompleteCount} transaksi tidak memiliki data berat per
          karton lengkap.
        </div>
      )}


      
      {/* Table */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase flex items-center justify-between"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
            color: 'var(--text2)',
          }}
        >
          <span>{tab === 'detail' ? 'Detail Transaksi Masuk' : 'Ringkasan Per Produk'}</span>
          {loading && (
            <span className="text-[11px] font-normal animate-pulse" style={{ color: 'var(--dim)' }}>
              <LoadingState small />
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          {tab === 'detail' ? (
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{
                    background: 'var(--header)',
                    borderBottom: '2px solid var(--border)',
                  }}
                >
                  {detailHeaders.map((h) => (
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
                      colSpan={DETAIL_COLS}
                      className="px-3 py-8 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      {loading ? <LoadingState small /> : 'Tidak ada data untuk filter ini'}
                    </td>
                  </tr>
                ) : (
                  pagedFiltered.map((r, i) => (
                    <tr
                      key={r.id}
                      style={{
                        borderBottom: '1px solid rgba(13,48,85,.4)',
                        background: i % 2 === 1 ? 'rgba(255,255,255,.01)' : 'transparent',
                      }}
                    >
                      <td
                        className="px-3 py-2 font-mono text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {format(new Date(r.created_at), 'dd/MM/yy HH:mm', {
                          locale: id,
                        })}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] truncate"
                        style={{ color: 'var(--dim)' }}
                      >
                        {r.serial_no}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {r.sku || '—'}
                      </td>
                      <td
                        className="px-3 py-2 font-bold *:text-[11px] whitespace-nowrap"
                        title={r.product_name ?? undefined}
                      >
                        {r.product_name}
                      </td>
                      <td
                        className="px-3 py-2 font-bold text-left tabular-nums"
                        style={{ color: 'var(--accent3)' }}
                      >
                        {r.qty.toLocaleString('id')}
                      </td>
                      <td className="px-3 py-2" style={{ color: 'var(--dim)' }}>
                        {r.unit}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px]"
                        style={{ color: 'var(--accent)' }}
                      >
                        {r.address}
                      </td>
                      <td
                        className="px-3 py-2 font-sans font-semibold text-[11px]"
                        style={{ color: 'var(--dim)' }}
                      >
                        {chamberName(r.chamber_id)}
                      </td>
                      <td
                        className="px-3 py-2 max-w-[250px] truncate"
                        style={{ color: 'var(--dim)' }}
                        title={r.notes ?? undefined}
                      >
                        {r.notes || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filtered.length > 0 && (
                <tfoot>
                  <tr
                    style={{
                      borderTop: '2px solid var(--border)',
                      background: 'rgb(var(--accent-rgb) / .04)',
                    }}
                  >
                    <td
                      colSpan={4}
                      className="px-3 py-2 font-bold text-[11px] uppercase tracking-widest"
                      style={{ color: 'var(--dim)' }}
                    >
                      TOTAL ({filtered.length} transaksi)
                    </td>
                    <td
                      className="px-3 py-2 font-black text-right tabular-nums"
                      style={{ color: 'var(--accent3)' }}
                    >
                      {totalQty.toLocaleString('id')}
                    </td>
                    <td colSpan={5} />
                  </tr>
                </tfoot>
              )}
            </table>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{
                    background: 'var(--header)',
                    borderBottom: '2px solid var(--border)',
                  }}
                >
                  {['No', 'Nama Produk', 'Satuan', 'Jml Transaksi', 'Total Qty Masuk'].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-center font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                      style={{ color: 'var(--text2)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-3 py-8 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      {loading ? <LoadingState small /> : 'Tidak ada data untuk filter ini'}
                    </td>
                  </tr>
                ) : (
                  pagedSummary.map((s, i) => (
                    <tr
                      key={s.product_name}
                      style={{
                        borderBottom: '1px solid rgba(13,48,85,.4)',
                        background: i % 2 === 1 ? 'rgba(255,255,255,.01)' : 'transparent',
                      }}
                    >
                      <td
                        className="px-3 py-2 font-sans text-[11px] text-center"
                        style={{ color: 'var(--dim)' }}
                      >
                        {(page - 1) * pageSize + i + 1}
                      </td>
                      <td className="px-3 py-2 font-semibold">{s.product_name}</td>
                      <td className="px-3 py-2 text-center" style={{ color: 'var(--dim)' }}>
                        {s.unit}
                      </td>
                      <td
                        className="px-3 py-2 text-center tabular-nums"
                        style={{ color: 'var(--accent2)' }}
                      >
                        {s.tx_count}
                      </td>
                      <td
                        className="px-3 py-2 font-black tabular-nums text-center"
                        style={{ color: 'var(--accent3)' }}
                      >
                        {s.total_qty.toLocaleString('id')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {summary.length > 0 && (
                <tfoot>
                  <tr
                    style={{
                      borderTop: '2px solid var(--border)',
                      background: 'rgb(var(--accent-rgb) / .04)',
                    }}
                  >
                    <td
                      colSpan={3}
                      className="px-3 py-2 font-bold text-[11px] uppercase tracking-widest"
                      style={{ color: 'var(--dim)' }}
                    >
                      TOTAL ({summary.length} produk)
                    </td>
                    <td
                      className="px-3 py-2 font-black text-center tabular-nums"
                      style={{ color: 'var(--accent2)' }}
                    >
                      {filtered.length}
                    </td>
                    <td
                      className="px-3 py-2 font-black tabular-nums text-center"
                      style={{ color: 'var(--accent3)' }}
                    >
                      {totalQty.toLocaleString('id')}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          )}
          <Pagination
            page={page}
            pageSize={pageSize}
            total={tab === 'detail' ? filtered.length : summary.length}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      </div>
    </div>
  );
}
