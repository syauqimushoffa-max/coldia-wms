'use client';

import { useRef, useState } from 'react';
import { useOpenOpname } from '@/lib/useOpenOpname';

export interface OpnameGate {
  /** Sesi opname yang masih open di chamber aktif (null = tidak ada / belum dicek). */
  session: ReturnType<typeof useOpenOpname>['session'];
  /** true saat dialog peringatan harus ditampilkan. */
  warning: boolean;
  /**
   * Dipanggil SEBELUM mulai menulis stok. Mengembalikan true bila boleh jalan,
   * atau false + memunculkan dialog bila ada sesi opname aktif.
   */
  proceed: () => boolean;
  /** Tutup dialog (batal). */
  cancelWarning: () => void;
  /**
   * Pengguna tetap ingin lanjut meski opname jalan — bypass sekali, kembalikan
   * "benar" sampai ada panggilan aksi berikutnya yang membuka warning lagi.
   */
  confirmProceed: () => void;
}

// Gate bersama untuk halaman transaksi (inbound/outbound/adjustment/putaway/
// transfer/DO): kalau masih ada sesi opname aktif di chamber ini, tampilkan
// dialog peringatan dengan countdown 10 detik sebelum mengizinkan transaksi.
export function useOpnameGate(): OpnameGate {
  const { session } = useOpenOpname();
  const [warning, setWarning] = useState(false);
  const bypassRef = useRef(false);

  function proceed(): boolean {
    if (bypassRef.current) {
      bypassRef.current = false;
      return true;
    }
    if (session) {
      setWarning(true);
      return false;
    }
    return true;
  }

  function confirmProceed() {
    setWarning(false);
    bypassRef.current = true;
  }

  function cancelWarning() {
    setWarning(false);
  }

  return { session, warning, proceed, cancelWarning, confirmProceed };
}
