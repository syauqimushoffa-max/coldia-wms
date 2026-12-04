'use client';

import { useEffect, useState } from 'react';
import { useChamber } from '@/context/ChamberContext';
import { apiGet } from '@/lib/api';

export interface OpenOpnameSession {
  id: string;
  session_code: string;
  status: string;
  created_at?: string;
}

// Cek apakah ada sesi opname yang masih berjalan (status open) untuk chamber
// aktif. Dipakai halaman transaksi (inbound/outbound/adjustment/putaway/transfer/DO)
// untuk memunculkan peringatan sebelum mengubah stok saat opname berlangsung.
export function useOpenOpname() {
  const { activeChamber } = useChamber();
  const [session, setSession] = useState<OpenOpnameSession | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!activeChamber) return;
    let cancelled = false;
    apiGet('/api/opname-sessions', {
      chamber_id: activeChamber.id,
      status: 'open',
      limit: '1',
    })
      .then((data) => {
        if (cancelled) return;
        const rows = Array.isArray(data) ? data : [];
        setSession(rows[0] ?? null);
      })
      .catch(() => {
        if (!cancelled) setSession(null);
      })
      .finally(() => {
        if (!cancelled) setChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeChamber?.id]);

  return { session, checked };
}
