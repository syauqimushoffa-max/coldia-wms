'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPatch, rpc } from '@/lib/api';
import { compareAddressNatural } from '@/lib/addressSort';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import type { OpnameAdjustment } from '@/types';
import LoadingState from '@/components/LoadingState';

interface Props {
  sessionId: string;
  sessionCode: string;
  onAdjustmentApplied?: () => void;
}

const TYPE_LABEL: Record<string, string> = {
  update: 'Update Qty',
  new: 'Buat Baru',
};
const TYPE_STYLE: Record<string, { bg: string; border: string; color: string }> = {
  update: {
    bg: 'rgb(var(--accent-rgb) / .1)',
    border: 'rgb(var(--accent-rgb) / .4)',
    color: 'var(--accent)',
  },
  new: {
    bg: 'rgba(0,255,157,.1)',
    border: 'rgba(0,255,157,.4)',
    color: 'var(--accent2)',
  },
};

const STATUS_LABEL: Record<string, string> = {
  pending_approval: 'Menunggu',
  approved: 'Disetujui',
  rejected: 'Ditolak',
  skipped: 'Dilewati',
};
const STATUS_STYLE: Record<string, { bg: string; border: string; color: string }> = {
  pending_approval: {
    bg: 'rgba(255,194,53,.1)',
    border: 'rgba(255,194,53,.4)',
    color: 'var(--warn)',
  },
  approved: {
    bg: 'rgba(0,255,157,.1)',
    border: 'rgba(0,255,157,.4)',
    color: 'var(--accent2)',
  },
  rejected: {
    bg: 'rgba(255,92,53,.1)',
    border: 'rgba(255,92,53,.4)',
    color: 'var(--accent3)',
  },
  skipped: {
    bg: 'rgba(180,180,180,.1)',
    border: 'rgba(180,180,180,.4)',
    color: '#aaa',
  },
};

export default function OpnameAdjustmentPanel({
  sessionId,
  sessionCode,
  onAdjustmentApplied,
}: Props) {
  const { data: session } = useSession();
  const [adjustments, setAdjustments] = useState<OpnameAdjustment[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState<string | null>(null); // adj id yang sedang diproses
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('pending_approval');

  const loadAdjustments = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiGet('/api/opname-adjustments', {
        session_id: sessionId,
        limit: '100000',
      });
      setAdjustments(data || []);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadAdjustments();
  }, [loadAdjustments]);

  async function approveOne(adjId: string) {
    setProcessing(adjId);
    const userId = (session?.user as any)?.id;
    const adj = adjustments.find((a) => a.id === adjId);

    try {
      const { data, error } = await rpc('apply_opname_adjustment', {
        p_adj_id: adjId,
        p_user_id: userId,
      });

      if (error || !(data as any)?.ok) {
        alert('Gagal approve: ' + (error?.message || (data as any)?.error));
      } else {
        // BUG FIX: sebelumnya pakai `adj.inventory_id` dari snapshot state
        // SEBELUM approve — untuk adjustment tipe "new"/temuan, kolom itu
        // masih kosong (inventory-nya baru dibuat SAAT approve), jadi
        // kondisi ini selalu gagal dan tanggal exp aktual yang diisi user
        // di form Temuan tidak pernah ke-sync ke inventory. Sekarang pakai
        // inventory_id yang dikembalikan langsung oleh hasil approve.
        const inventoryId = (data as any)?.inventory_id ?? adj?.inventory_id;
        if (inventoryId && adj?.opname_item_id) {
          try {
            const opnameItems = await apiGet('/api/opname-items', {
              id: adj.opname_item_id,
              limit: '1',
            });
            const opnameItem = opnameItems?.[0];
            if (opnameItem?.exp_date_actual) {
              await apiPatch('/api/inventory', {
                id: inventoryId,
                exp_date: opnameItem.exp_date_actual,
                updated_at: new Date().toISOString(),
              });
            }
          } catch {}
        }
        onAdjustmentApplied?.();
      }
    } catch (err: any) {
      alert('Gagal approve: ' + err.message);
    }

    await loadAdjustments();
    setProcessing(null);
  }

  async function rejectOne(adjId: string, action: 'rejected' | 'skipped') {
    setProcessing(adjId);
    const userId = (session?.user as any)?.id;
    try {
      await apiPatch('/api/opname-adjustments', {
        id: adjId,
        status: action,
        reviewed_at: new Date().toISOString(),
        reviewed_by: userId,
      });
    } catch (err: any) {
      alert('Gagal: ' + err.message);
    }
    await loadAdjustments();
    setProcessing(null);
  }

  async function approveAll() {
    const pending = adjustments.filter((a) => a.status === 'pending_approval');
    if (pending.length === 0) return;
    if (
      !confirm(`Approve ${pending.length} adjustment sekaligus? Inventory akan langsung diupdate.`)
    )
      return;

    setBulkProcessing(true);
    const userId = (session?.user as any)?.id;

    try {
      const { data, error } = await rpc('apply_all_opname_adjustments', {
        p_session_id: sessionId,
        p_user_id: userId,
      });

      if (error) {
        alert('Gagal bulk approve: ' + error.message);
      } else {
        const result = data as any;

        // BUG FIX: sebelumnya exp_date_actual di-sync memakai daftar
        // `pending` (snapshot SEBELUM bulk approve) yang difilter
        // `a.inventory_id` — untuk adjustment tipe "new"/temuan,
        // inventory_id di snapshot itu masih kosong (baru dibuat saat
        // approve), jadi item temuan TIDAK PERNAH ikut ter-sync exp date
        // aktualnya lewat approve-all. Sekarang pakai `result.applied`
        // yang dikembalikan backend — berisi inventory_id hasil approve
        // yang sesungguhnya untuk tiap adjustment.
        const appliedList: {
          adj_id: string;
          opname_item_id: string | null;
          inventory_id: string | null;
        }[] = result?.applied || [];
        const appliedWithInv = appliedList.filter((a) => a.inventory_id && a.opname_item_id);

        if (appliedWithInv.length > 0) {
          try {
            const opnameItemIds = appliedWithInv.map((a) => a.opname_item_id as string);
            const opnameItems = await apiGet('/api/opname-items', {
              ids: opnameItemIds.join(','),
              has_exp_date_actual: 'true',
              limit: '10000',
            });

            if (opnameItems && opnameItems.length > 0) {
              for (const oi of opnameItems) {
                const matchApplied = appliedWithInv.find((a) => a.opname_item_id === oi.id);
                if (matchApplied?.inventory_id) {
                  await apiPatch('/api/inventory', {
                    id: matchApplied.inventory_id,
                    exp_date: oi.exp_date_actual,
                    updated_at: new Date().toISOString(),
                  });
                }
              }
            }
          } catch {}
        }

        alert(
          `✓ ${result?.approved} berhasil diapprove${result?.failed > 0 ? `, ${result?.failed} gagal` : ''}`,
        );
        onAdjustmentApplied?.();
      }
    } catch (err: any) {
      alert('Gagal bulk approve: ' + err.message);
    }

    await loadAdjustments();
    setBulkProcessing(false);
  }

  // ── Summary ──
  const summary = {
    pending: adjustments.filter((a) => a.status === 'pending_approval').length,
    approved: adjustments.filter((a) => a.status === 'approved').length,
    rejected: adjustments.filter((a) => a.status === 'rejected').length,
    skipped: adjustments.filter((a) => a.status === 'skipped').length,
    total: adjustments.length,
  };

  // ── Filter display ──
  const displayed = adjustments
    .filter((a) => {
      const matchStatus = filterStatus === 'all' || a.status === filterStatus;
      if (!matchStatus) return false;
      if (!search) return true;
      const q = search.toLowerCase();
      return (
        a.serial_no?.toLowerCase().includes(q) ||
        a.product_name?.toLowerCase().includes(q) ||
        a.address?.toLowerCase().includes(q) ||
        a.sku?.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => compareAddressNatural(a.address, b.address));

  if (loading) {
    return (
      <div
        className="rounded-lg p-8"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <LoadingState />
      </div>
    );
  }

  if (adjustments.length === 0) {
    return (
      <div
        className="rounded-lg p-8 text-center"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div style={{ color: 'var(--dim)', fontSize: '13px' }}>
          Tidak ada adjustment untuk sesi ini.
        </div>
        <div style={{ color: 'var(--dim)', fontSize: '11px', marginTop: '4px' }}>
          Semua item sudah sesuai atau belum ada item yang diproses.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & summary */}
      <div
        className="rounded-lg p-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <div
              className="text-xs font-bold tracking-widest uppercase mb-1"
              style={{ color: 'var(--warn)' }}
            >
              ⚠️ Draft Adjustment — Menunggu Persetujuan
            </div>
            <div className="text-xs" style={{ color: 'var(--dim)' }}>
              Sesi{' '}
              <span className="font-mono font-bold" style={{ color: 'var(--accent)' }}>
                {sessionCode}
              </span>
              {' · '}Perubahan belum diapply ke inventory sampai di-approve.
            </div>
          </div>
          {summary.pending > 0 && (
            <button
              onClick={approveAll}
              disabled={bulkProcessing}
              className="px-4 py-2 rounded-md text-sm font-bold transition-all"
              style={{
                background: 'rgba(0,255,157,.12)',
                border: '2px solid var(--accent2)',
                color: 'var(--accent2)',
                opacity: bulkProcessing ? 0.6 : 1,
              }}
            >
              {bulkProcessing ? 'Memproses...' : `✓ Approve Semua (${summary.pending})`}
            </button>
          )}
        </div>

        {/* Summary chips */}
        <div className="flex flex-wrap gap-2 mt-3">
          {[
            {
              key: 'pending_approval',
              label: 'Menunggu',
              val: summary.pending,
              col: 'var(--warn)',
            },
            {
              key: 'approved',
              label: 'Disetujui',
              val: summary.approved,
              col: 'var(--accent3)',
            },
            {
              key: 'rejected',
              label: 'Ditolak',
              val: summary.rejected,
              col: 'var(--accent2)',
            },
            {
              key: 'skipped',
              label: 'Dilewati',
              val: summary.skipped,
              col: '#aaa',
            },
          ].map((c) => (
            <span
              key={c.key}
              className="px-2 py-1 rounded text-[11px] font-bold font-mono cursor-pointer transition-all"
              onClick={() => setFilterStatus(filterStatus === c.key ? 'all' : c.key)}
              style={{
                border: `1px solid ${c.col}66`,
                background: filterStatus === c.key ? c.col + '28' : c.col + '14',
                color: c.col,
                outline: filterStatus === c.key ? `1px solid ${c.col}` : 'none',
              }}
            >
              {c.val} {c.label}
            </span>
          ))}
          <span
            className="px-2 py-1 rounded text-[11px] font-bold font-mono cursor-pointer"
            onClick={() => setFilterStatus('all')}
            style={{
              border: '1px solid var(--border)',
              background: filterStatus === 'all' ? 'rgba(255,255,255,.08)' : 'transparent',
              color: 'var(--dim)',
            }}
          >
            {summary.total} Total
          </span>
        </div>
      </div>

      {/* Tabel adjustment */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--white)' }}
          >
            Daftar Adjustment
          </span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari serial / produk / alamat..."
            className="form-input text-xs py-1"
            style={{ width: '220px' }}
          />
        </div>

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
                  'Serial No',
                  'SKU',
                  'Alamat',
                  'Produk',
                  'Tipe',
                  'Qty Sistem',
                  'Qty Aktual',
                  'Selisih',
                  'Status',
                  'Aksi',
                ].map((h) => (
                  <th
                    key={h}
                    className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                    style={{ color: 'var(--white)' }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayed.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="px-3 py-8 text-center"
                    style={{ color: 'var(--dim)' }}
                  >
                    Tidak ada item.
                  </td>
                </tr>
              ) : (
                displayed.map((adj) => {
                  const typeStyle = TYPE_STYLE[adj.adjustment_type] || TYPE_STYLE.update;
                  const statStyle = STATUS_STYLE[adj.status] || STATUS_STYLE.pending_approval;
                  const isProcessing = processing === adj.id;
                  const isPending = adj.status === 'pending_approval';

                  return (
                    <tr
                      key={adj.id}
                      style={{
                        borderBottom: '1px solid rgba(13,48,85,.4)',
                        opacity: isProcessing ? 0.5 : 1,
                        transition: 'opacity 0.2s',
                      }}
                    >
                      {/* Serial */}
                      <td
                        className="px-3 py-2 font-mono text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--accent2)' }}
                      >
                        {adj.serial_no || '—'}
                      </td>
                      {/* SKU */}
                      <td
                        className="px-3 py-2 font-mono text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {adj.sku || '—'}
                      </td>
                      {/* Alamat */}
                      <td
                        className="px-3 py-2 font-mono text-[11px]"
                        style={{ color: 'var(--accent)' }}
                      >
                        {adj.address || '—'}
                      </td>
                      {/* Produk */}
                      <td
                        className="px-3 py-2 whitespace-nowrap *:overflow-hidden *:text-ellipsis *:whitespace-nowrap"
                        title={adj.product_name || undefined}
                        style={{ color: adj.product_name ? 'var(--text)' : 'var(--dim)' }}
                      >
                        {adj.product_name || '—'}
                      </td>
                      {/* Tipe */}
                      <td className="px-3 py-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                          style={{
                            background: typeStyle.bg,
                            border: `1px solid ${typeStyle.border}`,
                            color: typeStyle.color,
                          }}
                        >
                          {adj.adjustment_type === 'new' ? '✦ ' : '↕ '}
                          {TYPE_LABEL[adj.adjustment_type]}
                        </span>
                      </td>
                      {/* Qty Sistem */}
                      <td className="px-3 py-2 text-center font-mono">{adj.qty_system}</td>
                      {/* Qty Aktual */}
                      <td
                        className="px-3 py-2 text-center font-mono font-bold"
                        style={{ color: 'var(--accent)' }}
                      >
                        {adj.qty_actual}
                      </td>
                      {/* Selisih */}
                      <td
                        className="px-3 py-2 text-center font-mono font-bold"
                        style={{
                          color:
                            adj.diff === 0
                              ? 'var(--dim)'
                              : adj.diff > 0
                                ? 'var(--accent3)'
                                : 'var(--accent2)',
                        }}
                      >
                        {adj.diff > 0 ? '+' : ''}
                        {adj.diff}
                      </td>
                      {/* Status */}
                      <td className="px-3 py-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                          style={{
                            background: statStyle.bg,
                            border: `1px solid ${statStyle.border}`,
                            color: statStyle.color,
                          }}
                        >
                          {STATUS_LABEL[adj.status]}
                        </span>
                        {adj.reviewed_at && (
                          <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                            {format(new Date(adj.reviewed_at), 'd MMM HH:mm', {
                              locale: id,
                            })}
                          </div>
                        )}
                      </td>
                      {/* Aksi */}
                      <td className="px-3 py-2">
                        {isPending ? (
                          <div className="flex gap-1">
                            <button
                              onClick={() => approveOne(adj.id)}
                              disabled={isProcessing || bulkProcessing}
                              className="px-2 py-1 rounded text-[11px] font-bold transition-all"
                              style={{
                                background: 'rgba(0,255,157,.1)',
                                border: '1px solid var(--accent2)',
                                color: 'var(--accent2)',
                              }}
                            >
                              ✓
                            </button>
                            <button
                              onClick={() => rejectOne(adj.id, 'rejected')}
                              disabled={isProcessing || bulkProcessing}
                              className="px-2 py-1 rounded text-[11px] font-bold transition-all"
                              style={{
                                background: 'rgba(255,92,53,.1)',
                                border: '1px solid var(--accent3)',
                                color: 'var(--accent3)',
                              }}
                            >
                              ✕
                            </button>
                            <button
                              onClick={() => rejectOne(adj.id, 'skipped')}
                              disabled={isProcessing || bulkProcessing}
                              className="px-2 py-1 rounded text-[11px] transition-all"
                              style={{
                                border: '1px solid var(--border)',
                                color: 'var(--dim)',
                              }}
                            >
                              —
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                            —
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
