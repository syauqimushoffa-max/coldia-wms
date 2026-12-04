'use client';

import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import type { Owner } from '@/types';
import FilterField from '@/components/FilterField';

// Dropdown filter pemilik barang untuk halaman laporan/riwayat. Nilai kosong = semua
// pemilik (dijumlahkan).
export default function OwnerFilter({
  value,
  onChange,
  bare = false,
  className = '',
}: {
  value: string;
  onChange: (ownerId: string) => void;
  /** true = hanya <select> (untuk grid filter yang label-nya dibuat sendiri). */
  bare?: boolean;
  className?: string;
}) {
  const [owners, setOwners] = useState<Owner[]>([]);

  useEffect(() => {
    apiGet<Owner[]>('/api/owners')
      .then((rows) => setOwners(rows || []))
      .catch(() => setOwners([]));
  }, []);

  const select = (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="form-input w-full">
      <option value="">Semua pemilik</option>
      {owners.map((o) => (
        <option key={o.id} value={o.id}>
          {o.code} — {o.name}
        </option>
      ))}
    </select>
  );

  if (bare) return select;

  return (
    <FilterField label="Pemilik" className={className}>
      {select}
    </FilterField>
  );
}
