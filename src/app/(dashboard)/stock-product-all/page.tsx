'use client';
import LoadingState from '@/components/LoadingState';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  MapPin,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiGet } from '@/lib/api';
import type { Owner } from '@/types';
import OwnerStockSummary from '@/components/OwnerStockSummary';

type StockLocation = {
  id: string;
  code: string;
  name: string;
};

type StockProduct = {
  key: string;
  name: string;
  sku: string | null;
  cartons: Record<string, number>;
  unconverted: Record<string, Record<string, number>>;
};

type StockMatrix = {
  locations: StockLocation[];
  products: StockProduct[];
};

type SortKey = 'sku' | 'name' | 'total' | `location:${string}`;
type SortDirection = 'asc' | 'desc';

const numberFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

function getTotalCartons(product: StockProduct) {
  return Object.values(product.cartons).reduce((sum, qty) => sum + qty, 0);
}

function SortHeader({
  label,
  sortKey,
  activeKey,
  direction,
  align = 'left',
  className = '',
  onSort,
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  direction: SortDirection;
  align?: 'left' | 'right';
  className?: string;
  onSort: (key: SortKey) => void;
}) {
  const active = sortKey === activeKey;

  return (
    <th
      scope="col"
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`sticky top-0 z-20 px-3 py-2 font-semibold text-[11px] ${className}`}
      style={{
        background: 'var(--header)',
        color: active ? 'var(--activetext)' : 'var(--text2)',
      }}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex min-h-8 w-full items-center gap-1 whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${align === 'right' ? 'justify-end text-right' : 'justify-start text-left'}`}
        aria-label={`Urutkan berdasarkan ${label}${active ? (direction === 'asc' ? ', menaik' : ', menurun') : ''}`}
        style={{ color: active ? 'var(--activetext)' : 'var(--text2)' }}
      >
        {label}
        {active ? (
          direction === 'asc' ? (
            <ArrowUp size={12} aria-hidden="true" />
          ) : (
            <ArrowDown size={12} aria-hidden="true" />
          )
        ) : (
          <ArrowUpDown size={12} aria-hidden="true" />
        )}
      </button>
    </th>
  );
}

export default function StockProductAllPage() {
  const locationMenuRef = useRef<HTMLDetailsElement>(null);
  const [data, setData] = useState<StockMatrix | null>(null);
  const [search, setSearch] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [owners, setOwners] = useState<Owner[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hiddenLocationIds, setHiddenLocationIds] = useState<string[]>([]);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(
        await apiGet<StockMatrix>('/api/stock-product-all', {
          owner_id: ownerId || undefined,
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data stok.');
    } finally {
      setLoading(false);
    }
  }, [ownerId]);

  useEffect(() => {
    apiGet<Owner[]>('/api/owners')
      .then((rows) => setOwners(rows || []))
      .catch(() => setOwners([]));
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const closeLocationMenuOnOutsideClick = (event: PointerEvent) => {
      const menu = locationMenuRef.current;
      if (menu && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    };

    document.addEventListener('pointerdown', closeLocationMenuOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeLocationMenuOnOutsideClick);
  }, []);

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return data?.products ?? [];
    return (data?.products ?? []).filter(
      (product) =>
        product.name.toLowerCase().includes(query) || product.sku?.toLowerCase().includes(query),
    );
  }, [data, search]);

  const visibleLocations = useMemo(
    () => (data?.locations ?? []).filter((location) => !hiddenLocationIds.includes(location.id)),
    [data, hiddenLocationIds],
  );

  const sortedProducts = useMemo(() => {
    const products = [...filteredProducts];
    products.sort((left, right) => {
      let comparison: number;
      if (sortKey === 'sku') {
        comparison = (left.sku ?? '').localeCompare(right.sku ?? '', 'id', {
          sensitivity: 'base',
        });
      } else if (sortKey === 'name') {
        comparison = left.name.localeCompare(right.name, 'id', { sensitivity: 'base' });
      } else if (sortKey === 'total') {
        comparison = getTotalCartons(left) - getTotalCartons(right);
      } else {
        const locationId = sortKey.slice('location:'.length);
        comparison = (left.cartons[locationId] ?? 0) - (right.cartons[locationId] ?? 0);
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return products;
  }, [filteredProducts, sortDirection, sortKey]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    setSortDirection('asc');
  };

  return (
    <main className="space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>
            Centralized Stock
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-3 text-xs font-semibold transition-colors hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-60"
          style={{ color: 'var(--text)', borderColor: 'var(--border)' }}
          aria-label="Muat ulang stok"
          title="Muat ulang stok"
        >
          <RefreshCw size={15} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
          Muat ulang
        </button>
      </header>

      <OwnerStockSummary />

      <section
        className="relative rounded-lg"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        aria-label="Matriks stok produk"
      >
        <div
          className="relative z-40 flex flex-wrap items-center justify-between gap-3 px-4 py-3"
          style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
        >
          <div className="text-xs" style={{ color: 'var(--text2)' }}>
            {data
              ? `${filteredProducts.length} produk | ${visibleLocations.length}/${data.locations.length} lokasi`
              : 'Memuat data…'}
          </div>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-nowrap">
            {data && data.locations.length > 0 && (
              <details ref={locationMenuRef} className="relative shrink-0">
                <summary
                  className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-md border px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1"
                  style={{ color: 'var(--text2)', borderColor: 'var(--accent6)' }}
                >
                  <MapPin size={15} aria-hidden="true" />
                  Lokasi
                  <span className="tabular-nums" style={{ color: 'var(--text2)' }}>
                    {visibleLocations.length}/{data.locations.length}
                  </span>
                </summary>
                <div
                  className="absolute right-0 top-full z-30 mt-2 max-h-72 w-64 overflow-y-auto rounded-md p-2 shadow-lg"
                  style={{ background: 'var(--panel)' }}
                >
                  {/* Header Menu Lokasi */}
                  <div
                    className="flex items-center justify-between pb-2 mb-2 px-1"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <span className="text-xs font-semibold" style={{ color: 'var(--text)' }}>
                      Lokasi
                    </span>
                    <button
                      type="button"
                      onClick={() => setHiddenLocationIds([])}
                      disabled={visibleLocations.length === data.locations.length}
                      className="px-1 text-[11px] font-semibold underline underline-offset-2 disabled:cursor-default disabled:opacity-50"
                      style={{ color: 'var(--text2)' }}
                    >
                      Tampilkan semua
                    </button>
                  </div>

                  {/* List Checkbox Lokasi */}
                  <div className="space-y-1">
                    {data.locations.map((location) => (
                      <label
                        key={location.id}
                        className="flex min-h-9 cursor-pointer items-center gap-2 rounded px-2 text-xs hover:bg-white/5"
                        style={{ color: 'var(--text)' }}
                      >
                        <input
                          type="checkbox"
                          checked={!hiddenLocationIds.includes(location.id)}
                          onChange={() =>
                            setHiddenLocationIds((hidden) =>
                              hidden.includes(location.id)
                                ? hidden.filter((id) => id !== location.id)
                                : [...hidden, location.id],
                            )
                          }
                          className="accent-[var(--accent)]"
                        />
                        <span className="min-w-0 flex-1 truncate">{location.name}</span>
                        <span className="text-[11px]" style={{ color: 'var(--text2)' }}>
                          {location.code}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </details>
            )}

            <select
              value={ownerId}
              onChange={(event) => setOwnerId(event.target.value)}
              aria-label="Filter pemilik barang"
              className="form-input min-h-11 w-full text-xs sm:w-56"
            >
              <option value="">Semua pemilik</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} — {o.name}
                </option>
              ))}
            </select>

            <label className="relative block w-full sm:w-64">
              <Search
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--dim)' }}
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari nama produk atau SKU"
                aria-label="Cari nama produk atau SKU"
                className="form-input min-h-11 w-full !pl-10 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1"
              />
            </label>
          </div>
        </div>

        {error ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center" role="alert">
            <AlertCircle size={22} aria-hidden="true" style={{ color: 'var(--accent3)' }} />
            <p className="max-w-lg text-sm" style={{ color: 'var(--text)' }}>
              {error}
            </p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="min-h-11 rounded-md border px-4 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ color: 'var(--text)', borderColor: 'var(--border)' }}
            >
              Coba lagi
            </button>
          </div>
        ) : loading && !data ? (
          <div
            className="px-4 py-10 text-center text-sm"
            role="status"
            style={{ color: 'var(--text2)' }}
          >
            <LoadingState small />
          </div>
        ) : (
          <div className="max-w-full max-h-[calc(100vh-16rem)] overflow-auto md:max-h-[calc(100vh-14rem)]">
            <table className="w-full min-w-max text-xs">
              <thead>
                <tr
                  style={{ background: 'var(--header)', borderBottom: '2px solid var(--border)' }}
                >
                  <SortHeader
                    label="SKU"
                    sortKey="sku"
                    activeKey={sortKey}
                    direction={sortDirection}
                    className="min-w-28"
                    onSort={handleSort}
                  />
                  <SortHeader
                    label="Nama Produk"
                    sortKey="name"
                    activeKey={sortKey}
                    direction={sortDirection}
                    className="sticky left-0 z-30 min-w-56"
                    onSort={handleSort}
                  />
                  {visibleLocations.map((location) => (
                    <SortHeader
                      key={location.id}
                      label={`${location.name} (${location.code})`}
                      sortKey={`location:${location.id}`}
                      activeKey={sortKey}
                      direction={sortDirection}
                      align="right"
                      className="min-w-32"
                      onSort={handleSort}
                    />
                  ))}
                  <SortHeader
                    label="Total (karton)"
                    sortKey="total"
                    activeKey={sortKey}
                    direction={sortDirection}
                    align="right"
                    className="min-w-28"
                    onSort={handleSort}
                  />
                </tr>
              </thead>
              <tbody>
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={visibleLocations.length + 3}
                      className="px-3 py-10 text-center"
                      style={{ color: 'var(--dim)' }}
                    >
                      {search
                        ? 'Produk tidak ditemukan.'
                        : 'Belum ada stok di lokasi yang ditampilkan.'}
                    </td>
                  </tr>
                ) : (
                  sortedProducts.map((product) => {
                    return (
                      <tr key={product.key} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td
                          className="px-2 py-2 font-sans text-[11px]"
                          style={{ color: 'var(--text)' }}
                        >
                          {product.sku || '-'}
                        </td>
                        <td
                          scope="row"
                          className="sticky left-0 z-10 px-3 py-2 text-left font-semibold"
                          style={{ color: 'var(--text)' }}
                        >
                          {product.name}
                        </td>

                        {visibleLocations.map((location) => {
                          const unresolved = Object.entries(product.unconverted[location.id] ?? {});
                          return (
                            <td
                              key={location.id}
                              className="px-3 py-2 text-right tabular-nums"
                              style={{ color: 'var(--text)' }}
                            >
                              <span>{numberFormat.format(product.cartons[location.id] ?? 0)}</span>
                              {unresolved.length > 0 && (
                                <span
                                  className="mt-1 block whitespace-nowrap text-[11px]"
                                  style={{ color: 'var(--accent3)' }}
                                >
                                  Other UOM:{' '}
                                  {unresolved
                                    .map(([unit, qty]) => `${numberFormat.format(qty)} ${unit}`)
                                    .join(', ')}
                                </span>
                              )}
                            </td>
                          );
                        })}
                        <td
                          className="px-3 py-2 text-right font-bold tabular-nums"
                          style={{ color: 'var(--text)' }}
                        >
                          {numberFormat.format(Math.floor(getTotalCartons(product)))}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
