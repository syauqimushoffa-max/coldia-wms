'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { apiGet } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import { Search } from 'lucide-react';
import LoadingState from '@/components/LoadingState';
import { compareByAddressSort } from '@/lib/addressSort';

type SlotDetail = {
  address: string;
  address_sort?: number | null;
  qty: number;
  exp_date: string | null;
  unit: string;
};

type ProductResult = {
  product_id: string;
  product_name: string;
  sku: string;
  product_status: string;
  slots: SlotDetail[];
  chamber_id: string;
  warehouse: string;
  slot_count: number;
  total_qty: number;
  unit: string;
};

const STATUS_CLASS: Record<string, string> = {
  Release: 'bg-green-100 text-green-800',
  Hold: 'bg-amber-100 text-amber-800',
  Damage: 'bg-red-100 text-red-800',
};

export default function QuickLocateInner({ onClose }: { onClose: () => void }) {
  let chamberCtx: { activeChamber: any; activeLocation: any } | null = null;
  try {
    chamberCtx = useChamber(); // eslint-disable-line react-hooks/rules-of-hooks
  } catch {}

  const activeChamber = chamberCtx?.activeChamber ?? null;
  const activeLocation = chamberCtx?.activeLocation ?? null;

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [allChambers, setAllChambers] = useState(false);
  const [results, setResults] = useState<ProductResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const search = useCallback(
    async (q: string, filter: string, expand: boolean) => {
      if (!activeChamber) return;
      setLoading(true);
      setShowBanner(false);

      const params: Record<string, string> = {
        qty_gt: '0',
        limit: '200',
      };

      if (!expand) {
        params.chamber_id = activeChamber.id;
      } else if (activeLocation?.name) {
        params.warehouse = activeLocation.name;
      }

      if (q.trim()) {
        params.search = q;
      }

      if (filter !== 'all') {
        params.product_status = filter;
      }

      const data = await apiGet('/api/inventory', params);

      const map = new Map<string, ProductResult>();
      for (const row of data ?? []) {
        const key = `${row.product_id}__${row.chamber_id}`;
        const rowUnit = row.unit ?? '';

        if (!map.has(key)) {
          map.set(key, {
            product_id: row.product_id,
            product_name: row.product_name,
            sku: row.sku ?? '-',
            product_status: row.product_status,
            slots: [],
            chamber_id: row.chamber_id,
            warehouse: row.warehouse ?? '-',
            slot_count: 0,
            total_qty: 0,
            unit: rowUnit,
          });
        }
        const entry = map.get(key)!;
        entry.slots.push({
          address: row.address,
          address_sort: row.address_sort ?? null,
          qty: row.qty,
          exp_date: row.exp_date ?? null,
          unit: rowUnit,
        });
        entry.slot_count++;
        entry.total_qty += row.qty;
      }

      const grouped = Array.from(map.values());
      grouped.forEach((p) => p.slots.sort(compareByAddressSort));

      const own = grouped.filter((r) => r.chamber_id === activeChamber.id);
      const other = grouped.filter((r) => r.chamber_id !== activeChamber.id);

      if (own.length === 0 && !expand && q.trim()) setShowBanner(true);

      setResults([...own, ...other]);
      setLoading(false);
    },
    [activeChamber, activeLocation],
  );

  useEffect(() => {
    const t = setTimeout(() => search(query, statusFilter, allChambers), 250);
    return () => clearTimeout(t);
  }, [query, statusFilter, allChambers, search]);

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 80);
  }, []);

  const ownResults = results.filter((r) => r.chamber_id === activeChamber?.id);
  const otherResults = results.filter((r) => r.chamber_id !== activeChamber?.id);

  if (!activeChamber) {
    return <LoadingState className="py-4" />;
  }

  return (
    <>
      <div className="px-4 pt-2 pb-1">
        <span className="text-xs bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded-full">
          {activeChamber.name} · {activeLocation?.name}
        </span>
      </div>

      <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800">
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari nama, SKU, atau barcode…"
          className="w-full text-sm border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 bg-gray-50 dark:bg-gray-800 focus:outline-none focus:border-teal-500"
        />
        <div className="flex items-center gap-2 mt-2 flex-wrap">
          {['all', 'Release', 'Hold', 'Damage'].map((f) => (
            <button
              key={f}
              onClick={() => setStatusFilter(f)}
              className={`text-xs px-3 py-1 rounded-full border transition-colors ${
                statusFilter === f
                  ? 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-900/30 dark:border-blue-600 dark:text-blue-300'
                  : 'border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400'
              }`}
            >
              {f === 'all' ? 'Semua status' : f}
            </button>
          ))}
          <label className="flex items-center gap-1.5 ml-auto cursor-pointer select-none">
            <span className="text-xs text-gray-300 dark:text-gray-400">Semua chamber</span>
            <button
              role="switch"
              aria-checked={allChambers}
              onClick={() => setAllChambers((v) => !v)}
              className={`relative w-8 h-4 rounded-full transition-colors ${
                allChambers ? 'bg-orange-700' : 'bg-gray-300 dark:bg-gray-600'
              }`}
            >
              <span
                className={`absolute top-0.5 w-3 h-3 bg-white rounded-full shadow transition-all ${allChambers ? 'left-4' : 'left-0.5'}`}
              />
            </button>
          </label>
        </div>
      </div>

      <div className="overflow-y-auto flex-1">
        {loading && <div className="py-8 text-center text-sm text-gray-400">Mencari…</div>}
        {!loading && ownResults.length === 0 && otherResults.length === 0 && (
          <div className="py-8 text-center text-sm text-gray-400">Produk tidak ditemukan</div>
        )}
        {!loading &&
          ownResults.map((item) => (
            <ResultItem key={`${item.product_id}-${item.chamber_id}`} item={item} />
          ))}
        {!loading && otherResults.length > 0 && (
          <>
            <div className="px-4 py-1.5 text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-800/50 uppercase tracking-wide">
              Chamber lain di lokasi ini
            </div>
            {otherResults.map((item) => (
              <ResultItem key={`${item.product_id}-${item.chamber_id}`} item={item} />
            ))}
          </>
        )}
      </div>

      {showBanner && (
        <button
          onClick={() => {
            setAllChambers(true);
            setShowBanner(false);
            search(query, statusFilter, true);
          }}
          className="flex items-center gap-2 px-4 py-3 border-t border-gray-100 dark:border-gray-800 text-xs text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800 text-left transition-colors w-full"
        >
          <Search size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>
            Tidak ditemukan di chamber ini.{' '}
            <strong className="text-gray-700 dark:text-gray-200">
              Cari di semua chamber {activeLocation?.name}?
            </strong>
          </span>
        </button>
      )}
    </>
  );
}

function ResultItem({ item }: { item: ProductResult }) {
  const statusCls = STATUS_CLASS[item.product_status] ?? 'bg-gray-100 text-gray-700';
  return (
    <div className="px-4 py-3 border-b border-gray-50 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm font-medium flex-1 text-gray-900 dark:text-gray-100">
          {item.product_name}
        </span>
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusCls}`}>
          {item.product_status}
        </span>
      </div>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-xs text-gray-400">{item.sku}</span>
        <span className="text-xs text-gray-400">·</span>
        <span className="text-xs text-gray-400">{item.warehouse}</span>
        <span className="text-xs text-gray-400 ml-auto">
          {item.slot_count} slot · {item.total_qty} {item.unit}
        </span>
      </div>
      <div className="flex flex-col gap-1 mt-1">
        {item.slots.map((slot, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="font-mono bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400 px-1.5 py-0.5 rounded min-w-[90px]">
              {slot.address}
            </span>
            <span className="text-gray-500 dark:text-gray-400">
              {slot.qty} {slot.unit}
            </span>
            {slot.exp_date && <span className="text-gray-400 ml-auto">exp {slot.exp_date}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
