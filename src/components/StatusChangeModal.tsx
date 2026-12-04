'use client';
import { useState } from 'react';
import type { ProductStatus } from '@/types';
import { ProductStatusBadge, STATUS_CONFIG } from './ProductStatusBadge';

interface StatusChangeModalProps {
  isOpen: boolean;
  serialNo: string;
  productName: string;
  currentStatus: ProductStatus;
  currentReason: string;
  onClose: () => void;
  onSave: (newStatus: ProductStatus, reason: string) => Promise<void>;
  isSaving?: boolean;
}

export function StatusChangeModal({
  isOpen,
  serialNo,
  productName,
  currentStatus,
  currentReason,
  onClose,
  onSave,
  isSaving = false,
}: StatusChangeModalProps) {
  const [newStatus, setNewStatus] = useState<ProductStatus>(currentStatus);
  const [statusReason, setStatusReason] = useState(currentReason);

  const handleSave = async () => {
    await onSave(newStatus, statusReason);
    setStatusReason('');
  };

  const handleClose = () => {
    setStatusReason('');
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,.7)' }}
    >
      <div
        className="rounded-xl p-6 w-full max-w-md"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <h2
          className="font-bold text-base mb-1 tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Ubah Status Produk
        </h2>
        <div className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
          <span className="font-mono" style={{ color: 'var(--accent2)' }}>
            {serialNo}
          </span>
          {' · '}
          {productName}
        </div>

        <div className="space-y-4">
          {/* Pilih status */}
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest mb-2"
              style={{ color: 'var(--dim)' }}
            >
              Status Baru
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['release', 'hold', 'damage'] as ProductStatus[]).map((s) => {
                const cfg = STATUS_CONFIG[s];
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setNewStatus(s)}
                    className="p-3 rounded-lg text-sm font-bold transition-all text-center"
                    style={{
                      border: `2px solid ${newStatus === s ? cfg.color : 'var(--border)'}`,
                      background: newStatus === s ? cfg.bg : 'transparent',
                      color: newStatus === s ? cfg.color : 'var(--dim)',
                    }}
                  >
                    <div className="text-lg mb-1 flex justify-center">
                      <cfg.icon size={18} strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    {cfg.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Alasan (wajib untuk hold & damage) */}
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Alasan / Keterangan{' '}
              {newStatus !== 'release' && <span style={{ color: 'var(--accent3)' }}>*</span>}
            </label>
            <textarea
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
              placeholder={
                newStatus === 'hold'
                  ? 'Contoh: Menunggu hasil QC, pending approval...'
                  : newStatus === 'damage'
                    ? 'Contoh: Packaging rusak, kontaminasi...'
                    : '(opsional)'
              }
              rows={3}
              className="form-text-area w-full"
            />
          </div>

          {/* Warning kalau hold/damage */}
          {newStatus === 'hold' && (
            <div
              className="p-3 rounded text-xs"
              style={{
                background: 'rgba(217,119,6,.08)',
                border: '1px solid rgba(217,119,6,.3)',
                color: '#d97706',
              }}
            >
              ⏸️ Produk Hold tidak dapat dikeluarkan sampai status dikembalikan ke Release.
            </div>
          )}
          {newStatus === 'damage' && (
            <div
              className="p-3 rounded text-xs"
              style={{
                background: 'rgba(220,38,38,.08)',
                border: '1px solid rgba(220,38,38,.3)',
                color: '#dc2626',
              }}
            >
              ⚠️ Produk Damage tidak dapat dikeluarkan. Pastikan penanganan sesuai SOP.
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <button
              onClick={handleSave}
              disabled={isSaving || (newStatus !== 'release' && !statusReason)}
              className="flex-1 py-2 rounded-md text-sm font-semibold"
              style={{
                background: STATUS_CONFIG[newStatus].bg,
                border: `1px solid ${STATUS_CONFIG[newStatus].border}`,
                color: STATUS_CONFIG[newStatus].color,
                opacity: isSaving || (newStatus !== 'release' && !statusReason) ? 0.5 : 1,
              }}
            >
              {isSaving ? 'Menyimpan...' : '✓ Simpan Status'}
            </button>
            <button
              onClick={handleClose}
              className="px-4 py-2 rounded-md text-sm"
              style={{
                border: '1px solid var(--border)',
                color: 'var(--dim)',
              }}
            >
              Batal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
