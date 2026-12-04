'use client';

import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';

type SummaryRow = {
  owner_id: string;
  owner_code: string;
  owner_name: string;
  location_id: string;
  location_name: string;
  unit: string;
  pallet_count: number;
  sku_count: number;
  total_qty: number;
};

// Rekap stok per pemilik per lokasi (dasar penagihan sewa / laporan titipan).
export default function OwnerStockSummary() {
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet<SummaryRow[]>('/api/owner-stock-summary')
      .then((data) => setRows(data || []))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memuat rekap'));
  }, []);

  // Gabungkan per pemilik+lokasi: satuan jadi daftar "1.200 Karton, 50 Pack".
  const grouped = new Map<
    string,
    { ownerCode: string; ownerName: string; location: string; pallets: number; qty: string[] }
  >();
  for (const r of rows) {
    const key = `${r.location_id}:${r.owner_id}`;
    const g = grouped.get(key) ?? {
      ownerCode: r.owner_code,
      ownerName: r.owner_name,
      location: r.location_name,
      pallets: 0,
      qty: [],
    };
    g.pallets += r.pallet_count;
    g.qty.push(`${r.total_qty.toLocaleString('id-ID')} ${r.unit}`);
    grouped.set(key, g);
  }
  const list = Array.from(grouped.values());

  return (
    <details
      className="mb-4 rounded-lg"
      style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
    >
      <summary
        className="cursor-pointer px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
        style={{ color: 'var(--dim)' }}
      >
        Rekap Stok per Pemilik
      </summary>
      <div className="overflow-x-auto px-4 pb-3">
        {error ? (
          <p className="text-xs" style={{ color: '#ef4444' }}>
            {error}
          </p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--dim)' }}>
                <th className="text-left px-2 py-1.5">Lokasi</th>
                <th className="text-left px-2 py-1.5">Pemilik</th>
                <th className="text-right px-2 py-1.5">Jumlah Palet</th>
                <th className="text-left px-2 py-1.5">Total Qty</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-2 py-4 text-center" style={{ color: 'var(--dim)' }}>
                    Belum ada data
                  </td>
                </tr>
              ) : (
                list.map((g) => (
                  <tr
                    key={`${g.location}:${g.ownerCode}`}
                    style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                  >
                    <td className="px-2 py-1.5">{g.location}</td>
                    <td className="px-2 py-1.5 font-bold" title={g.ownerName}>
                      {g.ownerCode}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {g.pallets.toLocaleString('id-ID')}
                    </td>
                    <td className="px-2 py-1.5">{g.qty.join(', ')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </details>
  );
}
