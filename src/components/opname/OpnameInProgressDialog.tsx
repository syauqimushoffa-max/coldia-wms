'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ClipboardCheck, X } from 'lucide-react';

const SECONDS = 60;

export default function OpnameInProgressDialog({
  sessionCode,
  onProceedAnyway,
  onCancel,
}: {
  sessionCode: string;
  onProceedAnyway: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [secondsLeft, setSecondsLeft] = useState(SECONDS);

  useEffect(() => {
    const t = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const canProceed = secondsLeft === 0;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,.72)' }}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="opname-warning-title"
    >
      <div
        className="w-full max-w-md rounded-2xl overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--warn)',
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.6)',
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-4 flex items-center gap-3"
          style={{
            background: 'rgba(255,194,53,.08)',
            borderBottom: '1px solid rgba(255,194,53,.25)',
          }}
        >
          <span
            className="flex items-center justify-center w-10 h-10 rounded-xl shrink-0"
            style={{ background: 'rgba(255,194,53,.15)' }}
          >
            <AlertTriangle size={22} style={{ color: 'var(--warn)' }} aria-hidden />
          </span>
          <div className="min-w-0">
            <div
              id="opname-warning-title"
              className="font-cond font-black text-sm tracking-widest uppercase"
              style={{ color: 'var(--warn)' }}
            >
              Sesi Opname Sedang Berjalan
            </div>
            <div className="text-[11px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
              Jangan ubah stok saat perhitungan berlangsung
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="px-5 py-4">
          <p className="text-sm" style={{ color: 'var(--text)' }}>
            Chamber ini sedang dalam sesi opname{' '}
            <strong className="font-sans" style={{ color: 'var(--accent)' }}>
              {sessionCode}
            </strong>
            . Transaksi sekarang (barang masuk/keluar/penyesuaian/dll.) bisa membuat angka stok
            menabrak hasil perhitungan fisik, dan memicu hilangnya data.
          </p>
          <div
            className="mt-3 rounded-lg px-3 py-2.5 text-[11px] font-sans"
            style={{
              background: 'rgba(255,92,53,.06)',
              border: '1px solid rgba(255,92,53,.2)',
              color: 'var(--dim)',
            }}
          >
            <strong style={{ color: 'var(--accent3)' }}>Catatan:</strong> bila transaksi terlanjur
            tercatat saat opname berjalan, stok sistem bisa berbeda dengan hasil hitung fisik —
            koreksinya harus diatasi lewat adjustment setelah opname ditutup.
          </div>
        </div>

        {/* Actions */}
        <div
          className="px-5 py-4 flex flex-col gap-2"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <button
            onClick={() => router.push('/opname')}
            className="w-full h-11 rounded-xl inline-flex items-center justify-center gap-2 text-sm font-bold tracking-wide transition-all hover:opacity-90"
            style={{
              background: 'var(--accent)',
              color: 'var(--on-accent)',
            }}
          >
            <ClipboardCheck size={16} aria-hidden />
            Selesaikan Opname Dulu
          </button>

          <div className="flex gap-2">
            <button
              onClick={onCancel}
              className="flex-1 h-10 rounded-xl inline-flex items-center justify-center gap-2 text-xs font-semibold transition-all hover:bg-white/5"
              style={{
                border: '1px solid var(--border)',
                color: 'var(--dim)',
              }}
            >
              <X size={14} aria-hidden />
              Batalkan
            </button>
            <button
              onClick={onProceedAnyway}
              disabled={!canProceed}
              className="flex-1 h-10 rounded-xl inline-flex items-center justify-center gap-2 text-xs font-bold transition-all disabled:opacity-50"
              style={{
                border: `1px solid ${canProceed ? 'var(--warn)' : 'var(--border)'}`,
                color: canProceed ? 'var(--warn)' : 'var(--dim)',
                cursor: canProceed ? 'pointer' : 'not-allowed',
              }}
              aria-disabled={!canProceed}
            >
              {canProceed ? 'Lanjutkan Transaksi' : <>Lanjutkan ({secondsLeft}s)</>}
            </button>
          </div>
          <p className="text-[10px] text-center" style={{ color: 'var(--dim)' }}>
            Tombol lanjut baru aktif setelah {SECONDS} detik sebagai tanda Anda sadar risikonya.
          </p>
        </div>
      </div>
    </div>
  );
}
