'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPatch } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import { format, parseISO } from 'date-fns';
import { id } from 'date-fns/locale';
import LoadingState from '@/components/LoadingState';

type ApprovalRow = {
  id: string;
  inventory_id: string | null;
  serial_no: string | null;
  product_name: string | null;
  sku: string | null;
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
};

export default function AdjustmentApprovalPage() {
  const { data: session } = useSession();
  const { userRole, activeLocation } = useChamber();
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  // null = daftar chamber lokasi belum dimuat; '' = lokasi tanpa chamber.
  const [chamberIdsKey, setChamberIdsKey] = useState<string | null>(null);
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending_approval' | 'approved' | 'rejected'
  >('pending_approval');

  const isSupervisorOrAdmin = userRole === 'supervisor' || userRole === 'superadmin';
  const isSuperadmin = userRole === 'superadmin';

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
      if (statusFilter !== 'all') params.status = statusFilter;
      const data = await apiGet<ApprovalRow[]>('/api/adjustment-approvals', params);
      setRows(data || []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, chamberIdsKey, isSuperadmin]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  const canApprove = userRole === 'supervisor' || userRole === 'superadmin';

  const pendingCount = rows.filter((r) => r.status === 'pending_approval').length;

  const handleApprove = async (row: ApprovalRow) => {
    if (!canApprove) return;
    setSaving((prev) => ({ ...prev, [row.id]: true }));
    try {
      await apiPatch('/api/adjustment-approvals', {
        id: row.id,
        status: 'approved',
        reviewNotes: 'Disetujui oleh supervisor',
      });
      await loadRows();
    } catch (err: any) {
      alert('Gagal menyetujui adjustment: ' + (err?.message || String(err)));
    } finally {
      setSaving((prev) => {
        const { [row.id]: _, ...rest } = prev;
        return rest;
      });
    }
  };

  const handleReject = async (row: ApprovalRow) => {
    if (!canApprove) return;
    const reason = prompt('Alasan penolakan:');
    if (reason === null) return;
    setSaving((prev) => ({ ...prev, [row.id]: true }));
    try {
      await apiPatch('/api/adjustment-approvals', {
        id: row.id,
        status: 'rejected',
        reviewNotes: reason,
      });
      await loadRows();
    } catch (err: any) {
      alert('Gagal menolak adjustment: ' + (err?.message || String(err)));
    } finally {
      setSaving((prev) => {
        const { [row.id]: _, ...rest } = prev;
        return rest;
      });
    }
  };

  const filtered = rows.filter((r) => {
    if (statusFilter === 'all') return true;
    return r.status === statusFilter;
  });

  const statusLabel: Record<string, string> = {
    all: 'Semua',
    pending_approval: 'Menunggu Persetujuan',
    approved: 'Disetujui',
    rejected: 'Ditolak',
    cancelled: 'Dibatalkan',
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <h1
          className="font-cond font-black text-xl tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Approval Adjustment
          <span className="font-light text-base" style={{ color: 'var(--dim)' }}>
            / Persetujuan Koreksi Stok
          </span>
        </h1>
        <div
          className="px-2 py-1 rounded-md text-xs font-semibold"
          style={{
            background: 'rgba(255,194,53,.12)',
            border: '1px solid var(--warn)',
            color: 'var(--warn)',
          }}
        >
          {pendingCount} menunggu persetujuan
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        {['all', 'pending_approval', 'approved', 'rejected'].map((key) => (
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
                    'Notes',
                    'Status',
                    'Dibuat Oleh',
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
                      colSpan={13}
                      className="px-3 py-6 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      Tidak ada data
                    </td>
                  </tr>
                ) : (
                  filtered.map((row) => {
                    const diff = (row.qty_after ?? 0) - (row.qty_before ?? 0);
                    const isPending = row.status === 'pending_approval';
                    const isActionDisabled = saving[row.id] || !isPending;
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
                        <td
                          className="px-3 py-2 font-sans text-[11px] truncate"
                          title={row.notes ?? undefined}
                        >
                          {row.notes ?? '—'}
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
                        <td className="px-3 py-2">
                          <div className="flex gap-1">
                            {isPending && canApprove ? (
                              <>
                                <button
                                  onClick={() => handleApprove(row)}
                                  disabled={isActionDisabled}
                                  className="px-2 py-1 rounded text-[10px] font-bold transition-colors disabled:opacity-50"
                                  style={{
                                    background: 'rgba(52,211,153,.15)',
                                    border: '1px solid var(--accent2)',
                                    color: 'var(--accent2)',
                                  }}
                                >
                                  Setujui
                                </button>
                                <button
                                  onClick={() => handleReject(row)}
                                  disabled={isActionDisabled}
                                  className="px-2 py-1 rounded text-[10px] font-bold transition-colors disabled:opacity-50"
                                  style={{
                                    background: 'rgba(248,113,113,.15)',
                                    border: '1px solid var(--accent3)',
                                    color: 'var(--accent3)',
                                  }}
                                >
                                  Tolak
                                </button>
                              </>
                            ) : (
                              <span
                                className="px-2 py-1 rounded text-[10px]"
                                style={{ background: 'var(--panel2)', color: 'var(--dim)' }}
                              >
                                {isPending ? '—' : 'Selesai'}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {pendingCount === 0 && statusFilter === 'pending_approval' && (
            <div className="p-6 text-center" style={{ color: 'var(--dim)' }}>
              Tidak ada permintaan adjustment yang menunggu persetujuan.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
