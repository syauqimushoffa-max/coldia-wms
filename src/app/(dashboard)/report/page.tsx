'use client';

export const dynamic = 'force-dynamic';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { apiGet } from '@/lib/api';
import type { Transaction } from '@/types';
import { format, startOfMonth } from 'date-fns';
import { id } from 'date-fns/locale';
import { useChamber } from '@/context/ChamberContext';
import OwnerFilter from '@/components/OwnerFilter';
import ReportMenuDropdown from '@/components/ReportMenuDropdown';
import * as XLSX from 'xlsx';
import LoadingState from '@/components/LoadingState';

interface LocationItem {
  id: string;
  name: string;
}

interface OpnameSessionItem {
  id: string;
  session_code: string;
}

const TYPE_BADGE: Record<string, string> = {
  IN: 'rgba(0,255,157,.12)|rgba(0,255,157,.25)|var(--accent2)',
  OUT: 'rgba(255,92,53,.12)|rgba(255,92,53,.25)|var(--accent3)',
  MOVE: 'rgb(var(--accent-rgb) / .12)|rgb(var(--accent-rgb) / .25)|var(--accent)',
  ADJ: 'rgba(255,194,53,.12)|rgba(255,194,53,.25)|var(--warn)',
};

const TYPE_LABEL: Record<string, string> = {
  IN: 'Masuk',
  OUT: 'Keluar',
  MOVE: 'Putaway',
  ADJ: 'Adjustment',
};

// Helper format tanggal aman dari crash RangeError
function formatDateSafe(dateStr: any, formatStr: string, fallback = '—'): string {
  if (!dateStr) return fallback;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return fallback;
    return format(d, formatStr, { locale: id });
  } catch {
    return fallback;
  }
}

// Untuk transaksi ADJ: tampilkan "qty awal +/- selisih = qty baru"
// Mencoba beberapa kemungkinan nama field (sesuaikan bila nama field di schema berbeda)
function getAdjQtyDisplay(t: any): string {
  const before = t.qty_before ?? t.qtyBefore ?? t.old_qty ?? t.oldQty ?? null;
  const after =
    t.qty_after ?? t.qtyAfter ?? t.new_qty ?? t.newQty ?? (t.qty !== undefined ? t.qty : null);

  if (before === null || after === null || before === undefined || after === undefined) {
    return t.qty ?? '—';
  }

  const beforeNum = Number(before);
  const afterNum = Number(after);
  if (Number.isNaN(beforeNum) || Number.isNaN(afterNum)) {
    return t.qty ?? '—';
  }

  const diff = afterNum - beforeNum;
  const sign = diff >= 0 ? '+' : '-';
  return `${beforeNum} ${sign} ${Math.abs(diff)} = ${afterNum}`;
}

export default function ReportPage() {
  const { activeChamber, chamberLabel } = useChamber();

  const [transactions, setTx] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(false);

  // Master data untuk mapping UUID -> Nama (chamber & location) di dalam notes
  const [allChambers, setAllChambers] = useState<LocationItem[]>([]);
  const [allLocations, setAllLocations] = useState<LocationItem[]>([]);
  const [allOpnameSessions, setAllOpnameSessions] = useState<OpnameSessionItem[]>([]);

  const today = new Date();
  const firstDay = startOfMonth(today);

  const [fFrom, setFFrom] = useState(format(firstDay, 'yyyy-MM-dd'));
  const [fTo, setFTo] = useState(format(today, 'yyyy-MM-dd'));
  const [fType, setFType] = useState('all');
  const [fAddr, setFAddr] = useState('');
  const [fProd, setFProd] = useState('');
  const [fOwner, setFOwner] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [chData, locData, sessionData] = await Promise.all([
          apiGet('/api/chambers'),
          apiGet('/api/locations'),
          apiGet('/api/opname-sessions', { limit: '10000' }),
        ]);
        if (Array.isArray(chData)) setAllChambers(chData);
        if (Array.isArray(locData)) setAllLocations(locData);
        if (Array.isArray(sessionData)) setAllOpnameSessions(sessionData);
      } catch (err) {
        console.error('Gagal memuat master chamber/location untuk notes mapping', err);
      }
    })();
  }, []);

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

  const opnameSessionMap = useMemo(() => {
    const map = new Map<string, string>();
    allOpnameSessions.forEach((session) => map.set(session.id, session.session_code));
    return map;
  }, [allOpnameSessions]);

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
        if (opnameSessionMap.has(match)) {
          return opnameSessionMap.get(match)!;
        }
        return match;
      });
    },
    [chamberMap, locationMap, opnameSessionMap],
  );

  const loadReport = useCallback(async () => {
    if (!activeChamber) return;
    setLoading(true);
    try {
      const params: Record<string, string> = {
        chamber_id: activeChamber.id,
        with_category: 'true',
        limit: '50000',
      };
      if (fType !== 'all') params.type = fType;
      if (fFrom) params.date_from = fFrom;
      if (fTo) params.date_to = fTo;
      if (fProd) params.product_name_like = fProd;
      if (fAddr) params.address = fAddr.trim();
      if (fOwner) params.owner_id = fOwner;

      const data = await apiGet('/api/transactions', params);
      setTx(data || []);
    } catch (err) {
      console.error('Gagal memuat laporan:', err);
    } finally {
      setLoading(false);
    }
  }, [activeChamber, fType, fFrom, fTo, fProd, fAddr, fOwner]);

  useEffect(() => {
    if (activeChamber) {
      loadReport();
    }
  }, [activeChamber, loadReport]);

  function doPrint() {
    if (!transactions.length) {
      alert('Tidak ada data');
      return;
    }

    const rows = transactions
      .map((t, i) => {
        const cat = (t as any).category;
        const info = formatNotes(t.recipient || t.reason || (t as any).notes || t.do_number || '');
        return `<tr>
        <td>${i + 1}</td>
        <td>${formatDateSafe(t.created_at, 'd MMM yyyy HH:mm')}</td>
        <td style="font-weight:700;color:${
          t.type === 'IN'
            ? '#047857'
            : t.type === 'OUT'
              ? '#b91c1c'
              : t.type === 'ADJ'
                ? '#b45309'
                : '#1d4ed8'
        }">
          ${TYPE_LABEL[t.type] || t.type}
        </td>
        <td style="font-family:monospace">${t.serial_no || '—'}</td>
        <td style="color:${cat?.color || '#888'};font-weight:700">${cat?.name || '—'}</td>
        <td style="font-family:monospace">${t.sku || '—'}</td>
        <td>${t.product_name || '—'}</td>
        <td style="text-align:center">${t.type === 'ADJ' ? getAdjQtyDisplay(t) : (t.qty ?? '—')}</td>
        <td>${t.unit || '—'}</td>
        <td style="font-family:monospace;font-weight:700">${t.address || t.address_to || '—'}</td>
        <td style="font-size:10px;color:#666">${info}</td>
      </tr>`;
      })
      .join('');

    const win = window.open('', '_blank', 'width=900,height=600');
    if (!win) return;

    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Laporan WMS</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body  { font-family: Arial, sans-serif; font-size: 10pt; color: #111; }
  .hdr  { display:flex; justify-content:space-between; border-bottom:2px solid #111; padding-bottom:6px; margin-bottom:8px; }
  .hdr h1 { font-size:14pt; font-weight:900; margin:0; }
  .hdr p  { font-size:8pt; color:#555; margin:2px 0 0; }
  .meta   { text-align:right; font-size:8pt; color:#555; }
  table   { width:100%; border-collapse:collapse; }
  th      { background:#f0f0f0; padding:5px 7px; text-align:left; font-size:8pt; border-bottom:2px solid #999; white-space:nowrap; }
  td      { padding:4px 7px; border-bottom:1px solid #ddd; font-size:9pt; }
  .foot   { margin-top:8mm; font-size:7pt; color:#888; border-top:1px solid #ccc; padding-top:3px; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>LAPORAN TRANSAKSI GUDANG</h1>
    <p>${chamberLabel} — Warehouse Management System</p>
  </div>
  <div class="meta">
    <div>Periode: ${fFrom ? formatDateSafe(fFrom, 'd MMM yyyy', 'Semua') : 'Semua'} — ${fTo ? formatDateSafe(fTo, 'd MMM yyyy', 'Semua') : 'Semua'}</div>
    <div>Dicetak: ${formatDateSafe(new Date(), 'd MMM yyyy HH:mm')}</div>
    <div>Total: ${transactions.length} transaksi</div>
  </div>
</div>
<table>
  <thead><tr>
    <th>#</th><th>Waktu</th><th>Jenis</th><th>Serial No</th>
    <th>SKU</th><th>Produk</th><th>Qty</th><th>Satuan</th>
    <th>Alamat</th><th>Info</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>
<div class="foot">Cold Storage WMS — Laporan otomatis · ${chamberLabel}</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  function exportExcel() {
    if (!transactions.length) {
      alert('Tidak ada data');
      return;
    }

    const rows = transactions.map((t, idx) => {
      const cat = (t as any).category;
      return {
        No: idx + 1,
        Waktu: formatDateSafe(t.created_at, 'dd/MM/yyyy HH:mm'),
        Jenis: TYPE_LABEL[t.type] || t.type,
        'Serial No': t.serial_no || '—',
        Pemilik: t.owner_code || '—',
        SKU: t.sku || '—',
        Produk: t.product_name || '—',
        Qty: t.type === 'ADJ' ? getAdjQtyDisplay(t) : (t.qty ?? '—'),
        Satuan: t.unit || '—',
        Alamat: t.address || t.address_to || '—',
        Penerima: t.recipient || '—',
        'No. DO': t.do_number || '—',
        Alasan: t.reason || '—',
        Catatan: formatNotes((t as any).notes) || '—',
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);

    // Menghitung lebar kolom secara aman tanpa Stack Overflow
    const keys = Object.keys(rows[0] || {});
    ws['!cols'] = keys.map((k) => {
      const maxLen = rows.reduce(
        (max, r) => Math.max(max, String((r as any)[k] ?? '').length),
        k.length,
      );
      return { wch: maxLen + 2 };
    });

    const infoRows = [
      { Key: 'Chamber', Value: chamberLabel },
      { Key: 'Periode Dari', Value: fFrom || 'Semua' },
      { Key: 'Periode Sampai', Value: fTo || 'Semua' },
      {
        Key: 'Filter Jenis',
        Value: fType === 'all' ? 'Semua' : TYPE_LABEL[fType] || fType,
      },
      { Key: 'Filter Alamat', Value: fAddr || 'Semua' },
      { Key: 'Total Transaksi', Value: transactions.length },
      {
        Key: 'Diekspor',
        Value: formatDateSafe(new Date(), 'd MMM yyyy HH:mm'),
      },
    ];
    const wsInfo = XLSX.utils.json_to_sheet(infoRows);
    wsInfo['!cols'] = [{ wch: 20 }, { wch: 30 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Transaksi');
    XLSX.utils.book_append_sheet(wb, wsInfo, 'Info');

    XLSX.writeFile(
      wb,
      `laporan_${activeChamber?.code || 'all'}_${formatDateSafe(new Date(), 'yyyyMMdd_HHmm')}.xlsx`,
    );
  }

  if (!activeChamber)
    return (
      <LoadingState />
    );

  return (
    <div>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Laporan{' '}
            <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
              / Reports
            </span>
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {chamberLabel}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div
        className="rounded-lg overflow-hidden mb-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="p-3 flex flex-wrap items-end gap-2">
          <div className="contents">
            {[
              {
                label: 'Dari Tanggal',
                w: 'w-[150px]',
                el: (
                  <input
                    type="date"
                    value={fFrom}
                    onChange={(e) => setFFrom(e.target.value)}
                    className="form-input w-full date-white"
                  />
                ),
              },
              {
                label: 'Sampai Tanggal',
                w: 'w-[150px]',
                el: (
                  <input
                    type="date"
                    value={fTo}
                    onChange={(e) => setFTo(e.target.value)}
                    className="form-input w-full date-white"
                  />
                ),
              },
              {
                label: 'Pemilik',
                w: 'w-[170px]',
                el: <OwnerFilter bare value={fOwner} onChange={setFOwner} />,
              },
              {
                label: 'Jenis',
                w: 'w-[160px]',
                el: (
                  <select
                    value={fType}
                    onChange={(e) => setFType(e.target.value)}
                    className="form-input w-full"
                  >
                    <option value="all">Semua</option>
                    {Object.entries(TYPE_LABEL).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                ),
              },
              {
                label: 'Alamat',
                w: 'w-[200px]',
                el: (
                  <input
                    value={fAddr}
                    onChange={(e) => setFAddr(e.target.value)}
                    placeholder="Contoh: BKS.C2.A2.B1"
                    className="form-input w-full font-sans"
                    title="Filter alamat harus lengkap dan huruf kapital, contoh: BKS.C2.A2.B1"
                  />
                ),
              },
              {
                label: 'Produk',
                w: 'flex-1 min-w-[180px]',
                el: (
                  <input
                    value={fProd}
                    onChange={(e) => setFProd(e.target.value)}
                    placeholder="Semua produk..."
                    className="form-input w-full"
                  />
                ),
              },
            ].map((f) => (
              <div key={f.label} className={f.w}>
                <label
                  className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  {f.label}
                </label>
                {f.el}
              </div>
            ))}
          </div>
          <div className="flex gap-2 ml-auto">
            <button
              onClick={loadReport}
              className="px-3 py-1.5 rounded text-xs font-semibold"
              style={{
                border: '1px solid var(--border)',
                color: 'var(--dim)',
              }}
            >
              🔍 Tampilkan
            </button>
            <ReportMenuDropdown
              onPrint={doPrint}
              onExportExcel={exportExcel}
              printLabel="Print Laporan"
            />
          </div>
        </div>
      </div>

      {/* Results */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-3"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Hasil Laporan
          </span>
          <span className="font-sans text-[11px]" style={{ color: 'var(--text2)' }}>
            {transactions.length} transaksi
          </span>
        </div>
        {loading ? (
          <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
            <LoadingState small />
          </div>
        ) : (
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
                    'Waktu',
                    'Jenis',
                    'Serial No',
                    'SKU',
                    'Produk',
                    'Qty',
                    'Satuan',
                    'Alamat',
                    'Info',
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
                {transactions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-3 py-8 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      Tidak ada data sesuai filter
                    </td>
                  </tr>
                ) : (
                  transactions.map((t) => {
                    const [bg, br, tc] = (TYPE_BADGE[t.type] || '').split('|');
                    const cat = (t as any).category;
                    const infoTitle = [
                      t.recipient,
                      t.reason,
                      formatNotes((t as any).notes),
                      t.do_number,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    const infoText = formatNotes(
                      t.recipient || t.reason || (t as any).notes || t.do_number || '',
                    );
                    return (
                      <tr key={t.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                        <td
                          className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--dim)' }}
                        >
                          {formatDateSafe(t.created_at, 'dd/MM/yy HH:mm')}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px] font-light font-sans"
                            style={{
                              background: bg,
                              border: `1px solid ${br}`,
                              color: tc,
                            }}
                          >
                            {t.type}
                          </span>
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--dim)' }}
                        >
                          {t.serial_no || '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--dim)' }}
                        >
                          {t.sku || '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-bold text-[11px] whitespace-nowrap"
                          title={t.product_name ?? undefined}
                        >
                          {t.product_name || '—'}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {t.type === 'ADJ' ? getAdjQtyDisplay(t) : (t.qty ?? '—')}
                        </td>
                        <td className="px-3 py-2 font-sans font-normal text-[11px] whitespace-nowrap">
                          {t.unit || '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans font-semibold text-[11px]"
                          style={{ color: 'var(--accent)' }}
                        >
                          {t.address || t.address_to || '—'}
                        </td>
                        <td
                          className="px-3 py-2 max-w-[250px] truncate"
                          style={{ color: 'var(--dim)' }}
                          title={infoTitle || undefined}
                        >
                          {infoText}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
