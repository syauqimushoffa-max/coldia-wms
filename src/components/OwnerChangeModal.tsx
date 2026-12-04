'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiPatch } from '@/lib/api';
import type { Owner } from '@/types';

export interface OwnerChangeTarget {
  id: string;
  serial_no: string;
  product_name: string;
  address: string;
  slot_id: string | null;
  owner_id: string;
  owner_code?: string | null;
}

// Modal koreksi pemilik barang pada satu baris inventory. Perubahan dicatat
// sebagai transaksi ADJ "Ganti Pemilik" oleh API, jadi alasan wajib diisi.
export default function OwnerChangeModal({
  target,
  owners,
  onClose,
  onSaved,
}: {
  target: OwnerChangeTarget | null;
  owners: Owner[];
  onClose: () => void;
  onSaved: (
    id: string,
    owner: { id: string; code: string; name: string; color?: string | null },
  ) => void;
}) {
  const [ownerId, setOwnerId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setOwnerId('');
    setReason('');
    setError('');
  }, [target?.id]);

  if (!target) return null;

  const choices = owners.filter((o) => o.is_active && o.id !== target.owner_id);

  async function handleSave() {
    if (!target) return;
    setError('');
    if (!ownerId) {
      setError('Pilih pemilik baru.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Alasan perubahan wajib diisi.');
      return;
    }

    setSaving(true);
    try {
      // Palet campuran pemilik boleh tapi tidak dianjurkan — minta konfirmasi.
      if (target.slot_id) {
        const slotItems = (await apiGet('/api/inventory', {
          slot_id: target.slot_id,
          qty_gt: '0',
        })) as Array<{ id: string; owner_id?: string }>;
        const others = (slotItems || []).filter(
          (r) => r.id !== target.id && r.owner_id !== ownerId,
        );
        if (others.length > 0) {
          const ok = confirm(
            `Peringatan: slot ${target.address} akan berisi barang dari pemilik berbeda (palet campuran tidak dianjurkan).\n\nTetap lanjutkan?`,
          );
          if (!ok) {
            setSaving(false);
            return;
          }
        }
      }

      const res = (await apiPatch('/api/inventory/owner', {
        id: target.id,
        owner_id: ownerId,
        reason: reason.trim(),
      })) as {
        owner_id: string;
        owner_code: string;
        owner_name: string;
        owner_color?: string | null;
      };
      onSaved(target.id, {
        id: res.owner_id,
        code: res.owner_code,
        name: res.owner_name,
        color: res.owner_color ?? null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah pemilik');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,.7)' }}
    >
      <div
        className="rounded-xl p-6 w-full max-w-md"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        <h2
          className="font-bold text-base mb-1 tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Ubah Pemilik Barang
        </h2>
        <div className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
          <span className="font-mono" style={{ color: 'var(--accent2)' }}>
            {target.serial_no}
          </span>
          {' · '}
          {target.product_name}
          {' · '}
          {target.address}
        </div>

        <div className="space-y-3">
          <div className="text-xs" style={{ color: 'var(--text)' }}>
            Pemilik saat ini: <strong>{target.owner_code || '—'}</strong>
          </div>
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Pemilik Baru *
            </label>
            <select
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
              className="form-input w-full cursor-pointer"
            >
              <option value="">— Pilih pemilik —</option>
              {choices.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} — {o.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Alasan Perubahan *
            </label>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}

              className="form-text-area *:w-full"
            />
          </div>
          <p className="text-[11px]" style={{ color: 'var(--dim)' }}>
            note : Perubahan dicatat di Riwayat Adjustment (jenis &quot;Ganti Pemilik&quot;). Barang
            yang sedang direservasi atau ada di DO yang belum selesai tidak bisa diubah.
          </p>
          {error && (
            <p className="text-xs" style={{ color: '#ef4444' }}>
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3 py-1.5 rounded text-xs"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1.5 rounded text-xs font-semibold"
            style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
          >
            {saving ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </div>
    </div>
  );
}
