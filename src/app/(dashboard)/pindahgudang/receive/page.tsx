'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import {
  recommendSlots,
  confirmTransferIn,
  levelRangeForWeight,
  getAddressLevel,
  isLevelWithinRange,
  type LevelRange,
} from '@/lib/transferUtils';
import { printMultipleLabels } from '@/lib/printLabel';
import LoadingState from '@/components/LoadingState';
import type {
  WarehouseTransfer,
  WarehouseTransferItem,
  PalletSlot,
  Product,
  TransferReceivedLabel,
  Owner,
} from '@/types';

interface Allocation {
  clientId: string;
  address_to: string;
  qty: number;
}

type DiscrepancyType = 'wrong_item' | 'qty_short' | 'qty_over' | 'qty_zero' | 'other';
interface GroupAlloc {
  chamber_to_id: string;
  allocations: Allocation[];
  discrepancyType: DiscrepancyType | null;
  discrepancyNotes: string;
  /** '' = tidak dipilih (ikut rantai pemilik bawaan); selain itu = id pemilik
   *  yang dipilih penerima, diterapkan ke semua baris di grup ini. */
  ownerOverride: string;
}
type GroupAllocMap = Record<string, GroupAlloc>;

const DISCREPANCY_OPTIONS: Array<{ value: DiscrepancyType; label: string }> = [
  { value: 'wrong_item', label: '🔀 Salah Item (barang tidak sesuai SJ)' },
  { value: 'qty_short', label: '⬇️ Qty Kurang dari Surat Jalan' },
  { value: 'qty_over', label: '⬆️ Qty Lebih dari Surat Jalan' },
  { value: 'qty_zero', label: '🚫 Barang Tidak Diterima Sama Sekali (Qty 0)' },
  { value: 'other', label: '❓ Lainnya' },
];

function isNoReceiveDiscrepancy(type: DiscrepancyType | null): boolean {
  return type === 'qty_zero' || type === 'wrong_item';
}

interface ItemGroup {
  key: string;
  product_id: string | null;
  product_name: string | null;
  sku: string | null;
  unit: string | null;
  totalQty: number;
  hasManual: boolean;
  expDates: string[];
  items: WarehouseTransferItem[];
  /** distinct owner_id dari semua baris kirim dalam grup (tanpa null). */
  ownerIds: string[];
}

function groupTransferItems(items: WarehouseTransferItem[]): ItemGroup[] {
  const map = new Map<string, ItemGroup>();
  for (const it of items) {
    const normalizedName = (it.product_name ?? '').trim().toLowerCase();
    const key = normalizedName ? `name:${normalizedName}` : `id:${it.id}`;
    let g = map.get(key);
    if (!g) {
      g = {
        key,
        product_id: it.product_id,
        product_name: it.product_name,
        sku: it.sku,
        unit: it.unit,
        totalQty: 0,
        hasManual: false,
        expDates: [],
        items: [],
        ownerIds: [],
      };
      map.set(key, g);
    }
    g.totalQty += it.qty_transfer ?? 0;
    if (!it.address_from) g.hasManual = true;
    if (!g.product_id && it.product_id) g.product_id = it.product_id;
    if (!g.sku && it.sku) g.sku = it.sku;
    if (it.owner_id && !g.ownerIds.includes(it.owner_id)) g.ownerIds.push(it.owner_id);
    if (it.exp_date && !g.expDates.includes(it.exp_date)) g.expDates.push(it.exp_date);
    g.items.push(it);
  }
  return Array.from(map.values());
}

// Pemilik seragam dalam satu grup produk: seluruh baris (yang punya pemilik)
// menunjuk ke satu pemilik yang sama. Bila campuran atau tidak ada, kembalikan
// null — dropdown tidak bisa memilih otomatis, dan tiap baris tetap ikut
// pemilik bawaannya masing-masing.
function groupUniformOwner(g: ItemGroup): string | null {
  const distinct = Array.from(
    new Set((g.items ?? []).map((i) => i.owner_id ?? null).filter(Boolean)),
  ) as string[];
  return distinct.length === 1 ? distinct[0] : null;
}

function distributeGroupToItems(
  group: ItemGroup,
  alloc: GroupAlloc | undefined,
): Array<{
  id: string;
  chamber_to_id: string;
  allocations: Array<{ address_to: string; qty: number }>;
}> {
  const chamberToId = alloc?.chamber_to_id ?? '';
  const queue = (alloc?.allocations ?? [])
    .map((a) => ({ address_to: a.address_to.trim(), qty: a.qty }))
    .filter((a) => a.qty > 0);

  let queueIdx = 0;
  let remainingInChunk = queue[0]?.qty ?? 0;

  return group.items.map((item) => {
    let needed = item.qty_transfer;
    const itemAllocations: Array<{ address_to: string; qty: number }> = [];

    while (needed > 0 && queueIdx < queue.length) {
      const chunk = queue[queueIdx];
      const take = Math.min(needed, remainingInChunk);
      if (take > 0) {
        itemAllocations.push({ address_to: chunk.address_to, qty: take });
        needed -= take;
        remainingInChunk -= take;
      }
      if (remainingInChunk <= 0) {
        queueIdx += 1;
        remainingInChunk = queue[queueIdx]?.qty ?? 0;
      }
    }

    return { id: item.id, chamber_to_id: chamberToId, allocations: itemAllocations };
  });
}

const TOKEN_LENGTH = 6;

function normalizeProductName(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function genId() {
  return `alloc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function AddressSearchInput({
  value,
  options,
  disabled,
  unit,
  bookedElsewhere,
  hasError,
  isDuplicate,
  onChange,
  onOpenRequest,
}: {
  value: string;
  options: PalletSlot[] | undefined;
  disabled: boolean;
  unit: string | null;
  bookedElsewhere: Set<string>;
  hasError: boolean;
  isDuplicate?: boolean;
  onChange: (address: string) => void;
  onOpenRequest?: () => void;
}) {
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);

  if (!open && query !== value) setQuery(value);

  function selectAddress(addr: string) {
    onChange(addr);
    setQuery(addr);
    setOpen(false);
  }

  const q = query.trim().toLowerCase();
  const filtered = (options ?? []).filter((s) => !q || s.address.toLowerCase().includes(q));

  return (
    <div>
      <input
        type="text"
        value={query}
        disabled={disabled}
        placeholder={
          disabled
            ? '-- pilih chamber dulu --'
            : options === undefined
              ? 'Memuat alamat…'
              : '🔍 Ketik untuk cari alamat…'
        }
        autoComplete="off"
        onFocus={() => {
          setOpen(true);
          onOpenRequest?.();
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          if (e.target.value.trim() === '') onChange('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && filtered.length === 1) {
            e.preventDefault();
            selectAddress(filtered[0].address);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="form-input w-full min-w-0 text-xs font-sans"
        style={
          isDuplicate
            ? { borderColor: 'var(--accent2)', color: 'var(--accent2)' }
            : hasError
              ? { borderColor: 'var(--warn)' }
              : undefined
        }
      />
      {open && !disabled && (
        <div
          className="mt-1 max-h-40 overflow-y-auto rounded-md text-xs"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          {options === undefined ? (
            <div className="px-2 py-1.5">
              <LoadingState small />
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-2 py-1.5" style={{ color: 'var(--dim)' }}>
              Tidak ada alamat cocok.
            </div>
          ) : (
            filtered.map((slot) => {
              const occupied = slot.is_occupied || (slot.item_count ?? 0) > 0;
              const statusText = occupied
                ? `terisi ${slot.total_qty ?? 0} ${unit ?? ''}`.trim()
                : 'kosong';
              const isSelected = slot.address.trim().toUpperCase() === value.trim().toUpperCase();
              const isBooked =
                bookedElsewhere.has(slot.address.trim().toUpperCase()) && !isSelected;
              return (
                <button
                  type="button"
                  key={slot.id}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectAddress(slot.address);
                  }}
                  className="w-full text-left px-2 py-1.5 flex items-center justify-between gap-2 hover:bg-white/5"
                  style={{ color: isSelected ? 'var(--accent2)' : undefined }}
                >
                  <span className="font-sans">{slot.address}</span>
                  <span
                    className="whitespace-nowrap"
                    style={{ color: isBooked ? 'var(--warn)' : 'var(--dim)' }}
                  >
                    {statusText}
                    {isBooked ? ' · dibooking' : ''}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

export default function TransferReceivePage() {
  const { data: session } = useSession();
  const { activeLocation, activeChamber, chambers, userRole, loading: chamberLoading } =
    useChamber();

  const [tokenInput, setTokenInput] = useState('');
  const [transfer, setTransfer] = useState<WarehouseTransfer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [groupAllocs, setGroupAllocs] = useState<GroupAllocMap>({});
  const [receivingNotes, setReceivingNotes] = useState('');
  const [qtyPerPallet, setQtyPerPallet] = useState<Record<string, string>>({});
  const [splitting, setSplitting] = useState<string | null>(null);

  const [chamberSlots, setChamberSlots] = useState<Record<string, PalletSlot[]>>({});

  // ── Master pemilik barang untuk dropdown penerimaan — diisi aktif + terdaftar
  //    di lokasi tujuan (sama seperti Barang Masuk). ──
  const [owners, setOwners] = useState<Owner[]>([]);
  useEffect(() => {
    if (!activeLocation?.id) {
      setOwners([]);
      return;
    }
    apiGet<Owner[]>('/api/owners', {
      active: 'true',
      location_id: activeLocation.id,
    })
      .then((rows) => setOwners(rows ?? []))
      .catch(() => setOwners([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLocation?.id]);

  const [weightById, setWeightById] = useState<Record<string, number>>({});
  const [weightByName, setWeightByName] = useState<Record<string, number>>({});

  async function loadProductWeights(): Promise<{
    byId: Record<string, number>;
    byName: Record<string, number>;
  }> {
    try {
      const products = await apiGet<Product[]>('/api/products');
      const byId: Record<string, number> = {};
      const byName: Record<string, number> = {};
      for (const p of products ?? []) {
        const w = p.berat_per_carton != null ? Number(p.berat_per_carton) : null;
        if (w == null || !Number.isFinite(w) || w <= 0) continue;
        byId[p.id] = w;
        const nameKey = normalizeProductName(p.name);
        if (nameKey) byName[nameKey] = w;
      }
      setWeightById(byId);
      setWeightByName(byName);
      return { byId, byName };
    } catch {
      return { byId: {}, byName: {} };
    }
  }

  function getGroupWeightFrom(
    g: ItemGroup,
    byId: Record<string, number>,
    byName: Record<string, number>,
  ): number | null {
    if (g.product_id && byId[g.product_id] != null) return byId[g.product_id];
    const nameKey = normalizeProductName(g.product_name);
    if (nameKey && byName[nameKey] != null) return byName[nameKey];
    return null;
  }

  function getGroupWeight(g: ItemGroup): number | null {
    return getGroupWeightFrom(g, weightById, weightByName);
  }

  function getGroupLevelRange(g: ItemGroup): LevelRange | null {
    return levelRangeForWeight(getGroupWeight(g));
  }

  async function ensureSlotAddresses(chamberId: string) {
    if (!chamberId || chamberSlots[chamberId]) return;
    try {
      const slots = await apiGet<PalletSlot[]>(`/api/pallet-slots?chamber_id=${chamberId}`);
      setChamberSlots((prev) => ({ ...prev, [chamberId]: slots ?? [] }));
    } catch {}
  }

  const localChambers = chambers.filter((c) => c.location_id === activeLocation?.id);
  const itemGroups = transfer ? groupTransferItems(transfer.items ?? []) : [];

  // ── Hitung frekuensi alamat yang telah diinput di seluruh baris alokasi pada sesi ini ──
  const addressCounts = new Map<string, number>();
  for (const allocGroup of Object.values(groupAllocs)) {
    for (const a of allocGroup.allocations) {
      const addr = a.address_to.trim().toUpperCase();
      if (addr) {
        addressCounts.set(addr, (addressCounts.get(addr) || 0) + 1);
      }
    }
  }

  function getAllocatedAddresses(chamberId: string, excludeGroupKey?: string): string[] {
    const addrs: string[] = [];
    for (const [key, alloc] of Object.entries(groupAllocs)) {
      if (key === excludeGroupKey) continue;
      if (alloc.chamber_to_id !== chamberId) continue;
      for (const a of alloc.allocations) {
        const trimmed = a.address_to.trim();
        if (trimmed) addrs.push(trimmed);
      }
    }
    return addrs;
  }

  async function lookupToken() {
    const token = tokenInput.trim().toUpperCase();
    if (token.length < TOKEN_LENGTH) return;
    setLoading(true);
    setError('');

    try {
      const data = await apiGet<WarehouseTransfer | null>(
        `/api/warehouse-transfers?token=${token}`,
      );

      if (!data) {
        setError('Token tidak ditemukan atau sudah tidak valid.');
        return;
      }
      if (data.status !== 'in_transit') {
        setError(`Transfer ini berstatus "${data.status}", bukan in_transit.`);
        return;
      }
      if (data.token_expires_at && new Date(data.token_expires_at) < new Date()) {
        setError('Token sudah kedaluwarsa.');
        return;
      }
      if (!activeLocation || data.to_location_id !== activeLocation.id) {
        setError(
          `Transfer ini ditujukan ke ${data.to_location?.name ?? 'gudang lain'}, bukan ${activeLocation?.name ?? 'gudang ini'}.`,
        );
        return;
      }

      setTransfer(data);

      const groups = groupTransferItems(data.items ?? []);
      const { byId: weightByIdNow, byName: weightByNameNow } = await loadProductWeights();
      if (activeChamber && groups.length) {
        const initMap: GroupAllocMap = {};
        const usedSoFar: string[] = [];
        for (const g of groups) {
          const levelRange = levelRangeForWeight(
            getGroupWeightFrom(g, weightByIdNow, weightByNameNow),
          );
          const slots = await recommendSlots(activeChamber.id, 1, usedSoFar, levelRange);
          const address = slots[0] ?? '';
          if (address) usedSoFar.push(address);
          initMap[g.key] = {
            chamber_to_id: activeChamber.id,
            allocations: [{ clientId: genId(), address_to: address, qty: g.totalQty }],
            discrepancyType: null,
            discrepancyNotes: '',
            ownerOverride: '',
          };
        }
        setGroupAllocs(initMap);
        ensureSlotAddresses(activeChamber.id);
      }
    } catch (e) {
      setError('Gagal lookup token: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setLoading(false);
    }
  }

  function updateChamber(groupKey: string, chamberId: string) {
    setGroupAllocs((prev) => ({
      ...prev,
      [groupKey]: {
        ...prev[groupKey],
        chamber_to_id: chamberId,
        allocations: prev[groupKey]?.allocations ?? [],
      },
    }));
    if (chamberId) ensureSlotAddresses(chamberId);
  }

  function updateOwner(groupKey: string, ownerId: string) {
    setGroupAllocs((prev) => ({
      ...prev,
      [groupKey]: { ...prev[groupKey], ownerOverride: ownerId },
    }));
  }

  function toggleDiscrepancy(groupKey: string, enabled: boolean) {
    setGroupAllocs((prev) => {
      const cur = prev[groupKey];
      if (!cur) return prev;
      return {
        ...prev,
        [groupKey]: {
          ...cur,
          discrepancyType: enabled ? (cur.discrepancyType ?? 'qty_short') : null,
          discrepancyNotes: enabled ? cur.discrepancyNotes : '',
        },
      };
    });
  }

  function setDiscrepancyType(groupKey: string, type: DiscrepancyType) {
    setGroupAllocs((prev) => {
      const cur = prev[groupKey];
      if (!cur) return prev;
      return { ...prev, [groupKey]: { ...cur, discrepancyType: type } };
    });
  }

  function setDiscrepancyNotes(groupKey: string, notes: string) {
    setGroupAllocs((prev) => {
      const cur = prev[groupKey];
      if (!cur) return prev;
      return { ...prev, [groupKey]: { ...cur, discrepancyNotes: notes } };
    });
  }

  function updateAllocation(
    groupKey: string,
    allocId: string,
    field: 'address_to' | 'qty',
    value: string,
  ) {
    setGroupAllocs((prev) => {
      const cur = prev[groupKey];
      if (!cur) return prev;
      const allocations = cur.allocations.map((a) => {
        if (a.clientId !== allocId) return a;
        if (field === 'qty') {
          const n = Number(value);
          return { ...a, qty: Number.isFinite(n) && n >= 0 ? n : 0 };
        }
        return { ...a, address_to: value };
      });
      return { ...prev, [groupKey]: { ...cur, allocations } };
    });
  }

  function addAllocationRow(groupKey: string) {
    setGroupAllocs((prev) => {
      const cur = prev[groupKey];
      if (!cur) return prev;
      return {
        ...prev,
        [groupKey]: {
          ...cur,
          allocations: [...cur.allocations, { clientId: genId(), address_to: '', qty: 0 }],
        },
      };
    });
  }

  function removeAllocationRow(groupKey: string, allocId: string) {
    setGroupAllocs((prev) => {
      const cur = prev[groupKey];
      if (!cur || cur.allocations.length <= 1) return prev;
      return {
        ...prev,
        [groupKey]: { ...cur, allocations: cur.allocations.filter((a) => a.clientId !== allocId) },
      };
    });
  }

  async function splitEvenly(group: ItemGroup, totalQty: number) {
    const groupKey = group.key;
    const cur = groupAllocs[groupKey];
    if (!cur?.chamber_to_id) {
      setError('Pilih chamber tujuan dulu sebelum membagi ke beberapa palet.');
      return;
    }
    const perPallet = Number(qtyPerPallet[groupKey]);
    if (!Number.isFinite(perPallet) || perPallet <= 0) {
      setError('Isi qty per palet terlebih dahulu (harus lebih dari 0).');
      return;
    }

    setSplitting(groupKey);
    setError('');
    try {
      const numPallets = Math.ceil(totalQty / perPallet);
      const exclude = getAllocatedAddresses(cur.chamber_to_id, groupKey);
      const levelRange = getGroupLevelRange(group);
      const slots = await recommendSlots(cur.chamber_to_id, numPallets, exclude, levelRange);
      const allocations: Allocation[] = [];
      let remaining = totalQty;
      for (let i = 0; i < numPallets; i++) {
        const qty = Math.min(perPallet, remaining);
        allocations.push({ clientId: genId(), address_to: slots[i] ?? '', qty });
        remaining -= qty;
      }
      setGroupAllocs((prev) => ({ ...prev, [groupKey]: { ...prev[groupKey], allocations } }));
    } finally {
      setSplitting(null);
    }
  }

  function validateBeforeSubmit(): string | null {
    if (!transfer) return 'Tidak ada transfer aktif.';
    if (!receivingNotes.trim()) return 'Isi catatan penerimaan terlebih dahulu.';
    const groups = itemGroups;
    if (groups.length === 0) return 'Transfer ini tidak memiliki item.';

    for (const g of groups) {
      const label = g.product_name || 'produk tanpa nama';
      const alloc = groupAllocs[g.key];
      const discrepancyType = alloc?.discrepancyType ?? null;

      if (discrepancyType && !alloc?.discrepancyNotes.trim()) {
        return `Isi keterangan temuan ketidaksesuaian untuk "${label}".`;
      }

      if (isNoReceiveDiscrepancy(discrepancyType)) continue;

      if (!alloc?.chamber_to_id) {
        return `Pilih chamber tujuan untuk "${label}".`;
      }
      if (!alloc.allocations.length) {
        return `Isi minimal 1 lokasi tujuan untuk "${label}".`;
      }
      for (let i = 0; i < alloc.allocations.length; i++) {
        const a = alloc.allocations[i];
        if (!a.address_to.trim()) {
          return `Isi alamat slot untuk "${label}" (lokasi ke-${i + 1}).`;
        }
        if (!Number.isFinite(a.qty) || a.qty <= 0) {
          return `Qty pada salah satu lokasi "${label}" (lokasi ke-${i + 1}) harus lebih dari 0.`;
        }
      }
      const total = alloc.allocations.reduce((s, a) => s + a.qty, 0);
      if (total <= 0) {
        return `Total qty diterima untuk "${label}" harus lebih dari 0.`;
      }
      if (total > g.totalQty && discrepancyType !== 'qty_over') {
        return `Total qty diterima untuk "${label}" (${total}) tidak boleh melebihi qty kirim (${g.totalQty}). Kalau barang datang lebih banyak dari surat jalan, tandai dulu sebagai temuan "Qty Lebih".`;
      }
      if (g.items.length > 1 && total < g.totalQty && !discrepancyType) {
        return `"${label}" berasal dari ${g.items.length} baris kirim berbeda — total qty diterima harus sama dengan total qty kirim (${g.totalQty}) agar semua baris tercatat lengkap. Kalau memang ada kekurangan, tandai dulu sebagai temuan ketidaksesuaian.`;
      }
    }
    return null;
  }

  function printReceivedLabels(labels: TransferReceivedLabel[]) {
    if (!labels.length) return;
    const userName = session?.user?.name || session?.user?.email || '-';
    printMultipleLabels(
      labels.map((l) => {
        const chamber = chambers.find((c) => c.id === l.chamber_to_id);
        const gudang =
          activeLocation && chamber
            ? `${activeLocation.name} — ${chamber.code}`
            : (activeLocation?.name ?? '—');
        return {
          serialNo: l.serial_no,
          gudang,
          produk: l.product_name || '—',
          qty: l.qty,
          satuan: l.unit || '',
          exp: l.exp_date || '',
          alamat: l.address,
          status: l.status,
          batch: l.batch_no || undefined,
          pemilik: l.owner_code || undefined,
          created_by: userName,
          printed_by: userName,
        };
      }),
    );
  }

  async function handleReceive() {
    if (!transfer || !session?.user?.id) return;

    const validationError = validateBeforeSubmit();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const itemsPayload = itemGroups.flatMap((g) => {
        const alloc = groupAllocs[g.key];
        const discrepancyType = alloc?.discrepancyType ?? null;
        const discrepancyNotes = alloc?.discrepancyNotes.trim() || null;
        // Override pemilik dari dropdown grup ini: eksplisit (operator memilih)
        // atau seragam dari baris transfer. Campuran tetap null → tiap baris
        // tetap ikut pemilik bawaannya masing-masing.
        const resolvedOwner = alloc?.ownerOverride || groupUniformOwner(g) || null;

        if (isNoReceiveDiscrepancy(discrepancyType)) {
          return g.items.map((item) => ({
            id: item.id,
            chamber_to_id: alloc?.chamber_to_id || '',
            allocations: [],
            discrepancy_type: discrepancyType,
            discrepancy_notes: discrepancyNotes,
            owner_id: resolvedOwner,
          }));
        }

        return distributeGroupToItems(g, alloc).map((it) => ({
          ...it,
          discrepancy_type: discrepancyType,
          discrepancy_notes: discrepancyNotes,
          owner_id: resolvedOwner,
        }));
      });
      const { labels } = await confirmTransferIn(transfer.id, itemsPayload, receivingNotes.trim());
      printReceivedLabels(labels);
      setSuccess(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Terjadi kesalahan');
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setSuccess(false);
    setTransfer(null);
    setTokenInput('');
    setGroupAllocs({});
    setQtyPerPallet({});
    setReceivingNotes('');
    setError('');
  }

  if (chamberLoading) {
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <LoadingState small />
      </div>
    );
  }

  if (userRole === 'operator') {
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">🚫</div>
        <div className="font-semibold">Akses ditolak</div>
        <div className="text-xs mt-1">
          Operator hanya bisa melihat riwayat pindah gudang. Halaman Terima tidak tersedia untuk
          role ini.
        </div>
        <Link
          href="/pindahgudang/history"
          className="inline-block mt-4 px-4 py-2 rounded-md text-sm font-semibold"
          style={{
            background: 'rgb(var(--accent-rgb) / .1)',
            border: '1px solid var(--accent)',
            color: 'var(--accent)',
          }}
        >
          Buka Riwayat Pindah Gudang
        </Link>
      </div>
    );
  }

  if (success) {
    return (
      <div className="p-6 max-w-lg mx-auto text-center">
        <div
          className="rounded-xl p-8"
          style={{ background: 'rgba(0,255,157,.08)', border: '2px solid var(--accent2)' }}
        >
          <div className="text-5xl mb-4">🎉</div>
          <div className="text-xl font-bold mb-2" style={{ color: 'var(--accent2)' }}>
            Barang berhasil diterima!
          </div>
          <div className="text-sm mb-6" style={{ color: 'var(--dim)' }}>
            Stok telah diperbarui di {activeLocation?.name}.
          </div>
          <button
            onClick={reset}
            className="px-6 py-2 rounded-md text-sm font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .1)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            Terima Transfer Lain
          </button>
        </div>
      </div>
    );
  }

  if (!activeLocation) {
    return (
      <LoadingState />
    );
  }

  return (
    <div className="p-6 space-y-5">
      <div>
        <h1
          className="text-base font-bold tracking-widest uppercase"
          style={{ color: 'var(--accent)' }}
        >
          Pindah Gudang — Penerimaan
        </h1>
        <p className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
          Gudang: <span style={{ color: 'var(--accent2)' }}>{activeLocation.name}</span>
        </p>
      </div>

      {!transfer && (
        <div
          className="rounded-lg p-5 max-w-lg mx-auto"
          style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
        >
          <label
            className="block text-[11px] uppercase tracking-widest mb-2"
            style={{ color: 'var(--dim)' }}
          >
            Masukkan Kode Token
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value.toUpperCase().slice(0, TOKEN_LENGTH))}
              className="form-input flex-1 text-center font-sans text-2xl tracking-widest font-bold uppercase"
              onKeyDown={(e) => e.key === 'Enter' && lookupToken()}
              maxLength={TOKEN_LENGTH}
            />
            <button
              onClick={lookupToken}
              disabled={loading || tokenInput.length < TOKEN_LENGTH}
              className="px-5 py-2 rounded-md text-sm font-bold"
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--accent2)',
                color: 'var(--accent2)',
                opacity: loading || tokenInput.length < TOKEN_LENGTH ? 0.5 : 1,
              }}
            >
              {loading ? '...' : 'Cek'}
            </button>
          </div>
          {error && (
            <div
              className="mt-3 p-3 rounded text-xs"
              style={{
                background: 'rgba(255,92,53,.08)',
                border: '1px solid var(--accent3)',
                color: 'var(--accent3)',
              }}
            >
              ⚠️ {error}
            </div>
          )}
        </div>
      )}

      {transfer && (
        <>
          <div
            className="rounded-lg p-4"
            style={{ background: 'var(--bg)', border: 'var(--border)' }}
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs font-bold font-sans" style={{ color: 'var(--accent)' }}>
                  {transfer.transfer_code}
                </div>
                <div className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
                  Dari: <strong>{transfer.from_location?.name ?? transfer.from_location_id}</strong>
                </div>
                {transfer.notes && (
                  <div className="text-xs mt-1" style={{ color: 'var(--dim)' }}>
                    Catatan: {transfer.notes}
                  </div>
                )}
              </div>
              <span
                className="px-2 py-1 rounded text-[11px] font-bold whitespace-nowrap"
                style={{
                  background: 'var(--bg)',
                  border: '1px solid var(--dim)',
                  color: 'var(--dim)',
                }}
              >
                🚚 In Transit
              </span>
            </div>
          </div>

          <div
            className="rounded-lg p-4"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <label
              className="block text-[11px] uppercase tracking-widest mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Catatan Penerimaan <span style={{ color: 'var(--accent3)' }}>*</span>
            </label>
            <input
              type="text"
              value={receivingNotes}
              onChange={(e) => setReceivingNotes(e.target.value)}
              required
              placeholder="(No. Ref / catatan penerimaan, mis. No. SJ atau catatan tambahan)"
              title="Catatan dari gudang penerima, setara No. Ref pada Barang Masuk"
              className="form-input w-full text-xs"
            />
          </div>

          <div className="rounded-lg overflow-hidden" style={{ border: '1px solid var(--border)' }}>
            <div
              className="px-4 py-2 text-[11px] font-bold uppercase tracking-widest"
              style={{ background: 'var(--header)', color: 'var(--text2)' }}
            >
              Barang yang diterima ({itemGroups.length} produk · {transfer.items?.length ?? 0} baris
              kirim)
            </div>

            {itemGroups.map((g) => {
              const alloc = groupAllocs[g.key] ?? {
                chamber_to_id: activeChamber?.id ?? '',
                allocations: [],
                discrepancyType: null,
                discrepancyNotes: '',
                ownerOverride: '',
              };
              // Pemilik seragam grup ini (seluruh baris satu pemilik, atau kosong):
              // ditampilkan sebagai default dropdown; campuran tetap kosong biar
              // operator eksplisit memilih (atau biarkan ikut asal per baris).
              const groupDefaultOwner = groupUniformOwner(g);
              const effectiveOwner = (alloc.ownerOverride || groupDefaultOwner || '') as string;
              const discrepancyType = alloc.discrepancyType;
              const noReceive = isNoReceiveDiscrepancy(discrepancyType);
              const totalAllocated = alloc.allocations.reduce((s, a) => s + (a.qty || 0), 0);
              const overAllocated = totalAllocated > g.totalQty && discrepancyType !== 'qty_over';
              const isPartial = !overAllocated && totalAllocated > 0 && totalAllocated < g.totalQty;
              const mustReceiveFull = g.items.length > 1;

              const groupWeight = getGroupWeight(g);
              const levelRange = levelRangeForWeight(groupWeight);
              const chamberObj = chambers.find((c) => c.id === alloc.chamber_to_id);

              const slotsForChamber = alloc.chamber_to_id
                ? chamberSlots[alloc.chamber_to_id]
                : undefined;

              const bookedElsewhere = new Set(
                getAllocatedAddresses(alloc.chamber_to_id, g.key).map((addr) =>
                  addr.trim().toUpperCase(),
                ),
              );
              return (
                <div
                  key={g.key}
                  className="p-4"
                  style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}
                >
                  <div className="flex items-start justify-between mb-3 flex-wrap gap-2">
                    <div>
                      <div className="text-sm font-semibold">{g.product_name || '—'}</div>
                      <div className="text-[11px] uppercase tracking-widest mt-0.5" style={{ color: 'var(--dim)' }}>
                        Pemilik:{' '}
                        {(() => {
                          const codes = Array.from(
                            new Set(
                              (g.items ?? []).map((i) => i.owner_code).filter(Boolean) as string[],
                            ),
                          );
                          if (g.ownerIds.length === 0) {
                            return <span style={{ color: 'var(--warn)' }}>belum ada (pakai default)</span>;
                          }
                          if (codes.length > 1) {
                            return <span style={{ color: 'var(--warn)' }}>campuran ({codes.join(', ')})</span>;
                          }
                          return <span style={{ color: 'var(--accent2)' }}>{codes[0] ?? '—'}</span>;
                        })()}
                      </div>
                      <div className="text-xs" style={{ color: 'var(--dim)' }}>
                        {g.sku ?? '—'}
                        {g.expDates.length === 1 && <> · Exp: {g.expDates[0]}</>}
                        {g.expDates.length > 1 && (
                          <> · Exp: bervariasi ({g.expDates.length} batch)</>
                        )}
                        {g.hasManual && (
                          <span
                            className="ml-1.5 px-1 py-0.5 rounded text-[11px] font-bold"
                            style={{
                              background: 'rgba(255,194,53,.12)',
                              border: '1px solid var(--warn)',
                              color: 'var(--warn)',
                            }}
                          >
                            Manual
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--dim)' }}>
                        {levelRange ? (
                          <span
                            className="px-1.5 py-0.5 rounded font-semibold"
                            style={{
                              background: 'rgb(var(--accent-rgb) / .08)',
                              border: '1px solid var(--accent)',
                              color: 'var(--accent)',
                            }}
                          >
                            ⚖️ {groupWeight}kg/karton → {levelRange.label}
                          </span>
                        ) : (
                          <span className="italic">
                            ⚠️ Berat produk belum ada di master — alokasi tidak dibatasi level
                          </span>
                        )}
                      </div>
                    </div>
                    <div
                      className="font-sans font-bold text-sm"
                      style={{ color: 'var(--accent3)' }}
                    >
                      {g.totalQty} {g.unit}
                    </div>
                  </div>

                  {/* Kondisi barang: sesuai / tidak sesuai surat jalan */}
                  <div className="flex items-center gap-2 mb-3 flex-wrap">
                    <span
                      className="text-[11px] uppercase tracking-widest"
                      style={{ color: 'var(--dim)' }}
                    >
                      Kondisi Barang:
                    </span>
                    <div
                      className="inline-flex rounded-md overflow-hidden"
                      style={{ border: '1px solid var(--text)' }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleDiscrepancy(g.key, false)}
                        className="px-2.5 py-1 text-[11px] font-bold"
                        style={{
                          background: !discrepancyType ? 'rgba(0,255,157,.12)' : 'transparent',
                          color: !discrepancyType ? 'var(--accent3)' : 'var(--dim)',
                        }}
                      >
                        ✅ Sesuai
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleDiscrepancy(g.key, true)}
                        className="px-2.5 py-1 text-[11px] font-bold"
                        style={{
                          background: discrepancyType ? 'rgba(255,92,53,.12)' : 'transparent',
                          color: discrepancyType ? 'var(--accent2)' : 'var(--dim)',
                          borderLeft: '1px solid var(--border)',
                        }}
                      >
                        ⚠️ Tidak Sesuai
                      </button>
                    </div>
                  </div>

                  {discrepancyType && (
                    <div
                      className="mb-3 p-3 rounded-md space-y-2"
                      style={{
                        background: 'rgba(255,92,53,.06)',
                        border: '1px solid var(--accent2)',
                      }}
                    >
                      <div>
                        <label
                          className="block text-[11px] uppercase tracking-widest mb-1"
                          style={{ color: 'var(--dim)' }}
                        >
                          Jenis Ketidaksesuaian <span style={{ color: 'var(--accent3)' }}>*</span>
                        </label>
                        <select
                          value={discrepancyType}
                          onChange={(e) =>
                            setDiscrepancyType(g.key, e.target.value as DiscrepancyType)
                          }
                          className="form-input w-full text-xs"
                        >
                          {DISCREPANCY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          className="block text-[11px] uppercase tracking-widest mb-1"
                          style={{ color: 'var(--dim)' }}
                        >
                          Keterangan Temuan <span style={{ color: 'var(--accent3)' }}>*</span>
                        </label>
                        <textarea
                          value={alloc.discrepancyNotes}
                          onChange={(e) => setDiscrepancyNotes(g.key, e.target.value)}
                          rows={2}
                          placeholder="mis. Fisik 45 karton, SJ tertulis 50 karton — selisih 5 karton tidak ada di armada."
                          className="form-text-area w-full text-xs"
                        />
                      </div>
                      {noReceive && (
                        <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
                          ℹ️ Barang ini tidak akan dicatat masuk ke inventory — hanya dicatat
                          sebagai temuan pada riwayat transfer.
                        </div>
                      )}
                    </div>
                  )}

                  {!noReceive && (
                    <>
                      {/* Chamber tujuan + pemilik barang + kontrol pembagian palet */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
                        <div>
                          <label
                            className="block text-[11px] uppercase tracking-widest mb-1"
                            style={{ color: 'var(--dim)' }}
                          >
                            Chamber <span style={{ color: 'var(--accent3)' }}>*</span>
                          </label>
                          <select
                            value={alloc.chamber_to_id}
                            onChange={(e) => updateChamber(g.key, e.target.value)}
                            className="form-input w-full text-xs"
                          >
                            <option value="">-- Pilih --</option>
                            {localChambers.map((ch) => (
                              <option key={ch.id} value={ch.id}>
                                {ch.code}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            className="block text-[11px] uppercase tracking-widest mb-1"
                            style={{ color: 'var(--dim)' }}
                          >
                            Pemilik Barang
                          </label>
                          <select
                            value={effectiveOwner}
                            onChange={(e) => updateOwner(g.key, e.target.value)}
                            className="form-input w-full text-xs"
                          >
                            <option value="">-- Ikut asal (pemilik bawaan) --</option>
                            {owners.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.code} — {o.name}
                                {o.is_default ? ' (default)' : ''}
                              </option>
                            ))}
                          </select>
                          {g.ownerIds.length > 1 && (
                            <div className="mt-0.5 text-[10px]" style={{ color: 'var(--warn)' }}>
                              Grup ini campuran pemilik — pilihan Anda diterapkan ke semua baris
                              grup.
                            </div>
                          )}
                        </div>
                        <div>
                          <label
                            className="block text-[11px] uppercase tracking-widest mb-1"
                            style={{ color: 'var(--dim)' }}
                          >
                            Qty per Palet
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={qtyPerPallet[g.key] ?? ''}
                            onChange={(e) =>
                              setQtyPerPallet((prev) => ({ ...prev, [g.key]: e.target.value }))
                            }
                            placeholder={`mis. 50 ${g.unit}/palet`}
                            className="form-input w-full text-xs"
                          />
                        </div>
                        <div className="flex items-end">
                          <button
                            type="button"
                            onClick={() => splitEvenly(g, g.totalQty)}
                            disabled={splitting === g.key}
                            title="Bagi total qty produk ini ke beberapa palet berdasarkan qty per palet"
                            className="w-full py-2 rounded-md text-xs font-bold"
                            style={{
                              background: 'rgb(var(--accent-rgb) / .1)',
                              border: '1px solid var(--accent)',
                              color: 'var(--accent)',
                              opacity: splitting === g.key ? 0.6 : 1,
                            }}
                          >
                            {splitting === g.key ? '⏳ Membagi...' : '🔀 Bagi ke Beberapa Palet'}
                          </button>
                        </div>
                      </div>

                      {/* Daftar alokasi (1 baris = 1 palet/slot) dengan CSS Grid Eksplisit */}
                      <div className="space-y-1.5">
                        {alloc.allocations.map((a, idx) => {
                          const trimmedAddr = a.address_to.trim().toUpperCase();
                          const isDuplicateAddress =
                            Boolean(trimmedAddr) && (addressCounts.get(trimmedAddr) ?? 0) > 1;

                          const rowLevel = getAddressLevel(
                            a.address_to,
                            chamberObj?.address_format,
                          );
                          const rowOutOfRange =
                            Boolean(a.address_to.trim()) &&
                            !isLevelWithinRange(rowLevel, levelRange);
                          return (
                            <div key={a.clientId}>
                              <div className="grid grid-cols-[auto_1fr_6rem_auto_auto] items-start gap-2">
                                <span
                                  className="text-[11px] w-5 text-center mt-2"
                                  style={{ color: 'var(--dim)' }}
                                >
                                  {idx + 1}
                                </span>
                                <AddressSearchInput
                                  value={a.address_to}
                                  options={slotsForChamber}
                                  disabled={!alloc.chamber_to_id}
                                  unit={g.unit}
                                  bookedElsewhere={bookedElsewhere}
                                  hasError={rowOutOfRange}
                                  isDuplicate={isDuplicateAddress}
                                  onOpenRequest={() =>
                                    alloc.chamber_to_id && ensureSlotAddresses(alloc.chamber_to_id)
                                  }
                                  onChange={(addr) =>
                                    updateAllocation(g.key, a.clientId, 'address_to', addr)
                                  }
                                />
                                <input
                                  type="number"
                                  min={0}
                                  value={a.qty}
                                  onChange={(e) =>
                                    updateAllocation(g.key, a.clientId, 'qty', e.target.value)
                                  }
                                  className="form-input w-full text-center text-xs"
                                />
                                <span
                                  className="text-xs whitespace-nowrap mt-2"
                                  style={{ color: 'var(--dim)' }}
                                >
                                  {g.unit}
                                </span>
                                {alloc.allocations.length > 1 ? (
                                  <button
                                    type="button"
                                    onClick={() => removeAllocationRow(g.key, a.clientId)}
                                    title="Hapus lokasi ini"
                                    className="text-sm px-1 mt-1"
                                    style={{ color: 'var(--accent2)' }}
                                  >
                                    ✕
                                  </button>
                                ) : (
                                  <div className="w-4" />
                                )}
                              </div>
                              {isDuplicateAddress && (
                                <div
                                  className="text-[11px] pl-7 mt-0.5"
                                  style={{ color: 'var(--accent2)' }}
                                >
                                  ⚠️ Peringatan Duplikasi Alamat. Alamat slot ini sudah diinput
                                  sebelumnya.
                                </div>
                              )}
                              {rowOutOfRange && (
                                <div
                                  className="text-[11px] pl-7 mt-0.5"
                                  style={{ color: 'var(--accent2)' }}
                                >
                                  ⚠️ Level {rowLevel ?? '?'} tidak sesuai rekomendasi (
                                  {levelRange?.label}) untuk berat karton produk ini.
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={() => addAllocationRow(g.key)}
                        className="mt-2 text-[11px] font-semibold"
                        style={{ color: 'var(--accent)' }}
                      >
                        + Tambah Lokasi
                      </button>

                      <div
                        className="mt-2 text-[11px]"
                        style={{
                          color: overAllocated
                            ? 'var(--accent3)'
                            : isPartial
                              ? 'var(--warn)'
                              : 'var(--dim)',
                        }}
                      >
                        Total dialokasikan: <strong>{totalAllocated}</strong> / {g.totalQty}{' '}
                        {g.unit}
                        {overAllocated && ' — melebihi qty kirim!'}
                        {discrepancyType === 'qty_over' &&
                          totalAllocated > g.totalQty &&
                          ' — kelebihan dicatat sebagai temuan.'}
                        {isPartial &&
                          !mustReceiveFull &&
                          !discrepancyType &&
                          ' — diterima sebagian, sisa akan tercatat sebagai selisih.'}
                        {isPartial &&
                          mustReceiveFull &&
                          !discrepancyType &&
                          ' — produk ini berasal dari beberapa baris kirim, harus diterima penuh.'}
                        {isPartial && discrepancyType && ' — kekurangan dicatat sebagai temuan.'}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {error && (
            <div
              className="p-3 rounded text-xs"
              style={{
                background: 'rgba(255,92,53,.08)',
                border: '1px solid var(--accent3)',
                color: 'var(--accent3)',
              }}
            >
              ⚠️ {error}
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={reset}
              className="px-4 py-2 rounded-md text-sm"
              style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
            >
              Batal
            </button>
            <button
              onClick={handleReceive}
              disabled={loading}
              className="flex-1 py-2 rounded-md text-sm font-bold"
              style={{
                background: 'rgba(0,255,157,.12)',
                border: '2px solid var(--accent3)',
                color: 'var(--accent3)',
                opacity: loading ? 0.6 : 1,
              }}
            >
              {loading ? '⏳ Memproses...' : `✅ Konfirmasi Terima (${itemGroups.length} produk)`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
