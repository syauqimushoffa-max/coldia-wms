'use client';
export const dynamic = 'force-dynamic';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { apiGet } from '@/lib/api';
import { format, startOfMonth } from 'date-fns';
import { id } from 'date-fns/locale';
import { useLocation } from '@/context/ChamberContext';
import * as XLSX from 'xlsx';
import Pagination from '@/components/Pagination';
import ReportMenuDropdown from '@/components/ReportMenuDropdown';
import OwnerFilter from '@/components/OwnerFilter';
import FilterField from '@/components/FilterField';
import LoadingState from '@/components/LoadingState';

interface PutawayRecord {
  id: string;
  created_at: string;
  serial_no: string | null;
  product_name: string | null;
  sku: string | null;
  qty: number;
  unit: string | null;
  address_from: string | null;
  address_to: string | null;
  address: string | null;
  chamber_id: string | null;
  warehouse: string;
  owner_code?: string | null;
  reason: string | null;
  notes: string | null;
}

interface Chamber {
  id: string;
  name: string;
  location_id: string;
}

export default function RiwayatPutawayPage() {
  const { activeLocation } = useLocation();

  const today = new Date();
  const firstDay = startOfMonth(today);
  const [dateFrom, setDateFrom] = useState(format(firstDay, 'yyyy-MM-dd'));
  const [dateTo, setDateTo] = useState(format(today, 'yyyy-MM-dd'));
  const [productFilter, setProductFilter] = useState('');
  const [chamberFilter, setChamberFilter] = useState<string>('all');
  const [ownerFilter, setOwnerFilter] = useState('');

  const [records, setRecords] = useState<PutawayRecord[]>([]);
  const [chambers, setChambers] = useState<Chamber[]>([]);
  const [loading, setLoading] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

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
        type: 'MOVE',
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
    return records.filter((r) => {
      const matchProduct = productFilter
        ? (r.product_name || '').toLowerCase().includes(productFilter.toLowerCase()) ||
          (r.sku || '').toLowerCase().includes(productFilter.toLowerCase()) ||
          (r.serial_no || '').toLowerCase().includes(productFilter.toLowerCase())
        : true;
      return matchProduct;
    });
  }, [records, productFilter]);

  useEffect(() => {
    setPage(1);
  }, [dateFrom, dateTo, productFilter, chamberFilter, ownerFilter]);

  const pagedFiltered = filtered.slice((page - 1) * pageSize, page * pageSize);

  const totalQty = useMemo(() => filtered.reduce((s, r) => s + (r.qty || 0), 0), [filtered]);
  const productVariety = useMemo(
    () => new Set(filtered.map((r) => (r.sku || r.product_name || '').toLowerCase())).size,
    [filtered],
  );

  const chamberName = (cid: string | null) => chambers.find((c) => c.id === cid)?.name || '—';

  const exportExcel = useCallback(() => {
    if (!filtered.length) {
      alert('Tidak ada data');
      return;
    }
    const dateLabel = `${dateFrom}_${dateTo}`;
    const rows = filtered.map((r) => ({
      Waktu: format(new Date(r.created_at), 'dd/MM/yy HH:mm', { locale: id }),
      'Serial No': r.serial_no || '',
      SKU: r.sku || '',
      Produk: r.product_name || '',
      Qty: r.qty,
      Satuan: r.unit || '',
      Dari: r.address_from || '',
      Ke: r.address_to || r.address || '',
      Chamber: chamberName(r.chamber_id),
      Pemilik: r.owner_code || '—',
      Alasan: r.reason || '',
    }));
    rows.push({
      Waktu: `TOTAL (${filtered.length} transaksi)`,
      'Serial No': '',
      SKU: '',
      Produk: '',
      Qty: totalQty,
      Satuan: '',
      Dari: '',
      Ke: '',
      Chamber: '',
      Pemilik: '',
      Alasan: '',
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Riwayat Putaway');
    XLSX.writeFile(wb, `Riwayat_Putaway_${dateLabel}.xlsx`);
  }, [filtered, dateFrom, dateTo, totalQty, chambers]);

  const printReport = useCallback(() => {
    if (!filtered.length) {
      alert('Tidak ada data');
      return;
    }
    const rows = filtered
      .map(
        (r, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td style="font-family:monospace;font-size:9pt">${format(new Date(r.created_at), 'd MMM yy HH:mm', { locale: id })}</td>
        <td style="font-family:monospace;font-size:9pt">${r.serial_no || '—'}</td>
        <td style="font-family:monospace;font-size:9pt">${r.sku || '—'}</td>
        <td>${r.product_name || ''}</td>
        <td style="text-align:center;font-weight:700">${r.qty}</td>
        <td>${r.unit || ''}</td>
        <td style="font-family:monospace">${r.address_from || '—'}</td>
        <td style="font-family:monospace">${r.address_to || r.address || '—'}</td>
        <td>${chamberName(r.chamber_id)}</td>
        <td>${r.reason || '—'}</td>
      </tr>`,
      )
      .join('');

    const win = window.open('', '_blank', 'width=1100,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Riwayat Putaway — ${dateFrom} s/d ${dateTo}</title>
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
    <h1>RIWAYAT PUTAWAY</h1>
    <p>${activeLocation?.name || ''} — Warehouse Management System</p>
  </div>
  <div class="meta">
    <div>Periode: <strong>${dateFrom} s/d ${dateTo}</strong></div>
    <div>Total Transaksi: <strong>${filtered.length}</strong></div>
    <div>Total Qty: <strong>${totalQty}</strong></div>
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>
<table>
  <thead><tr>
    <th>#</th><th>Waktu</th><th>Serial No</th><th>SKU</th><th>Produk</th>
    <th>Qty</th><th>Satuan</th><th>Dari</th><th>Ke</th><th>Chamber</th><th>Alasan</th>
  </tr></thead>
  <tbody>${rows}</tbody>
  <tfoot>
    <tr style="background:#f0f0f0;font-weight:700">
      <td colspan="5" style="text-align:right">TOTAL</td>
      <td style="text-align:center">${totalQty}</td>
      <td colspan="5"></td>
    </tr>
  </tfoot>
</table>
<div class="foot">
  <span>Cold Storage WMS — Riwayat Putaway · ${activeLocation?.name || ''}</span>
  <span>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</span>
</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 300);
  }, [filtered, dateFrom, dateTo, totalQty, activeLocation, chambers]);

  if (!activeLocation) return <LoadingState />;

  const headers = [
    'Waktu',
    'Serial No',
    'SKU',
    'Produk',
    'Qty',
    'Satuan',
    'Dari',
    'Ke',
    'Chamber',
    'Alasan',
  ];

  return (
    <div>
      {/* Header */}
      <div className="mb-4">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Riwayat Putaway
        </h1>
        <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
          {activeLocation.name}
        </div>
      </div>

      {/* Filter Panel */}
      <div
        className="rounded-lg overflow-hidden mb-4"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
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
          <FilterField label="Cari SKU / Produk / Serial" className="flex-1 min-w-[180px]">
            <input
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
              placeholder="Cari..."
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
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
          {[
            { label: 'Total Transaksi', value: filtered.length, color: 'var(--accent3)' },
            {
              label: 'Total Qty Dipindah',
              value: totalQty.toLocaleString('id'),
              color: 'var(--accent3)',
            },
            { label: 'Varian Produk', value: productVariety, color: 'var(--accent2)' },
          ].map((s) => (
            <div
              key={s.label}
              className="rounded-lg p-3 text-center"
              style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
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

      {/* Table */}
      <div
        className="rounded-lg overflow-hidden"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        <div
          className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase flex items-center justify-between"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
            color: 'var(--text2)',
          }}
        >
          <span>Detail Riwayat Putaway</span>
          {loading && (
            <span
              className="text-[11px] font-normal animate-pulse"
              style={{ color: 'var(--dim)' }}
            ></span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr style={{ background: 'var(--header)', borderBottom: '2px solid var(--border)' }}>
                {headers.map((h) => (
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
                    colSpan={headers.length}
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
                      {format(new Date(r.created_at), 'dd/MM/yy HH:mm', { locale: id })}
                    </td>
                    <td
                      className="px-3 py-2 font-sans text-[11px] truncate"
                      style={{ color: 'var(--dim)' }}
                    >
                      {r.serial_no || '—'}
                    </td>
                    <td className="px-3 py-2 font-sans text-[11px]" style={{ color: 'var(--dim)' }}>
                      {r.sku || '—'}
                    </td>
                    <td
                      className="px-3 py-2 font-bold *:text-[11px] whitespace-nowrap"
                      title={r.product_name || undefined}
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
                      {r.address_from || '—'}
                    </td>
                    <td
                      className="px-3 py-2 font-sans text-[11px]"
                      style={{ color: 'var(--accent3)' }}
                    >
                      {r.address_to || r.address || '—'}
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
                      title={r.reason || undefined}
                    >
                      {r.reason || '—'}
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
                    className="px-3 py-2 font-black text-left tabular-nums"
                    style={{ color: 'var(--accent3)' }}
                  >
                    {totalQty.toLocaleString('id')}
                  </td>
                  <td colSpan={5} />
                </tr>
              </tfoot>
            )}
          </table>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={filtered.length}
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
