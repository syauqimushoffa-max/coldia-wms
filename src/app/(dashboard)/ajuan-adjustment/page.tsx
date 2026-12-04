'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import { format, parseISO } from 'date-fns';
import { id } from 'date-fns/locale';
import LoadingState from '@/components/LoadingState';
import Pagination from '@/components/Pagination';
import ReportMenuDropdown from '@/components/ReportMenuDropdown';

type AjuanRow = {
  id: string;
  inventory_id: string | null;
  serial_no: string | null;
  sku: string | null;
  product_name: string | null;
  unit: string | null;
  qty_before: number | null;
  qty_after: number | null;
  exp_date: string | null;
  exp_date_old: string | null;
  address: string | null;
  chamber_id: string | null;
  warehouse: string | null;
  adj_type: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string | null;
  status: 'pending_approval' | 'approved' | 'rejected' | 'cancelled';
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_notes: string | null;
  owner_id: string | null;
  owner_code: string | null;
  owner_name: string | null;
  creator_name: string | null;
  creator_email: string | null;
  reviewer_name: string | null;
  reviewer_email: string | null;
};

const statusLabel: Record<string, string> = {
  all: 'Semua',
  pending_approval: 'Menunggu Persetujuan',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  cancelled: 'Dibatalkan',
};

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export default function AjuanAdjustmentPage() {
  const { data: session } = useSession();
  const { userRole, activeLocation } = useChamber();
  const [rows, setRows] = useState<AjuanRow[]>([]);
  const [loading, setLoading] = useState(true);
  // null = daftar chamber lokasi belum dimuat; '' = lokasi tanpa chamber.
  const [chamberIdsKey, setChamberIdsKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled'
  >('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const isAdmin = userRole === 'admin';
  const isSuperadmin = userRole === 'superadmin';
  const isSupervisorOrAdmin = userRole === 'supervisor' || isSuperadmin;

  useEffect(() => {
    if (isSuperadmin) return;
    if (!activeLocation) {
      setChamberIdsKey(null);
      return;
    }
    let cancelled = false;
    apiGet<any[]>('/api/chambers', { location_id: activeLocation.id })
      .then((data) => {
        if (!cancelled) setChamberIdsKey((data || []).map((c) => c.id).join(','));
      })
      .catch(() => {
        if (!cancelled) setChamberIdsKey('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeLocation, isSuperadmin]);

  const loadRows = useCallback(async () => {
    if (!isSuperadmin && chamberIdsKey === null) return;
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (!isSuperadmin) {
        if (!chamberIdsKey) {
          setRows([]);
          return;
        }
        params.chamber_ids = chamberIdsKey;
      }
      // Admin hanya melihat ajuan milik sendiri; supervisor/superadmin melihat semua.
      if (isAdmin) params.mine = 'true';
      if (statusFilter !== 'all') params.status = statusFilter;
      const data = await apiGet<AjuanRow[]>('/api/adjustment-approvals', params);
      setRows(data || []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, isAdmin, chamberIdsKey, isSuperadmin]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  const pendingCount = rows.filter((r) => r.status === 'pending_approval').length;

  // Daftar diurutkan dari pengajuan terbaru.
  const sorted = useMemo(
    () => [...rows].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sorted.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (!q) return true;
      return [
        row.serial_no,
        row.product_name,
        row.sku,
        row.address,
        row.adj_type,
        row.creator_name,
        row.creator_email,
        row.reviewer_name,
        row.reviewer_email,
        row.review_notes,
        row.notes,
        statusLabel[row.status],
      ].some((value) => (value ?? '').toLowerCase().includes(q));
    });
  }, [sorted, statusFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, search, chamberIdsKey]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const printList = useCallback(() => {
    if (!filtered.length) {
      alert('Tidak ada data');
      return;
    }
    const body = filtered
      .map((r, i) => {
        const diff = (r.qty_after ?? 0) - (r.qty_before ?? 0);
        const time = r.created_at
          ? format(parseISO(r.created_at), 'd MMM yy HH:mm', { locale: id })
          : '';
        return `<tr>
          <td>${i + 1}</td>
          <td style="font-family:monospace;font-size:9pt">${escapeHtml(time)}</td>
          <td style="font-family:monospace;font-size:9pt">${escapeHtml(r.serial_no || '')}</td>
          <td>${escapeHtml(r.product_name || '')}</td>
          <td>${escapeHtml(r.sku || '')}</td>
          <td>${escapeHtml(r.address || '')}</td>
          <td style="text-align:center">${r.qty_before ?? ''}</td>
          <td style="text-align:center">${r.qty_after ?? ''}</td>
          <td style="text-align:center;font-weight:700">${diff > 0 ? '+' : ''}${diff}</td>
          <td>${escapeHtml(r.adj_type || '')}</td>
          <td>${escapeHtml(statusLabel[r.status] || '')}</td>
          <td>${escapeHtml(r.creator_name || r.creator_email || '')}</td>
          <td>${escapeHtml(r.reviewer_name || r.reviewer_email || '')}</td>
          <td>${escapeHtml(r.review_notes || '')}</td>
        </tr>`;
      })
      .join('');

    const win = window.open('', '_blank', 'width=1150,height=700');
    if (!win) {
      alert('Popup diblokir browser. Izinkan popup untuk mencetak.');
      return;
    }
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>List Adjustment</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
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
  <div><h1>LIST ADJUSTMENT</h1><div>Pengajuan Koreksi Stok</div></div>
  <div class="meta">
    <div>Status: ${escapeHtml(statusLabel[statusFilter])}</div>
    <div>Total: ${filtered.length} data</div>
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>
<table><thead><tr>
  <th>#</th><th>Waktu</th><th>Serial No</th><th>Produk</th><th>SKU</th><th>Alamat</th>
  <th>Qty Sblm</th><th>Qty Stlh</th><th>Selisih</th><th>Jenis</th><th>Status</th>
  <th>Diajukan</th><th>Disetujui</th><th>Catatan Review</th>
</tr></thead><tbody>${body}</tbody></table>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 300);
  }, [filtered, statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          List Adjustment{' '}
          <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
            / Pengajuan Koreksi Stok
          </span>
        </h1>
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (
            <div
              className="px-2 py-1 rounded-md text-xs font-semibold"
              style={{
                background: 'rgba(255,194,53,.12)',
                border: '1px solid var(--accent)',
                color: 'var(--accent)',
              }}
            >
              {pendingCount} menunggu persetujuan supervisor
            </div>
          )}
          <ReportMenuDropdown onPrint={printList} printLabel="Cetak Daftar" />
        </div>
      </div>

      <div className="flex gap-2 mb-4 flex-wrap items-center">
        {['all', 'pending_approval', 'approved', 'rejected', 'cancelled'].map((key) => (
          <button
            key={key}
            onClick={() => setStatusFilter(key as any)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              statusFilter === key
                ? 'bg-[var(--accent)] text-[color:var(--on-accent)]'
                : 'bg-white/5 border border-white/10 text-slate-600/60 hover:bg-white/10'
            }`}
          >
            {statusLabel[key]}
          </button>
        ))}
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari serial / produk / SKU / alamat / pembuat..."
          className="form-input text-xs py-1.5 ml-auto"
          style={{ width: 280 }}
          aria-label="Cari daftar adjustment"
        />
      </div>

      {loading ? (
        <LoadingState small />
      ) : (
        <div
          className="rounded-lg overflow-hidden"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr
                  style={{ background: 'var(--header)', borderBottom: '2px solid var(--border)' }}
                >
                  {[
                    'Waktu',
                    'Serial No',
                    'Produk',
                    'SKU',
                    'Alamat',
                    'Qty Sblm',
                    'Qty Stlh',
                    'Selisih',
                    'Jenis',
                    'Status',
                    'Diajukan',
                    'Disetujui',
                    'Catatan Review',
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
                {paged.length === 0 ? (
                  <tr>
                    <td
                      colSpan={13}
                      className="px-3 py-6 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      Tidak ada data
                    </td>
                  </tr>
                ) : (
                  paged.map((row) => {
                    const diff = (row.qty_after ?? 0) - (row.qty_before ?? 0);
                    return (
                      <tr key={row.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                        <td
                          className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--dim)' }}
                        >
                          {row.created_at
                            ? format(parseISO(row.created_at), 'dd/MM/yy HH:mm', { locale: id })
                            : '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px] truncate"
                          style={{ color: 'var(--dim)' }}
                        >
                          {row.serial_no ?? '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px] truncate"
                          title={row.product_name ?? undefined}
                        >
                          {row.product_name ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-sans text-[11px]">{row.sku ?? '—'}</td>
                        <td
                          className="px-3 py-2 font-sans font-semibold text-[11px]"
                          style={{ color: 'var(--accent)' }}
                        >
                          {row.address ?? '—'}
                        </td>
                        <td className="px-3 py-2 font-sans text-[11px]">{row.qty_before ?? '—'}</td>
                        <td className="px-3 py-2 font-sans text-[11px]">{row.qty_after ?? '—'}</td>
                        <td
                          className="px-3 py-2 font-sans text-[11px]"
                          style={{ color: diff >= 0 ? 'var(--accent)' : 'var(--accent2)' }}
                        >
                          {diff > 0 ? '+' : ''}
                          {diff}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                            style={{
                              background: 'var(--panel2)',
                              border: 'var(--border)',
                              color: 'var(--accent)',
                            }}
                          >
                            {row.adj_type ?? '—'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap">
                            {statusLabel[row.status]}
                          </span>
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px] truncate"
                          style={{ color: 'var(--dim)' }}
                        >
                          {row.creator_name ?? row.creator_email ?? '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px] truncate"
                          style={{ color: 'var(--dim)' }}
                        >
                          {row.reviewer_name ?? row.reviewer_email ?? '—'}
                        </td>
                        <td
                          className="px-3 py-2 font-sans text-[11px] truncate"
                          style={{ color: 'var(--dim)' }}
                          title={row.review_notes ?? undefined}
                        >
                          {row.review_notes ?? '—'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={page}
            pageSize={pageSize}
            total={filtered.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />

          {pendingCount === 0 && statusFilter === 'pending_approval' && (
            <div className="p-6 text-center" style={{ color: 'var(--dim)' }}>
              Tidak ada ajuan adjustment yang menunggu persetujuan.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
