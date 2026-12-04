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

interface OutboundRecord {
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
  notes: string | null;
}

function getTransferToken(notes: string | null | undefined): string {
  return notes?.match(/Token:\s*([^|\s]+)/i)?.[1] || '';
}

type OutType = 'transfer' | 'sales' | 'other';

const OUT_TYPE_META: Record<OutType, { label: string; color: string }> = {
  transfer: { label: 'Pindah Gudang', color: 'var(--accent2)' },
  sales: { label: 'Penjualan / Job Order', color: 'var(--accent3)' },
  other: { label: 'Lainnya', color: 'var(--dim)' },
};

// Jenis pengeluaran diturunkan dari data yang ada:
// - Pindah Gudang : notes ditulis oleh /api/warehouse-transfers/confirm-out
//   ("No. transfer <kode> | Transfer ke … | Token: <token>")
// - Penjualan/Job Order : transaksi punya do_number (eksekusi DO / edit DO)
// - Lainnya : sisanya (mis. manual outbound tanpa No. DO)
function getOutType(r: Pick<OutboundRecord, 'notes' | 'do_number'>): OutType {
  const notes = r.notes || '';
  if (/No\.\s*transfer\s+\S+/i.test(notes) || /Token:\s*\S+/i.test(notes)) return 'transfer';
  if (r.do_number) return 'sales';
  return 'other';
}

function getTransferNumber(
  notes: string | null | undefined,
  transferNumberByToken: Map<string, string>,
): string {
  const explicitNumber = notes?.match(/No\. transfer\s+([^|\s]+)/i)?.[1];
  if (explicitNumber) return explicitNumber;
  const token = getTransferToken(notes);
  return token ? transferNumberByToken.get(token.toUpperCase()) || '' : '';
}

function matchesFlexibleSearch(value: string, query: string): boolean {
  const normalizedValue = value.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const queryParts = query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return queryParts.every((part) => normalizedValue.includes(part));
}

interface Chamber {
  id: string;
  name: string;
  location_id: string;
}

interface LocationItem {
  id: string;
  name: string;
}

interface TransferItem {
  transfer_code: string;
  token: string | null;
}

interface ProductSummary {
  product_name: string;
  sku: string | null;
  unit: string;
  total_qty: number;
  tx_count: number;
}

export default function OutboundReportPage() {
  const { activeLocation } = useLocation();

  const today = new Date();
  const firstDay = startOfMonth(today);
  const [dateFrom, setDateFrom] = useState(format(firstDay, 'yyyy-MM-dd'));
  const [dateTo, setDateTo] = useState(format(today, 'yyyy-MM-dd'));
  const [search, setSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [chamberFilter, setChamberFilter] = useState<string>('all');

  const [showStats, setShowStats] = useState(false);

  const [records, setRecords] = useState<OutboundRecord[]>([]);
  const [chambers, setChambers] = useState<Chamber[]>([]);
  const [allChambers, setAllChambers] = useState<Chamber[]>([]);
  const [allLocations, setAllLocations] = useState<LocationItem[]>([]);
  const [transferNumberByToken, setTransferNumberByToken] = useState<Map<string, string>>(
    new Map(),
  );
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'detail' | 'summary'>('detail');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Load master data chamber & location untuk resolusi UUID pada catatan (notes)
  useEffect(() => {
    (async () => {
      try {
        const [chData, locData, transferData] = await Promise.all([
          apiGet('/api/chambers'),
          apiGet('/api/locations'),
          apiGet('/api/warehouse-transfers', {
            location_id: activeLocation?.id || '',
            limit: '10000',
          }),
        ]);
        if (Array.isArray(chData)) setAllChambers(chData);
        if (Array.isArray(locData)) setAllLocations(locData);
        if (Array.isArray(transferData)) {
          const transferMap = new Map<string, string>();
          for (const transfer of transferData as TransferItem[]) {
            if (transfer.token && transfer.transfer_code) {
              transferMap.set(transfer.token.toUpperCase(), transfer.transfer_code);
            }
          }
          setTransferNumberByToken(transferMap);
        }
      } catch (err) {
        console.error('Gagal memuat master chamber/location untuk notes mapping', err);
      }
    })();
  }, [activeLocation]);

  // Map UUID -> Nama Chamber & Location
  const chamberMap = useMemo(() => {
    const map = new Map<string, string>();
    allChambers.forEach((c) => map.set(c.id, c.name));
    return map;
  }, [allChambers]);

  const locationMap = useMemo(() => {
    const map = new Map<string, string>();
    allLocations.forEach((l) => map.set(l.id, l.name));
    return map;
  }, [allLocations]);

  // Fungsi untuk mengganti UUID di dalam teks catatan menjadi Nama Chamber/Lokasi
  const formatNotes = useCallback(
    (notes: string | null | undefined): string => {
      if (!notes) return '';
      const uuidRegex =
        /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
      return notes.replace(uuidRegex, (match) => {
        if (chamberMap.has(match)) {
          return chamberMap.get(match)!;
        }
        if (locationMap.has(match)) {
          return locationMap.get(match)!;
        }
        return match;
      });
    },
    [chamberMap, locationMap],
  );

  // Peta berat_per_carton per SKU, dipakai untuk estimasi total berat kirim.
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

  // Load chamber milik lokasi aktif untuk filter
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
        type: 'OUT',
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
    const q = search.trim();
    return records.filter((r) => {
      if (!q) return true;
      const productHit =
        r.product_name.toLowerCase().includes(q.toLowerCase()) ||
        (r.sku || '').toLowerCase().includes(q.toLowerCase()) ||
        (r.serial_no || '').toLowerCase().includes(q.toLowerCase());
      const reference = getTransferNumber(r.notes, transferNumberByToken);
      const searchableText = [r.do_number, reference, r.notes].filter(Boolean).join(' ');
      return productHit || matchesFlexibleSearch(searchableText, q);
    });
  }, [records, search, transferNumberByToken]);

  useEffect(() => {
    setPage(1);
  }, [dateFrom, dateTo, search, chamberFilter, ownerFilter, tab]);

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

  const recordWeightKg = useCallback(
    (record: OutboundRecord) =>
      estimateRowsWeightKg(
        [{ qty: record.qty, unit: record.unit, sku: record.sku }],
        beratPerCartonBySku,
      ).totalKg,
    [beratPerCartonBySku],
  );

  const chamberName = (cid: string) => chambers.find((c) => c.id === cid)?.name || '—';

  const exportExcel = useCallback(() => {
    const dateLabel = `${dateFrom}_${dateTo}`;
    const locationName = activeLocation?.name || 'WMS';
    const wb = XLSX.utils.book_new();

    if (tab === 'detail') {
      const rows = filtered.map((r, i) => ({
        No: i + 1,
        Waktu: r.created_at,
        'Serial No': r.serial_no,
        Pemilik: r.owner_code || '—',
        Produk: r.product_name,
        SKU: r.sku || '',
        Qty: r.qty,
        Satuan: r.unit,
        Alamat: r.address,
        Chamber: chamberName(r.chamber_id),
        Tujuan: r.recipient || '',
        'No. Referensi': r.do_number || getTransferNumber(r.notes, transferNumberByToken),
        Catatan: formatNotes(r.notes) || '',
        'Tonase (kg)': recordWeightKg(r) > 0 ? Number(recordWeightKg(r).toFixed(2)) : '',
      }));

      // Baris total
      rows.push({
        No: 0,
        Pemilik: '',
        Waktu: `TOTAL (${filtered.length} transaksi)`,
        'Serial No': '',
        Produk: '',
        SKU: '',
        Qty: totalQty,
        Satuan: '',
        Alamat: '',
        Chamber: '',
        Tujuan: '',
        'No. Referensi': '',
        Catatan: '',
        'Tonase (kg)': totalWeightKg > 0 ? Number(totalWeightKg.toFixed(2)) : '',
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [
        { wch: 4 },
        { wch: 16 },
        { wch: 18 },
        { wch: 30 },
        { wch: 14 },
        { wch: 8 },
        { wch: 8 },
        { wch: 12 },
        { wch: 14 },
        { wch: 20 },
        { wch: 14 },
        { wch: 25 },
        { wch: 16 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, 'Detail Keluar');
      XLSX.writeFile(wb, `Laporan_Keluar_Detail_${locationName}_${dateLabel}.xlsx`);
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
          'Total Qty Keluar': s.total_qty,
          'Estimasi Berat (kg)': totalKg > 0 ? Number(totalKg.toFixed(2)) : '',
        };
      });

      rows.push({
        No: 0,
        'Nama Produk': `TOTAL (${summary.length} produk)`,
        Satuan: '',
        'Jml Transaksi': filtered.length,
        'Total Qty Keluar': totalQty,
        'Estimasi Berat (kg)': totalWeightKg > 0 ? Number(totalWeightKg.toFixed(2)) : '',
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [{ wch: 4 }, { wch: 35 }, { wch: 10 }, { wch: 16 }, { wch: 18 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Ringkasan Per Produk');
      XLSX.writeFile(wb, `Laporan_Keluar_Summary_${locationName}_${dateLabel}.xlsx`);
    }
  }, [
    tab,
    filtered,
    summary,
    totalQty,
    dateFrom,
    dateTo,
    activeLocation,
    beratPerCartonBySku,
    totalWeightKg,
    chamberName,
    formatNotes,
    recordWeightKg,
    transferNumberByToken,
  ]);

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
          <td>${r.recipient || '—'}</td>
          <td>${r.do_number || getTransferNumber(r.notes, transferNumberByToken) || '—'}</td>
          <td>${formatNotes(r.notes) || '—'}</td>
          <td style="text-align:right">${recordWeightKg(r) > 0 ? `${recordWeightKg(r).toLocaleString('id-ID', { maximumFractionDigits: 2 })} kg` : '—'}</td>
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
          <td style="text-align:right">${(() => {
            const { totalKg } = estimateRowsWeightKg(
              [{ qty: s.total_qty, unit: s.unit, sku: s.sku }],
              beratPerCartonBySku,
            );
            return totalKg > 0
              ? `${totalKg.toLocaleString('id-ID', { maximumFractionDigits: 2 })} kg`
              : '—';
          })()}</td>
        </tr>`,
            )
            .join('');

    const headHtml =
      tab === 'detail'
        ? `<th>#</th><th>Waktu</th><th>Serial No</th><th>SKU</th><th>Produk</th><th>Qty</th><th>Satuan</th><th>Alamat</th><th>Tujuan</th><th>No. Referensi</th><th>Catatan</th><th>Tonase (kg)</th>`
        : `<th>#</th><th>Nama Produk</th><th>Satuan</th><th>Jml Transaksi</th><th>Total Qty Keluar</th><th>Tonase (kg)</th>`;

    const win = window.open('', '_blank', 'width=1000,height=700');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Riwayat Barang Keluar — ${dateFrom} s/d ${dateTo}</title>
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
    <h1>RIWAYAT BARANG KELUAR</h1>
    <p>${activeLocation?.name ?? ''} — Warehouse Management System</p>
  </div>
  <div class="meta">
    <div>Periode: <strong>${dateFrom} s/d ${dateTo}</strong></div>
    <div>Total Transaksi: <strong>${filtered.length}</strong></div>
    <div>Total Qty: <strong>${totalQty.toLocaleString('id')}</strong></div>
    <div>Total Tonase: <strong>${totalWeightKg > 0 ? `${totalWeightKg.toLocaleString('id-ID', { maximumFractionDigits: 2 })} kg` : '—'}</strong></div>
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>
<table>
  <thead><tr>${headHtml}</tr></thead>
  <tbody>${rowsHtml}</tbody>
</table>
<div class="foot">
  <span>Cold Storage WMS — Riwayat Barang Keluar · ${activeLocation?.name ?? ''}</span>
  <span>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</span>
</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 300);
  }, [
    filtered,
    summary,
    tab,
    dateFrom,
    dateTo,
    totalQty,
    totalWeightKg,
    activeLocation,
    formatNotes,
    recordWeightKg,
    transferNumberByToken,
  ]);

  if (!activeLocation) return <LoadingState />;

  return (
    <div>
      {/* Header */}
      <div className="mb-4">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Riwayat Barang Keluar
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
              placeholder="Produk, SKU, serial, No. DO, transfer, catatan..."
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
              label: 'Total Qty Keluar',
              value: totalQty.toLocaleString('id'),
              color: 'var(--accent3)',
            },
            {
              label: 'Varian Produk',
              value: summary.length,
              color: 'var(--accent2)',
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
          * Estimasi berat parsial — {weightIncompleteCount} baris belum punya data berat_per_carton
          di Master Produk.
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
          <span>{tab === 'detail' ? 'Detail Transaksi Keluar' : 'Ringkasan Per Produk'}</span>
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
                  {[
                    'Waktu',
                    'Serial No',
                    'SKU',
                    'Produk',
                    'Qty',
                    'Satuan',
                    'Alamat',
                    'Tujuan',
                    'Jenis Pengeluaran',
                    'No. Referensi',
                    'Catatan',
                    'Tonase (kg)',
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
                      colSpan={12}
                      className="px-3 py-8 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      {loading ? <LoadingState small /> : 'Tidak ada data untuk filter ini'}
                    </td>
                  </tr>
                ) : (
                  pagedFiltered.map((r, i) => {
                    const formattedNote = formatNotes(r.notes);
                    return (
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
                          className="px-3 py-2 font-bold text-[11px] tabular-nums"
                          style={{ color: 'var(--accent3)' }}
                        >
                          {r.qty.toLocaleString('id')}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--dim)' }}
                        >
                          {r.unit}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--accent)' }}
                        >
                          {r.address}
                        </td>
                        <td className="px-3 py-2 font-sans text-[11px] whitespace-nowrap">
                          {getOutType(r) === 'transfer' ? '' : r.recipient || '—'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {(() => {
                            const meta = OUT_TYPE_META[getOutType(r)];
                            return (
                              <span
                                className="inline-block px-2 py-0.5 rounded text-[10px] font-semibold"
                                style={{
                                  color: meta.color,
                                  border: `1px solid ${meta.color}`,
                                }}
                              >
                                {meta.label}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-2 font-sans font-semibold text-[11px]">
                          {r.do_number || getTransferNumber(r.notes, transferNumberByToken) || '—'}
                        </td>
                        <td
                          className="px-3 py-2 max-w-[250px] truncate"
                          style={{ color: 'var(--dim)' }}
                          title={formattedNote || undefined}
                        >
                          {formattedNote || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-[11px]">
                          {recordWeightKg(r) > 0
                            ? `${recordWeightKg(r).toLocaleString('id-ID', { maximumFractionDigits: 2 })} kg`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })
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
                      colSpan={3}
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
                    <td colSpan={8} />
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
                  {['No', 'Nama Produk', 'Total Qty Keluar', 'Satuan', 'Jml Transaksi'].map((h) => (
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
                      colSpan={6}
                      className="px-3 py-8 text-center"
                      style={{ color: 'var(--text2)' }}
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
                        {i + 1}
                      </td>
                      <td className="px-3 py-2 font-semibold">{s.product_name}</td>
                      <td
                        className="px-3 py-2 font-black tabular-nums text-center"
                        style={{ color: 'var(--accent3)' }}
                      >
                        {s.total_qty.toLocaleString('id')}
                      </td>
                      <td className="px-3 py-2 text-center" style={{ color: 'var(--dim)' }}>
                        {s.unit}
                      </td>
                      <td
                        className="px-3 py-2 text-center tabular-nums"
                        style={{ color: 'var(--accent2)' }}
                      >
                        {s.tx_count}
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
