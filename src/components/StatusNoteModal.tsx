'use client';

import type { ProductStatus } from '@/types';
import { ProductStatusBadge, STATUS_CONFIG } from './ProductStatusBadge';

interface StatusNoteModalProps {
  isOpen: boolean;
  serialNo: string;
  productName: string;
  status: string;
  reason: string | null | undefined;
  onClose: () => void;
}

// Popup baca-satu-a (tidak bisa ubah) catatan perubahan status (status_reason).
// Iconnya ada di kolom aksi inventory; popup tampilkan catatan ketika status
// Hold atau Damage (kalau ada), sebagai tanda bahwa barang tersebut tidak
// boleh keluar sampai status dikembalikan ke Release.
export function StatusNoteModal({
  isOpen,
  serialNo,
  productName,
  status,
  reason,
  onClose,
}: StatusNoteModalProps) {
  if (!isOpen) return null;

  const hasNote = !!reason && reason.trim().length > 0;
  const isHeldOrDamaged = status === 'hold' || status === 'damage';
  const badgeStatus = (status || 'release') as ProductStatus;
  const noteColor = hasNote ? (STATUS_CONFIG[badgeStatus]?.color ?? 'var(--dim)') : 'var(--dim)';
  const noteText = hasNote
    ? reason!.trim()
    : isHeldOrDamaged
      ? 'Belum ada catatan status.'
      : 'Belum ada catatan status untuk produk ini.';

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
          Catatan Status Produk
        </h2>
        <div className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
          <span className="font-mono" style={{ color: 'var(--accent2)' }}>
            {serialNo}
          </span>
          {' · '}
          {productName}
        </div>

        <div className="flex items-center gap-2 mb-4">
          <ProductStatusBadge status={badgeStatus} />
        </div>

        <div className="text-sm whitespace-pre-wrap break-words" style={{ color: noteColor }}>
          {noteText}
        </div>

        <div className="flex gap-2 pt-2">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-md text-sm font-semibold"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
