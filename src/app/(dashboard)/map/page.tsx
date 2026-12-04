'use client';
export const dynamic = 'force-dynamic';
import { useRef, useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import nextDynamic from 'next/dynamic';
import { useSession } from 'next-auth/react';
import { apiGet, apiPatch } from '@/lib/api';
import type { SlotMap } from '@/types';
import { format } from 'date-fns';
import { id } from 'date-fns/locale';
import { printLabel } from '@/lib/printLabel';
import { toPng } from 'html-to-image';
import { useChamber } from '@/context/ChamberContext';
import { parseAddress } from '@/lib/addressUtils';
import LoadingState from '@/components/LoadingState';
import { ListFilter, Search } from 'lucide-react';
import MapMenuDropdown from '@/components/MapMenuDropdown';
import { DEFAULT_MAP_COLORS, normalizeMapColors, type MapColors } from '@/lib/mapColors';

// Canvas WebGL (react-three-fiber) hanya boleh render di browser, jadi
// di-load dengan ssr:false supaya tidak dieksekusi saat server-side render.
const WarehouseMap3D = nextDynamic(() => import('@/components/map/WarehouseMap3D'), {
  ssr: false,
  loading: () => <LoadingState label="Menyiapkan tampilan 3D..." />,
});

// ─── Extended SlotMap dengan SKU dan multiple items ──────────────────────────
type SlotItem = {
  serial_no: string | null;
  product_name: string | null;
  qty: number | null;
  unit: string | null;
  exp_date: string | null;
  category_name: string | null;
  category_color: string | null;
  sku: string | null;
  product_status?: string | null;
  created_by_name?: string | null;
  owner_code?: string | null;
  owner_name?: string | null;
};

type SlotMapEx = SlotMap & {
  sku?: string | null;
  created_by_name?: string | null;
  inventories: SlotItem[];
  total_qty: number;
  item_count: number;
};

export default function MapPage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel } = useChamber();
  const [slots, setSlots] = useState<SlotMapEx[]>([]);
  const [racks, setRacks] = useState<{ id: number | string; plongs: number }[]>([]);
  const [filter, setFilter] = useState<number | string | 'all'>('all');
  const [selected, setSelected] = useState<SlotMapEx | null>(null);
  // ── Index item mana yang dianggap "item utama" untuk ditampilkan di detail
  // & jadi acuan cetak label default. Default-nya item pertama (index 0),
  // tapi user bisa ganti lewat tombol "Jadikan Utama" di daftar item. Ini
  // murni pilihan tampilan di sisi client, tidak mengubah data di database. ──
  const [mainItemIdx, setMainItemIdx] = useState(0);
  const [tooltip, setTooltip] = useState<{
    slot: SlotMapEx;
    x: number;
    y: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [mapZoom, setMapZoom] = useState(100); // Zoom level untuk map
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d'); // Toggle denah 2D / 3D
  const [mapColors, setMapColors] = useState<MapColors>(DEFAULT_MAP_COLORS);

  // Muat preferensi dari profil (tersinkron lintas perangkat)
  useEffect(() => {
    let cancelled = false;
    apiGet('/api/profiles')
      .then((p: any) => {
        if (cancelled) return;
        setMapColors(normalizeMapColors(p?.map_colors));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Simpan dengan debounce supaya geser color-picker tidak membanjiri server
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    },
    [],
  );

  const persistMapColors = (colors: MapColors) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      apiPatch('/api/profiles', { map_colors: colors }).catch(() => {});
    }, 400);
  };

  const updateMapColor = (key: keyof MapColors, value: string) => {
    setMapColors((prev) => {
      const next = { ...prev, [key]: value };
      persistMapColors(next);
      return next;
    });
  };

  const resetMapColors = () => {
    const defaults = { ...DEFAULT_MAP_COLORS };
    setMapColors(defaults);
    persistMapColors(defaults);
  };

  // ── Filter produk / SKU (1 kolom: product_name OR sku) ───────────────
  const [filterProd, setFilterProd] = useState(''); // nilai terpilih (nama produk ATAU SKU)
  const [prodOptions, setProdOptions] = useState<string[]>([]); // unique product names
  const [skuOptions, setSkuOptions] = useState<string[]>([]); // unique SKUs
  const [searchQuery, setSearchQuery] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);

  const inputWrapRef = useRef<HTMLDivElement>(null);
  const mapPointerRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startScrollLeft: number;
    direction: 'x' | null;
  } | null>(null);
  const suppressMapClickRef = useRef(false);
  const mapImageRef = useRef<HTMLDivElement>(null);
  const [dropdownPos, setDropdownPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const chamberType = activeChamber?.layout_config?.type || 'legacy';

  // Jarak peta 2D. Format legacy membagi 1 slot (gaya Jombang) menjadi 4 sub-slot
  // (A–D) per plong, jadi butuh kolom plong lebih lebar serta celah antar plong dan
  // antar slot yang lebih besar. Ubah angka di bawah ini untuk menyesuaikan jarak.
  const isLegacyLayout = chamberType === 'legacy';
  const MAP_SPACING = isLegacyLayout
    ? {
        plongGap: 16, // px jarak antar plong
        subGap: 5, // px jarak antar slot (sub A–D) dalam satu plong
        levelGap: 8, // px jarak antar level (baris vertikal)
        subWidth: 22, // px lebar minimum tiap slot
        subHeight: 18, // px tinggi tiap slot
      }
    : { plongGap: 6, subGap: 2, levelGap: 6, subWidth: 8, subHeight: 16 };

  function getRackLabel(rackId: number | string) {
    if (rackId === 0) return 'FL';
    const num = typeof rackId === 'number' ? rackId : Number(rackId);
    if (chamberType === 'legacy') return num;
    if (!isNaN(num) && num >= 1) return String.fromCharCode(64 + num);
    return rackId;
  }

  const loadSlots = useCallback(async () => {
    if (!activeChamber) return;
    setLoading(true);

    // 1. Fetch data slot & inventory
    const allData = await apiGet('/api/pallet-slots', {
      chamber_id: activeChamber.id,
      with_inventory: 'true',
      limit: '100000',
    });

    // 2. Grouping data JOIN yang flat berdasarkan ID slot unik
    const slotsMap = new Map<string | number, SlotMapEx>();
    const allSkus = new Set<string>();

    (allData || []).forEach((s: any) => {
      const slotId = s.id;
      const hasInv = !!s.serial_no;

      if (s.sku) allSkus.add(s.sku);

      const singleItem: SlotItem | null = hasInv
        ? {
            serial_no: s.serial_no || null,
            product_name: s.product_name || null,
            qty: s.qty || null,
            unit: s.unit || null,
            exp_date: s.exp_date || null,
            category_name: s.category_name || null,
            category_color: s.category_color || null,
            sku: s.sku || null,
            product_status: s.product_status || null,
            created_by_name: s.created_by_name || null,
            owner_code: s.owner_code || null,
            owner_name: s.owner_name || null,
          }
        : null;

      if (!slotsMap.has(slotId)) {
        slotsMap.set(slotId, {
          id: s.id,
          rack_id: s.rack_number,
          rack_number: s.rack_number,
          plong: s.plong,
          level: s.level,
          sub: s.sub,
          address: s.address,
          is_occupied: hasInv,
          zone: s.zone ?? null,
          serial_no: s.serial_no || null,
          product_name: s.product_name || null,
          qty: s.qty || null,
          unit: s.unit || null,
          exp_date: s.exp_date || null,
          category_name: s.category_name || null,
          category_color: s.category_color || null,
          sku: s.sku || null,
          created_by_name: s.created_by_name || null,
          inventories: singleItem ? [singleItem] : [],
          total_qty: 0,
          item_count: 0,
        });
      } else if (singleItem) {
        slotsMap.get(slotId)!.inventories.push(singleItem);
      }
    });

    // 3. Fetch aturan konversi unit untuk semua SKU yang ditemukan secara async
    const conversionRulesMap = new Map<string, any[]>();
    await Promise.all(
      Array.from(allSkus).map(async (sku) => {
        try {
          const conversions = await apiGet('/api/unit-conversions', { sku });
          if (Array.isArray(conversions) && conversions.length > 0) {
            conversionRulesMap.set(sku, conversions);
          }
        } catch (err) {
          console.error(`Gagal mengambil konversi untuk SKU: ${sku}`, err);
        }
      }),
    );

    // 4. Helper function: Konversi Qty ke Karton/Ctn
    function convertToCartons(qty: number, unit: string | null, sku: string | null): number {
      if (!qty || qty <= 0) return 0;
      if (!unit) return qty;

      const lowerUnit = unit.toLowerCase().trim();

      // Jika sudah satuan Karton / Ctn / Box / Dus
      if (
        lowerUnit.includes('karton') ||
        lowerUnit.includes('ctn') ||
        lowerUnit.includes('box') ||
        lowerUnit.includes('dus')
      ) {
        return qty;
      }

      // Cari aturan konversi dari API
      const rules = sku ? conversionRulesMap.get(sku) : null;
      if (rules && rules.length > 0) {
        // Cari baris konversi yang cocok dengan unit saat ini (misal: unit 'Pack')
        const matchingRule = rules.find((r) => {
          const fromU = (r.from_unit || r.unit_from || '').toLowerCase();
          const toU = (r.to_unit || r.unit_to || '').toLowerCase();
          return (
            fromU.includes(lowerUnit) ||
            toU.includes(lowerUnit) ||
            r.unit_name?.toLowerCase().includes(lowerUnit)
          );
        });

        if (matchingRule) {
          // Ambil multiplier / conversion_rate / multiplier_factor
          const factor =
            matchingRule.conversion_rate || matchingRule.multiplier || matchingRule.factor || 1;

          if (factor > 1) {
            // Jika konversi 1 Karton = 12 Pack, maka Qty Pack / 12
            return Math.floor(qty / factor);
          }
        }
      }

      // Fallback jika tidak ditemukan aturan di API dan satuannya Pack/Pcs:
      // Abaikan agar tidak merusak total hitungan karton
      if (lowerUnit.includes('pack') || lowerUnit.includes('pcs')) {
        return 0;
      }

      return qty;
    }

    // 5. Kalkulasi akhir total_qty dan item_count per slot unik
    const mapped: SlotMapEx[] = Array.from(slotsMap.values()).map((slot) => {
      const computedTotalQty = slot.inventories.reduce(
        (sum, inv) => sum + convertToCartons(inv.qty || 0, inv.unit, inv.sku),
        0,
      );

      return {
        ...slot,
        total_qty: computedTotalQty,
        item_count: slot.inventories.length,
        is_occupied: slot.inventories.length > 0,
      };
    });

    setSlots(mapped);

    // Filter Racks & Unique Options
    // Rak yang punya konten selain slot koridor — koridor digambar inline di
    // strip, jadi rak 0 yang isinya hanya koridor tidak perlu baris kosong.
    const rackSource = (allData || []).filter(
      (s: any) => !(typeof s.zone === 'string' && s.zone.startsWith('corridor:')),
    );
    const rackMap: Record<string, number> = {};
    rackSource.forEach((s: any) => {
      const key = String(s.rack_number);
      if (!rackMap[key] || s.plong > rackMap[key]) rackMap[key] = s.plong;
    });

    setRacks(
      Object.entries(rackMap)
        .map(([id, plongs]) => ({
          id: isNaN(Number(id)) ? id : Number(id),
          plongs,
        }))
        .sort((a, b) => {
          const aNum = typeof a.id === 'number' ? a.id : parseFloat(String(a.id));
          const bNum = typeof b.id === 'number' ? b.id : parseFloat(String(b.id));
          if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
          return String(a.id).localeCompare(String(b.id));
        }),
    );

    const uniqueProds = Array.from(
      new Set(
        mapped.flatMap((s) => s.inventories.map((i) => i.product_name)).filter(Boolean) as string[],
      ),
    ).sort();

    const uniqueSkus = Array.from(
      new Set(mapped.flatMap((s) => s.inventories.map((i) => i.sku)).filter(Boolean) as string[]),
    ).sort();

    setProdOptions(uniqueProds);
    setSkuOptions(uniqueSkus);
    setLoading(false);
  }, [activeChamber]);

  useEffect(() => {
    if (activeChamber) {
      loadSlots();
      setFilter('all');
      setSelected(null);
      setFilterProd('');
      setSearchQuery('');
    }
  }, [activeChamber, loadSlots]);

  // ── Popup detail slot: tutup dengan tombol Escape & kunci scroll halaman
  // selama popup terbuka. ──
  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [selected]);

  // ── Highlight logic (match: product_name OR sku di slot utama maupun item lain) ──────────────────────────
  const normalizeMatchValue = (value: string | null | undefined) =>
    (value || '').trim().toLowerCase();

  const slotMatchesFilter = (slot: SlotMapEx, filterValue: string) => {
    const normalizedFilter = normalizeMatchValue(filterValue);
    if (!normalizedFilter) return false;

    return (
      normalizeMatchValue(slot.sku) === normalizedFilter ||
      normalizeMatchValue(slot.product_name) === normalizedFilter ||
      (slot.inventories || []).some((inv) => {
        const invSku = normalizeMatchValue(inv.sku);
        const invProduct = normalizeMatchValue(inv.product_name);
        return invSku === normalizedFilter || invProduct === normalizedFilter;
      })
    );
  };

  const highlightedSlotIds = filterProd
    ? new Set(slots.filter((s) => slotMatchesFilter(s, filterProd)).map((s) => s.id))
    : new Set<string>();

  // Dropdown options (gabung sku + product_name) sesuai query
  const joinedOptions = Array.from(new Set([...prodOptions, ...skuOptions]));
  const filteredOptions = joinedOptions.filter((o) =>
    o.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const highlightCount = highlightedSlotIds.size;

  useEffect(() => {
    if ((showDropdown && filteredOptions.length > 0) || (showDropdown && searchQuery)) {
      if (inputWrapRef.current) {
        const rect = inputWrapRef.current.getBoundingClientRect();
        setDropdownPos({
          top: rect.bottom + 4,
          left: rect.left,
          width: rect.width,
        });
      }
    }
  }, [showDropdown, filteredOptions.length, searchQuery]);

  function clearFilter() {
    setFilterProd('');
    setSearchQuery('');
    setShowDropdown(false);
  }

  function selectOption(val: string) {
    setFilterProd(val);
    setSearchQuery('');
    setShowDropdown(false);
  }

  const [activeIdx, setActiveIdx] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);

  // Reset highlight aktif setiap kali query berubah / dropdown dibuka
  useEffect(() => {
    setActiveIdx(-1);
  }, [searchQuery]);

  // Scroll opsi aktif ke dalam view
  useEffect(() => {
    if (activeIdx < 0) return;
    const el = listRef.current?.querySelector(`[data-option-index="${activeIdx}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && filteredOptions.length > 0) {
      e.preventDefault();
      setShowDropdown(true);
      setActiveIdx((i) => (i + 1 >= filteredOptions.length ? 0 : i + 1));
      return;
    }
    if (e.key === 'ArrowUp' && filteredOptions.length > 0) {
      e.preventDefault();
      setShowDropdown(true);
      setActiveIdx((i) => (i <= 0 ? filteredOptions.length - 1 : i - 1));
      return;
    }
    if (e.key === 'Enter') {
      if (showDropdown && activeIdx >= 0 && activeIdx < filteredOptions.length) {
        e.preventDefault();
        selectOption(filteredOptions[activeIdx]);
      }
      return;
    }
    if (e.key === 'Escape') {
      setShowDropdown(false);
    }
  };

  // Slot rak fisik saja (rack_number = 0 berarti floor, level = 0 berarti lantai 0,
  // alamat mengandung TRANSIT berarti slot transit). floor/transit dihitung terpisah.
  const slotKind = (slot: SlotMapEx) => {
    const rack = Number(slot?.rack_number ?? 0);
    const level = Number(slot?.level ?? 0);
    const addr = String(slot?.address ?? '').toUpperCase();
    const isRak =
      Number.isFinite(rack) &&
      rack !== 0 &&
      Number.isFinite(level) &&
      level !== 0 &&
      !addr.includes('TRANSIT');
    return isRak ? 'rak' : 'floor';
  };
  const rakSlots = slots.filter((s) => slotKind(s) === 'rak');
  const floorSlots = slots.filter((s) => slotKind(s) === 'floor');
  const rakOccupied = rakSlots.filter((s) => s.is_occupied).length;
  const floorOccupied = floorSlots.filter((s) => s.is_occupied).length;

  const stats = {
    total: slots.length,
    terisi: slots.filter((s) => s.is_occupied).length,
    kosong: slots.filter((s) => !s.is_occupied).length,
    rakTotal: rakSlots.length,
    rakTerisi: rakOccupied,
    rakKosong: rakSlots.length - rakOccupied,
    floorTotal: floorSlots.length,
    floorTerisi: floorOccupied,
    floorKosong: floorSlots.length - floorOccupied,
  };

  // Cetak peta gudang terbuka hanya untuk supervisor & superadmin
  const userRole = (session?.user as { role?: string })?.role ?? '';
  const canPrintMap = userRole === 'supervisor' || userRole === 'superadmin';

  // ── Print ──────────────────────────────────────────────────────────────────
  function printSlotList(mode: 'occupied' | 'empty') {
    const visibleSlots = slots.filter((slot) => {
      if (filter !== 'all' && slot.rack_number !== filter) return false;
      return mode === 'occupied' ? slot.is_occupied : !slot.is_occupied;
    });
    const title =
      mode === 'occupied'
        ? `Daftar Lokasi Terisi — ${chamberLabel}`
        : `Daftar Lokasi Kosong — ${chamberLabel}`;
    const slotsByRack: Record<string | number, SlotMapEx[]> = {};
    const rackOrder: (string | number)[] = [];

    visibleSlots.forEach((slot) => {
      const rackId = slot.rack_number;
      if (!slotsByRack[rackId]) {
        slotsByRack[rackId] = [];
        rackOrder.push(rackId);
      }
      slotsByRack[rackId].push(slot);
    });
    rackOrder.sort((a, b) => {
      const aNum = typeof a === 'number' ? a : parseFloat(String(a));
      const bNum = typeof b === 'number' ? b : parseFloat(String(b));
      if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
      return String(a).localeCompare(String(b));
    });

    let rowNumber = 1;
    const pages = rackOrder.map((rackId, pageIndex) => {
      const rackSlots = slotsByRack[rackId];
      const rackLabel = getRackLabel(rackId);
      const rows = rackSlots.flatMap((slot) => {
        if (slot.inventories.length > 0) {
          return slot.inventories.map((inv) => ({
            no: rowNumber++,
            address: slot.address,
            product_name: inv.product_name || '—',
            qty: inv.qty ?? 0,
            unit: inv.unit || '—',
            exp_date: inv.exp_date
              ? format(new Date(inv.exp_date), 'd/MM/yy', { locale: id })
              : '—',
            condition: inv.product_status || '—',
          }));
        }
        return [
          {
            no: rowNumber++,
            address: slot.address,
            product_name: '-',
            qty: 0,
            unit: '',
            exp_date: '',
            condition: 'KOSONG',
          },
        ];
      });
      const tableRows = rows
        .map(
          (r) => `<tr>
        <td style="text-align: center; width: 5%; font-weight: normal; padding: 6px 8px; border: 1px solid #000;">${r.no}</td>
        <td style="width: 15%; padding: 6px 8px; border: 1px solid #000;">${r.address}</td>
        <td style="width: 35%; padding: 6px 8px; border: 1px solid #000;">${r.product_name}</td>
        <td style="text-align: center; width: 10%; padding: 6px 8px; border: 1px solid #000;">${r.qty}</td>
        <td style="text-align: center; width: 10%; padding: 6px 8px; border: 1px solid #000;">${r.unit}</td>
        <td style="text-align: right; width: 15%; padding: 6px 8px; border: 1px solid #000;">${r.exp_date}</td>
      </tr>`,
        )
        .join('');
      const pageBreak =
        pageIndex < rackOrder.length - 1
          ? '<div style="page-break-after: always; break-after: page;"></div>'
          : '';

      return `<div style="padding: 20px; box-sizing: border-box; width: 100%;">
    <h2 style="font-size: 16px; font-weight: bold; margin-bottom: 8px; text-transform: uppercase; margin-top: 0;">RAK ${rackLabel} — ${chamberLabel}</h2>
    <div style="font-size: 11px; color: #000; margin-bottom: 12px;">
      ${title} · Dicetak: ${format(new Date(), 'd MMM yyyy, HH:mm', { locale: id })}
    </div>
    <table style="width: 100%; border-collapse: collapse; font-size: 11px;">
      <thead><tr style="background: #adadc9; color: #000;">
        <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">No</th>
        <th style="padding: 6px 8px; text-align: left; border: 1px solid #000; font-size: 11px; font-weight: bold;">Alamat</th>
        <th style="padding: 6px 8px; text-align: left; border: 1px solid #000; font-size: 11px; font-weight: bold;">Nama Produk</th>
        <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">Qty</th>
        <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">Satuan</th>
        <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">Exp Date</th>
      </tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
  </div>${pageBreak}`;
    });

    const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"/><title>${title}</title>
<style>* { box-sizing: border-box; margin: 0; padding: 0; } body { font-family: Arial, sans-serif; color: #111; } @page { size: A4 portrait; margin: 10mm; } @media print { body { margin: 0; padding: 0; } }</style>
</head><body>${pages.join('') || `<div style="padding: 20px;">${title}<br/>Tidak ada data.</div>`}
<script>window.onload = () => { window.print(); }</script></body></html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  }

  // ── Print all locations grouped by rack with page breaks ──────────────────
  function printAllLocationsGroupedByRack() {
    // Group slots by rack_number
    const slotsByRack: Record<string | number, SlotMapEx[]> = {};
    const rackOrder: (string | number)[] = [];

    slots.forEach((slot) => {
      const rackId = slot.rack_number;
      if (!slotsByRack[rackId]) {
        slotsByRack[rackId] = [];
        rackOrder.push(rackId);
      }
      slotsByRack[rackId].push(slot);
    });

    // Sort rack order numerically/alphabetically
    rackOrder.sort((a, b) => {
      const aNum = typeof a === 'number' ? a : parseFloat(String(a));
      const bNum = typeof b === 'number' ? b : parseFloat(String(b));
      if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
      return String(a).localeCompare(String(b));
    });

    // Generate table rows
    let rowNumber = 1;
    const pages = rackOrder.map((rackId, pageIndex) => {
      const rackSlots = slotsByRack[rackId];
      const rackLabel = getRackLabel(rackId);

      const rows = rackSlots.flatMap((slot) => {
        if (slot.is_occupied && slot.inventories.length > 0) {
          return slot.inventories.map((inv, idx) => ({
            no: rowNumber++,
            address: slot.address,
            product_name: inv.product_name || '—',
            qty: inv.qty ?? 0,
            unit: inv.unit || '—',
            exp_date: inv.exp_date
              ? format(new Date(inv.exp_date), 'd/MM/yy', { locale: id })
              : '—',
            condition: inv.product_status || '—',
          }));
        } else {
          // Empty slot
          return [
            {
              no: rowNumber++,
              address: slot.address,
              product_name: '-',
              qty: 0,
              unit: '',
              exp_date: '',
              condition: 'KOSONG',
            },
          ];
        }
      });

      const tableRows = rows
        .map(
          (r) =>
            `<tr>
        <td style="text-align: center; width: 5%; font-weight: normal; padding: 6px 8px; border: 1px solid #000;">${r.no}</td>
        <td style="width: 15%; padding: 6px 8px; border: 1px solid #000;">${r.address}</td>
        <td style="width: 35%; padding: 6px 8px; border: 1px solid #000;">${r.product_name}</td>
        <td style="text-align: center; width: 10%; padding: 6px 8px; border: 1px solid #000;">${r.qty}</td>
        <td style="text-align: center; width: 10%; padding: 6px 8px; border: 1px solid #000;">${r.unit}</td>
        <td style="text-align: right; width: 15%; padding: 6px 8px; border: 1px solid #000;">${r.exp_date}</td>
      </tr>`,
        )
        .join('');

      const pageBreakElement =
        pageIndex < rackOrder.length - 1
          ? '<div style="page-break-after: always; break-after: page;"></div>'
          : '';

      return `
  
  <div style="padding: 20px; box-sizing: border-box; width: 100%;"> 
    
    <h2 style="font-size: 16px; font-weight: bold; margin-bottom: 8px; text-transform: uppercase; margin-top: 0;">
      RAK ${rackLabel} — ${chamberLabel}
    </h2>
    <div style="font-size: 11px; color: #000; margin-bottom: 12px;">
      Dicetak: ${format(new Date(), 'd MMM yyyy, HH:mm', { locale: id })}
    </div>
    
    <table style="width: 100%; border-collapse: collapse; font-size: 11px;">
      <thead>
        <tr style="background: #adadc9; color: #000;">
          <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">No</th>
          <th style="padding: 6px 8px; text-align: left; border: 1px solid #000; font-size: 11px; font-weight: bold;">Alamat</th>
          <th style="padding: 6px 8px; text-align: left; border: 1px solid #000; font-size: 11px; font-weight: bold;">Nama Produk</th>
          <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">Qty</th>
          <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">Satuan</th>
          <th style="padding: 6px 8px; text-align: center; border: 1px solid #000; font-size: 11px; font-weight: bold;">Exp Date</th>
        </tr>
      </thead>
      <tbody>
        ${tableRows}
      </tbody>
    </table>
  </div>
  
 
  ${pageBreakElement}
`;
    });

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8"/>
  <title>Daftar Semua Lokasi — ${chamberLabel}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Arial', sans-serif; color: #111; }
    @page { size: A4 portrait; margin: 10mm; }
    @media print { body { margin: 0; padding: 0; } }
  </style>
</head>
<body>
  ${pages.join('')}
  <script>window.onload = () => { window.print(); }</script>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  }

  // ── Print Over Capacity (1 Alamat Terhitung 1 Overcapacity) ────────────────
  function printOverCapacity() {
    // Filter slot yang terisi dan TOTAL qty pada slot/alamat tersebut > 60
    const overCapacitySlots = slots.filter((s) => s.is_occupied && s.total_qty > 60);

    if (overCapacitySlots.length === 0) {
      alert('Tidak ada alamat yang melebihi 60 karton.');
      return;
    }

    const rows = overCapacitySlots
      .map((slot) => {
        const rackLabel = getRackLabel(slot.rack_number);

        // Tampilkan item inventory dalam slot ini
        const itemRows =
          slot.inventories && slot.inventories.length > 0
            ? slot.inventories
                .map(
                  (inv) =>
                    `<tr>
                  <td>${slot.address}</td>
                  <td>${inv.product_name || '—'}</td>
                  <td style="text-align:center;">${inv.qty || 0} ${inv.unit || ''}</td>
                  <td style="text-align:center;">${inv.exp_date ? format(new Date(inv.exp_date), 'd MMM yyyy', { locale: id }) : '—'}</td>
                  <td style="text-align:center;">${inv.serial_no || '—'}</td>
                </tr>`,
                )
                .join('')
            : `<tr>
              <td>${slot.address}</td>
              <td colspan="4" style="text-align:center; color:#888;">— Tidak ada rincian item —</td>
            </tr>`;

        return `
        <tr style="background:#fef2f2;">
          <td colspan="5" style="padding:8px 10px; font-weight:bold; color:#224248; font-size:11px; border-top:2px solid #fca5a5;">
            ALAMAT: ${slot.address} — RAK ${rackLabel}
            <span style="margin-left:12px; background:#fee2e2; color:#224248; padding:2px 8px; border-radius:4px; font-size:10px;">
              TOTAL QTY: ${slot.total_qty} karton (${slot.inventories?.length || 0} item)
            </span>
          </td>
        </tr>
        ${itemRows}
      `;
      })
      .join('');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8"/>
  <title>Over Capacity — ${chamberLabel}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Arial', sans-serif; font-size: 11px; padding: 20px; color: #111; }
    h2 { font-size: 14px; font-weight: bold; margin-bottom: 4px; }
    .meta { font-size: 11px; color: #555; margin-bottom: 16px; }
    .summary { font-size: 11px; margin-bottom: 12px; padding: 8px 12px; background: #fff7ed; border-left: 4px solid #f97316; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #1a1a1a; color: #fff; padding: 6px 8px; text-align: left; font-size: 11px; letter-spacing:.05em; text-transform: uppercase; }
    td { padding: 5px 8px; border-bottom: 1px solid #c9b59c; font-size: 11px; }
    tr:nth-child(even) td { background: #fafafa; }
    @media print { @page { size: A4; margin: 10mm; } }
  </style>
</head>
<body>
  <h2>Daftar Alamat Over Capacity — ${chamberLabel}</h2>
  <div class="meta">Dicetak: ${format(new Date(), 'd MMM yyyy, HH:mm', { locale: id })}</div>
  <div class="summary">
    Ditemukan <strong>${overCapacitySlots.length} alamat</strong> dengan total qty &gt; 60 karton.
  </div>
  <table>
    <thead>
      <tr>
        <th>Alamat</th>
        <th>Nama Produk</th>
        <th style="text-align:center;">Qty</th>
        <th style="text-align:center;">Exp Date</th>
        <th style="text-align:center;">Serial No</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <script>window.onload = () => { window.print(); }</script>
</body>
</html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  }

  // ── Helper: bangun blok rak untuk peta gudang (digunakan print A4 & PNG) ──
  // condition: 'kosong' = semua slot ditampilkan kosong (template denah)
  //            'terisi' = kondisi saat ini, slot terisi diwarnai
  // Sub-label: legacy → A B C D, format lain → sub dari data.
  // Strip koridor antar rak dengan lebar menyesuaikan jumlah plunged.
  function renderMapRackBlocks(condition: 'kosong' | 'terisi') {
    const title =
      condition === 'kosong'
        ? `Peta Gudang — Kondisi Kosong — ${chamberLabel}`
        : `Peta Gudang — Kondisi Saat Ini (Terisi) — ${chamberLabel}`;
    const visibleSlots = filter !== 'all' ? slots.filter((s) => s.rack_number === filter) : slots;
    const rakSlots = visibleSlots.filter((s) => slotKind(s) === 'rak');

    const slotsByRack: Record<string | number, SlotMapEx[]> = {};
    const rackOrder: (string | number)[] = [];
    rakSlots.forEach((slot) => {
      const rackId = slot.rack_number;
      if (!slotsByRack[rackId]) {
        slotsByRack[rackId] = [];
        rackOrder.push(rackId);
      }
      slotsByRack[rackId].push(slot);
    });
    rackOrder.sort((a, b) => {
      const aNum = typeof a === 'number' ? a : parseFloat(String(a));
      const bNum = typeof b === 'number' ? b : parseFloat(String(b));
      if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
      return String(a).localeCompare(String(b));
    });

    const occBg = mapColors.occupied || '#2563eb';
    const emptyBorder = mapColors.emptyBorder || '#9ca3af';
    const isLegacy = chamberType === 'legacy';
    const spacerStyle = 'width:6px; background:#ffffff; padding:0;';
    const spacerTh = `<th style="${spacerStyle}"></th>`;
    const spacerTd = `<td style="${spacerStyle}"></td>`;

    const rackBlocks = rackOrder
      .map((rackId, ri) => {
        const rackSlots = slotsByRack[rackId];
        const rackLabel = getRackLabel(rackId);
        const plongs = Array.from(new Set(rackSlots.map((s) => s.plong))).sort((a, b) => a - b);
        const levels = Array.from(new Set(rackSlots.map((s) => s.level))).sort((a, b) => b - a);
        const subs = isLegacy
          ? ['A', 'B', 'C', 'D']
          : Array.from(new Set(rackSlots.map((s) => s.sub))).sort();

        const slotByKey = new Map<string, SlotMapEx>();
        rackSlots.forEach((s) => slotByKey.set(`${s.plong}|${s.level}|${s.sub}`, s));

        // Header: nama plung (tiap plung mencakup semua sub)
        const plungHeader = plongs
          .map((p, i) => {
            const sep = i < plongs.length - 1 && isLegacy ? spacerTh : '';
            return `<th style="border:1px solid #000; background:#adadc9; text-align:center; font-size:5px;" colspan="${subs.length}">${String(
              p,
            ).padStart(2, '0')}</th>${sep}`;
          })
          .join('');

        // Sub header: huruf sub (A, B, C, ...) tiap plung
        const subHead = plongs
          .map((p, i) => {
            const sep = i < plongs.length - 1 && isLegacy ? spacerTh : '';
            return (
              subs
                .map(
                  (sub) =>
                    `<th style="border:1px solid #000; background:#e5e7eb; text-align:center; font-size:4px;">${sub}</th>`,
                )
                .join('') + sep
            );
          })
          .join('');

        // Baris per level: sel slot kecil, tanpa alamat di dalam
        const levelRows = levels
          .map((level) => {
            const rowCells = plongs
              .map((p, i) => {
                const sep = i < plongs.length - 1 && isLegacy ? spacerTd : '';
                const cells = subs
                  .map((sub) => {
                    const slot = slotByKey.get(`${p}|${level}|${sub}`);
                    let bg = 'transparent';
                    let content = '';
                    if (slot) {
                      const isOccShow = condition === 'terisi' && slot.is_occupied;
                      if (isOccShow) {
                        bg = occBg;
                        content = `<div style="font-size:4px; font-weight:bold; color:#ffffff; line-height:1;">ISI</div>`;
                      } else {
                        bg = '#ffffff';
                        content = '';
                      }
                    }
                    return `<td style="border:1px solid ${emptyBorder}; width:9px; height:9px; text-align:center; vertical-align:middle; background:${bg}; padding:0;">${content}</td>`;
                  })
                  .join('');
                return cells + sep;
              })
              .join('');
            return `<tr><td style="border:1px solid #000; background:#ffffff; font-weight:bold; text-align:center; font-size:3px; width:10px; padding:0;">L${level}</td>${rowCells}</tr>`;
          })
          .join('');

        // Koridor hanya muncul pada pasangan rak yang dikonfigurasi (sama seperti peta interaktif)
        const KORIDOR_PAIRS: Record<string, Array<[number | string, number | string]>> = {
          bekasi: [[1, 2], [4, 5], [8, 9]],
          boyolali: [[1, 2], [3, 4]],
          bandung: [[1, 2], [3, 4], [5, 6], [7, 8]],
        };
        const label = chamberLabel.toLowerCase();
        let pairs: Array<[number | string, number | string]> =
          activeChamber?.corridor_config ?? [];
        if (!activeChamber?.corridor_config && label.includes('bekasi')) pairs = KORIDOR_PAIRS.bekasi;
        else if (!activeChamber?.corridor_config && label.includes('boyolali')) pairs = KORIDOR_PAIRS.boyolali;
        else if (!activeChamber?.corridor_config && label.includes('bandung')) pairs = KORIDOR_PAIRS.bandung;
        const showKoridor =
          ri > 0 &&
          pairs.some(
            ([p, c]) =>
              String(rackOrder[ri - 1]) === String(p) && String(rackId) === String(c),
          );

        const cellW = subs.length * 11; // 9px cell + 2px border
        const corridorW = plongs.length * cellW;

        return `
        <div style="page-break-inside:avoid; margin-bottom:8px; width:100%; box-sizing:border-box;">
          <div style="font-size:9px; font-weight:bold; border-bottom:1px solid #000; padding-bottom:1px; margin-bottom:3px;">
            RAK ${rackLabel}
          </div>
          <table style="width:100%; border-collapse:collapse; font-size:4px;">
            <thead>
              <tr><th style="border:1px solid #000; background:#adadc9; text-align:center; font-size:3px; width:10px;" rowspan="2">Lvl</th>${plungHeader}</tr>
              <tr>${subHead}</tr>
            </thead>
            <tbody>${levelRows}</tbody>
          </table>
          ${showKoridor ? `<div style="font-size:5px; height:8px; width:${corridorW}px; border:1px solid #000; background:#ffffff; margin:10px auto 0 auto;">KORIDOR</div>` : ''}
        </div>
      `;
      })
      .join('');

    const info = `Dicetak: ${format(new Date(), 'd MMM yyyy, HH:mm', { locale: id })} · ${
      condition === 'kosong' ? 'Semua slot ditampilkan kosong' : 'Slot terisi ditandai ISI'
    } · ${rackOrder.length} rak · ${rakSlots.length} slot`;

    return { title, info, rackBlocks, rakSlotsCount: rakSlots.length, rackCount: rackOrder.length };
  }

  // ── Print peta gudang 2D (A4 landscape, 1 lembar) ──
  // condition: 'kosong' = semua slot ditampilkan kosong (template denah)
  //            'terisi' = kondisi saat ini, slot terisi diwarnai
  // Struktur mirip denah interaktif: kolom plung, baris level, sel slot kecil.
  // Semua rak dalam 1 lembar (tidak dipisah halaman per rak).
  // Akses dibatasi supervisor & superadmin.
  function printMap2D(condition: 'kosong' | 'terisi') {
    const role = (session?.user as { role?: string })?.role ?? '';
    if (role !== 'supervisor' && role !== 'superadmin') {
      alert('Cetak peta gudang hanya terbuka untuk Supervisor dan Superadmin.');
      return;
    }

    const title =
      condition === 'kosong'
        ? `Peta Gudang — Kondisi Kosong — ${chamberLabel}`
        : `Peta Gudang — Kondisi Saat Ini (Terisi) — ${chamberLabel}`;

    const visibleSlots = filter !== 'all' ? slots.filter((s) => s.rack_number === filter) : slots;
    const rakSlots = visibleSlots.filter((s) => slotKind(s) === 'rak');

    const slotsByRack: Record<string | number, SlotMapEx[]> = {};
    const rackOrder: (string | number)[] = [];
    rakSlots.forEach((slot) => {
      const rackId = slot.rack_number;
      if (!slotsByRack[rackId]) {
        slotsByRack[rackId] = [];
        rackOrder.push(rackId);
      }
      slotsByRack[rackId].push(slot);
    });
    rackOrder.sort((a, b) => {
      const aNum = typeof a === 'number' ? a : parseFloat(String(a));
      const bNum = typeof b === 'number' ? b : parseFloat(String(b));
      if (!isNaN(aNum) && !isNaN(bNum)) return aNum - bNum;
      return String(a).localeCompare(String(b));
    });

    const occBg = mapColors.occupied || '#2563eb';
    const emptyBorder = mapColors.emptyBorder || '#9ca3af';
    const isLegacy = chamberType === 'legacy';
    const spacerStyle = 'width:6px; background:#ffffff; padding:0;';
    const spacerTh = `<th style="${spacerStyle}"></th>`;
    const spacerTd = `<td style="${spacerStyle}"></td>`;

    const rackBlocks = rackOrder
      .map((rackId) => {
        const rackSlots = slotsByRack[rackId];
        const rackLabel = getRackLabel(rackId);
        const plongs = Array.from(new Set(rackSlots.map((s) => s.plong))).sort((a, b) => a - b);
        const levels = Array.from(new Set(rackSlots.map((s) => s.level))).sort((a, b) => b - a);
        const subs = isLegacy
          ? ['A', 'B', 'C', 'D']
          : Array.from(new Set(rackSlots.map((s) => s.sub))).sort();

        const slotByKey = new Map<string, SlotMapEx>();
        rackSlots.forEach((s) => slotByKey.set(`${s.plong}|${s.level}|${s.sub}`, s));

        // Header: nama plung (tiap plung mencakup semua sub)
        const plungHeader = plongs
          .map((p, i) => {
            const sep = i < plongs.length - 1 && isLegacy ? spacerTh : '';
            return `<th style="border:1px solid #000; background:#adadc9; text-align:center; font-size:5px;" colspan="${subs.length}">${String(
              p,
            ).padStart(2, '0')}</th>${sep}`;
          })
          .join('');

        // Sub header: huruf sub (A, B, C, ...) tiap plung
        const subHead = plongs
          .map((p, i) => {
            const sep = i < plongs.length - 1 && isLegacy ? spacerTh : '';
            return (
              subs
                .map(
                  (sub) =>
                    `<th style="border:1px solid #000; background:#e5e7eb; text-align:center; font-size:4px;">${sub}</th>`,
                )
                .join('') + sep
            );
          })
          .join('');

        // Baris per level: sel slot kecil, tanpa alamat di dalam
        const levelRows = levels
          .map((level) => {
            const rowCells = plongs
              .map((p, i) => {
                const sep = i < plongs.length - 1 && isLegacy ? spacerTd : '';
                const cells = subs
                  .map((sub) => {
                    const slot = slotByKey.get(`${p}|${level}|${sub}`);
                    let bg = 'transparent';
                    let content = '';
                    if (slot) {
                      const isOccShow = condition === 'terisi' && slot.is_occupied;
                      if (isOccShow) {
                        bg = occBg;
                        content = `<div style="font-size:4px; font-weight:bold; color:#ffffff; line-height:1;">ISI</div>`;
                      } else {
                        bg = '#ffffff';
                        content = '';
                      }
                    }
                    return `<td style="border:1px solid ${emptyBorder}; width:9px; height:9px; text-align:center; vertical-align:middle; background:${bg}; padding:0;">${content}</td>`;
                  })
                  .join('');
                return cells + sep;
              })
              .join('');
            return `<tr><td style="border:1px solid #000; background:#ffffff; font-weight:bold; text-align:center; font-size:3px; width:10px; padding:0;">L${level}</td>${rowCells}</tr>`;
          })
          .join('');

        const cellW = subs.length * 11; // 9px cell + 2px border
        const corridorW = plongs.length * cellW;

        return `
        <div style="page-break-inside:avoid; margin-bottom:8px; width:100%; box-sizing:border-box;">
          <div style="font-size:9px; font-weight:bold; border-bottom:1px solid #000; padding-bottom:1px; margin-bottom:3px;">
            RAK ${rackLabel}
          </div>
          <table style="width:100%; border-collapse:collapse; font-size:4px;">
            <thead>
              <tr><th style="border:1px solid #000; background:#adadc9; text-align:center; font-size:3px; width:10px;" rowspan="2">Lvl</th>${plungHeader}</tr>
              <tr>${subHead}</tr>
            </thead>
            <tbody>${levelRows}</tbody>
          </table>
          ${rackId !== rackOrder[rackOrder.length - 1] ? `<div style="font-size:5px; height:8px; width:${corridorW}px; border:1px solid #000; background:#ffffff; margin:10px auto 0 auto;">KORIDOR</div>` : ''}
        </div>
      `;
      })
      .join('');

    const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"/><title>${title}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Arial', sans-serif; color: #111; font-size: 9px; }
  @page { size: A4 landscape; margin: 8mm; }
  @media print { body { margin: 0; padding: 0; } }
</style>
</head><body>
  <div style="font-size:13px; font-weight:bold; margin-bottom:6px; border-bottom:2px solid #000; padding-bottom:3px;">
    ${title}
  </div>
  <div style="font-size:8px; color:#555; margin-bottom:8px;">
    Dicetak: ${format(new Date(), 'd MMM yyyy, HH:mm', { locale: id })} · ${
      condition === 'kosong' ? 'Semua slot ditampilkan kosong' : 'Slot terisi ditandai ISI'
    } · ${rackOrder.length} rak · ${rakSlots.length} slot
  </div>
  
  ${rackBlocks || `<div style="padding:20px;">Tidak ada data rak.</div>`}
  <script>window.onload = () => { window.print(); }</script>
</body></html>`;

    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  }

  // ── Print gambar peta gudang ke PNG (tampilan sama dengan denah interaktif) ──
  // Akses dibatasi supervisor & superadmin.
  function printMapImagePNG(condition: 'kosong' | 'terisi') {
    const role = (session?.user as { role?: string })?.role ?? '';
    if (role !== 'supervisor' && role !== 'superadmin') {
      alert('Cetak gambar peta gudang hanya terbuka untuk Supervisor dan Superadmin.');
      return;
    }

    const { title, info, rackBlocks } = renderMapRackBlocks(condition);

    // Render ke div temp agar toPng tangkap tampilan yang sama dengan print A4
    const temp = document.createElement('div');
    temp.style.position = 'fixed';
    temp.style.left = '0';
    temp.style.top = '0';
    temp.style.width = 'max-content';
    temp.style.background = '#ffffff';
    temp.style.fontFamily = 'Arial, sans-serif';
    temp.style.zIndex = '2147483647';
    temp.innerHTML = `
      <div style="font-size:13px; font-weight:bold; margin-bottom:6px; border-bottom:2px solid #000; padding-bottom:3px;">
        ${title}
      </div>
      <div style="font-size:8px; color:#555; margin-bottom:8px;">
        ${info}
      </div>
      ${rackBlocks || `<div style="padding:20px;">Tidak ada data rak.</div>`}
    `;
    document.body.appendChild(temp);

    const w = temp.scrollWidth || 1200;
    const h = temp.scrollHeight || 800;

    toPng(temp, {
      width: w,
      height: h,
      pixelRatio: 3,
      backgroundColor: '#ffffff',
    })
      .then((dataUrl) => {
        document.body.removeChild(temp);
        const link = document.createElement('a');
        link.download = `${title.replace(/[^a-z0-9]/gi, '_')}.png`;
        link.href = dataUrl;
        link.click();
      })
      .catch((err) => {
        document.body.removeChild(temp);
        console.error('Gagal cetak gambar peta:', err);
        alert('Gagal membuat gambar peta gudang.');
      });
  }

  // ── Render map ─────────────────────────────────────────────────────────────────
  function renderMap() {
    if (slots.length === 0)
      return (
        <div className="p-8 text-center" style={{ color: 'var(--text)' }}>
          Tidak ada data slot untuk chamber ini.
        </div>
      );

    // Slot koridor digambar di dalam strip KORIDOR — jangan tampil lagi di
    // baris rak FL/TRANSIT (statistik masih menghitungnya sebagai lantai).
    const rackRenderSlots = slots.filter(
      (s) => !(typeof s.zone === 'string' && s.zone.startsWith('corridor:')),
    );

    const visibleRacks = filter === 'all' ? racks : racks.filter((r) => r.id === filter);
    const maxPlongCount = Math.max(
      0,
      ...visibleRacks.map((rack) => {
        const rackSlots = rackRenderSlots.filter((slot) => slot.rack_number === rack.id);
        return new Set(rackSlots.map((slot) => slot.plong)).size;
      }),
    );

    return (
      <div
        className="p-4 w-full transition-transform"
        style={{
          transform: `scale(${mapZoom / 100})`,
          transformOrigin: 'top left',
          width: `${100 * (100 / mapZoom)}%`,
        }}
      >
        <div
          ref={mapImageRef}
          className="flex flex-col gap-5 w-full"
          style={{
            background: 'var(--panel)',
            padding: '16px',
            width: 'max-content',
            minWidth: '100%',
          }}
        >
          {visibleRacks.map((rack, ri) => {
            const rackSlots = rackRenderSlots.filter((slot) => slot.rack_number === rack.id);
            const plongs = Array.from(new Set(rackSlots.map((s) => s.plong))).sort((a, b) => a - b);
            const levelsInRack = Array.from(new Set(rackSlots.map((s) => s.level))).sort(
              (a, b) => b - a,
            );
            const rackMinWidth = isLegacyLayout
              ? 46 +
                maxPlongCount *
                  (4 * MAP_SPACING.subWidth + 3 * MAP_SPACING.subGap + MAP_SPACING.plongGap)
              : 46 + maxPlongCount * 60;

            return (
              <div key={String(rack.id)}>
                {ri > 0 &&
                  (() => {
                    const prevRackId = visibleRacks[ri - 1].id;
                    const currRackId = rack.id;

                    // Definisi pasangan rak yang diapit koridor, per chamber
                    // Key: chamber code (atau bagian dari nama), Value: pasangan [prev, curr]
                    const KORIDOR_PAIRS: Record<
                      string,
                      Array<[number | string, number | string]>
                    > = {
                      // Bekasi: koridor di antara A-B, D-E, H-I
                      // rack_number untuk huruf: A=1,B=2,D=4,E=5,H=8,I=9
                      bekasi: [
                        [1, 2], // A–B
                        [4, 5], // D–E
                        [8, 9], // H–I
                      ],
                      // Boyolali (legacy): koridor di antara rak 1-2 dan 3-4
                      boyolali: [
                        [1, 2],
                        [3, 4],
                      ],
                      bandung: [
                        [1, 2],
                        [3, 4],
                        [5, 6],
                        [7, 8],
                      ],
                    };

                    // Konfigurasi chamber mengalahkan fallback berdasarkan nama lokasi.
                    const label = chamberLabel.toLowerCase();
                    let pairs: Array<[number | string, number | string]> =
                      activeChamber?.corridor_config ?? [];

                    if (!activeChamber?.corridor_config && label.includes('bekasi')) {
                      pairs = KORIDOR_PAIRS.bekasi;
                    } else if (!activeChamber?.corridor_config && label.includes('boyolali')) {
                      pairs = KORIDOR_PAIRS.boyolali;
                    } else if (!activeChamber?.corridor_config && label.includes('bandung')) {
                      pairs = KORIDOR_PAIRS.bandung;
                    }

                    const matchedPair = pairs.find(
                      ([p, c]) =>
                        String(prevRackId) === String(p) && String(currRackId) === String(c),
                    );
                    const showKoridor = !!matchedPair;

                    // Palet lantai koridor: slot dengan zone 'corridor:<a>-<b>'
                    // digambar sebagai sel lantai di dalam strip koridor ini.
                    const zoneKey = matchedPair
                      ? `corridor:${String(matchedPair[0]).trim()}-${String(matchedPair[1]).trim()}`
                      : '';
                    const corridorCells = zoneKey
                      ? slots
                          .filter((s) => s.zone === zoneKey)
                          .sort((a, b) => a.plong - b.plong || a.sub.localeCompare(b.sub))
                      : [];

                    if (!showKoridor) return null;

                    const slotSelected = (s: SlotMapEx) => selected?.id === s.id;
                    const cellBg = (s: SlotMapEx) =>
                      slotSelected(s)
                        ? mapColors.selected
                        : s.is_occupied
                          ? mapColors.floorOcc
                          : mapColors.floorEmpty;
                    const cellBorder = (s: SlotMapEx) =>
                      slotSelected(s)
                        ? mapColors.selectedBorder
                        : s.is_occupied
                          ? mapColors.floorOccBorder
                          : mapColors.floorEmptyBorder;

                    return (
                      <div
                        className="flex items-center gap-2 py-1 px-2 mb-2 rounded flex-wrap"
                        style={{
                          background: mapColors.corridor,
                          border: '1px solid var(--border)',
                          color: mapColors.corridorText,
                        }}
                      >
                        <span className="text-[11px] tracking-widest uppercase">— KORIDOR —</span>
                        {corridorCells.map((slot) => (
                          <button
                            key={slot.id}
                            onClick={() => {
                              setSelected(slot);
                              setMainItemIdx(0);
                            }}
                            onMouseEnter={(e) => setTooltip({ slot, x: e.clientX, y: e.clientY })}
                            onMouseLeave={() => setTooltip(null)}
                            title={slot.address}
                            className="flex flex-col items-center justify-center rounded cursor-pointer transition-all"
                            style={{
                              width: '40px',
                              height: '34px',
                              background: cellBg(slot),
                              border: `1px solid ${cellBorder(slot)}`,
                              color: slot.is_occupied ? '#ffffff' : 'var(--dim)',
                            }}
                          >
                            <span className="text-[10px] font-bold leading-none">{slot.plong}</span>
                            <span className="text-[8px] leading-none mt-0.5">
                              {slot.is_occupied ? 'ISI' : 'K'}
                            </span>
                          </button>
                        ))}
                        {corridorCells.length === 0 && (
                          <span className="text-[10px]" style={{ color: 'var(--dim)' }}>
                            belum ada posisi lantai — buat di Setup Chamber
                          </span>
                        )}
                      </div>
                    );
                  })()}
                <div
                  className="flex gap-2 items-stretch w-max"
                  style={{ minWidth: `${rackMinWidth}px` }}
                >
                  {/* Rack label */}
                  <div
                    className="flex flex-col items-center justify-center rounded-md px-2 py-2 flex-shrink-0 text-center"
                    style={{
                      width: '44px',
                      background: 'var(--header)',
                      border: '1px solid var(--header)',
                    }}
                  >
                    <span className="text-[11px] mt-0.5" style={{ color: 'var(--text2)' }}>
                      {rack.id === 0 ? 'TRANSIT' : 'RAK'}
                    </span>
                    <span
                      className="font-sans font-black"
                      style={{ fontSize: '14px', color: 'var(--text2)' }}
                    >
                      {getRackLabel(rack.id)}
                    </span>
                  </div>

                  {/* Plongs */}
                  <div
                    className="flex flex-1 justify-end"
                    style={{ gap: `${MAP_SPACING.plongGap}px` }}
                  >
                    {plongs.map((plong) => {
                      const plongSlots = rackSlots.filter((s) => s.plong === plong);
                      const subsInPlong = Array.from(new Set(plongSlots.map((s) => s.sub))).sort();
                      // Legacy: lebar kolom mengikuti jumlah sub (4 slot) supaya tidak terjepit.
                      const plongWidth = isLegacyLayout
                        ? Math.max(subsInPlong.length, 1) * MAP_SPACING.subWidth +
                          Math.max(subsInPlong.length - 1, 0) * MAP_SPACING.subGap
                        : 54;

                      return (
                        <div
                          key={plong}
                          className="flex flex-col"
                          style={{
                            gap: `${MAP_SPACING.levelGap}px`,
                            flex: isLegacyLayout ? `0 0 ${plongWidth}px` : '0 1 54px',
                            width: `${plongWidth}px`,
                            minWidth: isLegacyLayout ? `${plongWidth}px` : '40px',
                          }}
                        >
                          <div
                            className="text-center font-sans"
                            style={{
                              fontSize: '10px',
                              color: 'var(--dim)',
                              height: '12px',
                              lineHeight: '12px',
                            }}
                          >
                            {String(plong).padStart(2, '0')}
                          </div>
                          {/* Qty total untuk plong ini */}
                          {(() => {
                            const plongInventories = plongSlots
                              .filter((s) => s.is_occupied)
                              .flatMap((s) => s.inventories || []);
                            const totalQty = plongInventories.reduce(
                              (sum, i) => sum + (i.qty || 0),
                              0,
                            );
                            return totalQty > 0 ? (
                              <div
                                className="text-center text-[11px] font-thin py-0.5 rounded"
                                style={{
                                  background: 'var(--header)',
                                  color: 'var(--text2)',
                                  marginBottom: '4px',
                                }}
                              >
                                {totalQty}
                              </div>
                            ) : (
                              <div
                                className="text-center text-[11px] font-bold py-0.5 rounded"
                                style={{
                                  background: 'rgba(128,128,128,.15)',
                                  color: 'var(--muted-foreground)',
                                  marginBottom: '4px',
                                }}
                              >
                                0 qty
                              </div>
                            );
                          })()}
                          {levelsInRack.map((level) => (
                            <div
                              key={level}
                              className="flex"
                              style={{ gap: `${MAP_SPACING.subGap}px` }}
                            >
                              {subsInPlong.map((sub) => {
                                const slot = plongSlots.find(
                                  (s) => s.level === level && s.sub === sub,
                                );
                                const occ = slot?.is_occupied;
                                const isSelected = selected?.id === slot?.id;
                                const isHighlight =
                                  filterProd && slot && highlightedSlotIds.has(slot.id);
                                const isFloor = slot?.address
                                  ? slot.address.split('.')[1]?.toUpperCase() === 'FL'
                                  : false;

                                let bg = slot ? 'transparent' : 'transparent';
                                let border = slot ? mapColors.emptyBorder : 'transparent';

                                if (isSelected) {
                                  bg = mapColors.selected;
                                  border = mapColors.selectedBorder;
                                } else if (isHighlight) {
                                  bg = mapColors.highlight;
                                  border = mapColors.highlightBorder;
                                } else if (isFloor && occ) {
                                  bg = mapColors.floorOcc;
                                  border = mapColors.floorOccBorder;
                                } else if (isFloor && !occ) {
                                  bg = mapColors.floorEmpty;
                                  border = mapColors.floorEmptyBorder;
                                } else if (occ) {
                                  bg = mapColors.occupied;
                                  border = mapColors.occupiedBorder;
                                }

                                return (
                                  <div
                                    key={sub}
                                    onClick={() => {
                                      if (!slot) return;
                                      setSelected(slot);
                                      setMainItemIdx(0);
                                    }}
                                    onMouseEnter={(e) =>
                                      slot &&
                                      setTooltip({
                                        slot,
                                        x: e.clientX,
                                        y: e.clientY,
                                      })
                                    }
                                    onMouseLeave={() => setTooltip(null)}
                                    className="cursor-pointer transition-all flex-1 relative"
                                    style={{
                                      height: `${MAP_SPACING.subHeight}px`,
                                      minWidth: `${MAP_SPACING.subWidth}px`,
                                      borderRadius: '2px',
                                      background: bg,
                                      border: `1px solid ${border}`,
                                      boxShadow: isHighlight ? 'var(--border)' : 'none',
                                    }}
                                  >
                                    {/* Multiple items indicator */}
                                    {slot && slot.item_count > 1 && (
                                      <span
                                        className="absolute top-0 right-0 w-1.5 h-1.5 rounded-full"
                                        style={{
                                          background: mapColors.multiItem,
                                        }}
                                        title={`${slot.item_count} item`}
                                      />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  const overCapacityCount = slots.filter((s) => s.is_occupied && s.total_qty > 60).length;

  function startMapPan(event: React.PointerEvent<HTMLDivElement>) {
    if ((event.pointerType === 'mouse' && event.button !== 0) || !event.isPrimary) return;

    suppressMapClickRef.current = false;
    mapPointerRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      direction: null,
    };
  }

  function moveMapPan(event: React.PointerEvent<HTMLDivElement>) {
    const pointer = mapPointerRef.current;
    if (!pointer || pointer.pointerId !== event.pointerId) return;

    const deltaX = event.clientX - pointer.startX;
    const deltaY = event.clientY - pointer.startY;
    if (!pointer.direction && Math.abs(deltaX) >= 8 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      pointer.direction = 'x';
    }

    if (pointer.direction !== 'x') return;

    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    event.currentTarget.scrollLeft = pointer.startScrollLeft - deltaX;
  }

  function endMapPan(event: React.PointerEvent<HTMLDivElement>) {
    const pointer = mapPointerRef.current;
    if (!pointer || pointer.pointerId !== event.pointerId) return;

    if (pointer.direction === 'x') {
      suppressMapClickRef.current = true;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    }
    mapPointerRef.current = null;
  }

  // ── Cetak label untuk 1 item spesifik di dalam slot (dipakai baik untuk
  // item utama maupun item lain di daftar "N Item di Lokasi Ini"). ──
  function printItemLabel(item: SlotItem, address: string) {
    if (!item.serial_no) return;
    printLabel({
      serialNo: item.serial_no,
      gudang: chamberLabel,
      produk: item.product_name || '',
      qty: item.qty || 0,
      satuan: item.unit || '',
      exp: item.exp_date || '',
      status: item.product_status || '',
      alamat: address,
      kategori: item.category_name || '',
      pemilik: item.owner_code || '',
      created_by: item.created_by_name || '-',
      printed_by: session?.user?.name || session?.user?.email || '-',
    });
  }

  if (!activeChamber) return <LoadingState />;

  // ── Item yang sedang dianggap "utama" untuk slot terpilih — dipakai untuk
  // seksi "Item Utama" & tombol print default-nya. Fallback ke field
  // top-level `selected` kalau index di luar jangkauan (jaga-jaga). ──
  const mainItem: SlotItem | null = selected
    ? (selected.inventories?.[mainItemIdx] ?? {
        serial_no: selected.serial_no,
        product_name: selected.product_name,
        qty: selected.qty,
        unit: selected.unit,
        exp_date: selected.exp_date,
        category_name: selected.category_name,
        category_color: selected.category_color,
        sku: selected.sku ?? null,
        created_by_name: selected.created_by_name ?? null,
      })
    : null;

  return (
    <div>
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <div className="flex items-end justify-between mb-2 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Peta Gudang
          </h1>
          <div className="text-[12px] mt-0.5 font-semibold" style={{ color: 'var(--dim)' }}>
            Lokasi : {chamberLabel}
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
            {stats.total} slot · {racks.length} rak
          </span>
          <MapMenuDropdown
            totalSlots={stats.total}
            occupiedCount={stats.terisi}
            emptyCount={stats.kosong}
            overCapacityCount={overCapacityCount}
            rackCount={racks.length}
            mapColors={mapColors}
            onMapColorChange={updateMapColor}
            onResetMapColors={resetMapColors}
            onPrintOccupied={() => printSlotList('occupied')}
            onPrintEmpty={() => printSlotList('empty')}
            onPrintAll={printAllLocationsGroupedByRack}
            onPrintOverCapacity={printOverCapacity}
            {...(canPrintMap
              ? {
                  onPrintMapKosong: () => printMap2D('kosong'),
                  onPrintMapTerisi: () => printMap2D('terisi'),
                  onPrintMapImageKosong: () => printMapImagePNG('kosong'),
                  onPrintMapImageTerisi: () => printMapImagePNG('terisi'),
                }
              : {})}
          />
        </div>
      </div>

      {/* ── Filter: rak + pencarian (sejajar search bar inventory) ──────── */}
      <div
        className="mb-4 rounded-lg flex items-center gap-1.5 flex-wrap px-3 py-2"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        <ListFilter size={13} style={{ color: 'var(--dim)' }} aria-hidden />
        <button
          onClick={() => setFilter('all')}
          className="px-2 py-1.5 rounded text-[11px] font-semibold transition-all whitespace-nowrap"
          style={{
            background: filter === 'all' ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
            border: `1px solid ${filter === 'all' ? 'var(--accent)' : 'var(--border)'}`,
            color: filter === 'all' ? 'var(--accent)' : 'var(--dim)',
          }}
        >
          Semua
        </button>
        {racks.map((r: { id: number | string; plongs: number }) => (
          <button
            key={String(r.id)}
            onClick={() => setFilter(r.id)}
            className="px-2 py-1.5 rounded text-[11px] font-semibold transition-all whitespace-nowrap"
            style={{
              background: filter === r.id ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
              border: `1px solid ${filter === r.id ? 'var(--accent)' : 'var(--border)'}`,
              color: filter === r.id ? 'var(--accent)' : 'var(--dim)',
            }}
          >
            Rak {getRackLabel(r.id)}
          </button>
        ))}
        <div
          className="hidden sm:block h-5 w-px shrink-0"
          style={{ background: 'var(--border)' }}
          aria-hidden
        />
        <div ref={inputWrapRef} className="relative flex-1" style={{ minWidth: '180px' }}>
          <Search
            size={13}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--dim)' }}
            aria-hidden
          />
          <div className="flex items-center gap-2">
            <input
              value={filterProd || searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value) setFilterProd('');
                setShowDropdown(true);
              }}
              onFocus={() => setShowDropdown(true)}
              onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Cari produk / SKU..."
              className="form-input flex-1 text-xs py-1.5"
              style={{ paddingLeft: '2.1rem' }}
              aria-label="Cari produk atau SKU di peta"
              aria-autocomplete="list"
              aria-expanded={showDropdown && filteredOptions.length > 0 ? 'true' : 'false'}
              aria-controls="peta-search-listbox"
              role="combobox"
            />
            {filterProd && (
              <button
                onClick={clearFilter}
                className="text-xs px-2 py-1 rounded flex-shrink-0"
                style={{
                  border: '1px solid var(--border)',
                  color: 'var(--dim)',
                }}
                aria-label="Hapus filter produk"
              >
                ✕
              </button>
            )}
          </div>

          {typeof window !== 'undefined' &&
            createPortal(
              <>
                {showDropdown && filteredOptions.length > 0 && dropdownPos && (
                  <div
                    ref={listRef}
                    role="listbox"
                    id="peta-search-listbox"
                    className="rounded-lg overflow-hidden shadow-xl"
                    style={{
                      position: 'fixed',
                      zIndex: 9999,
                      top: dropdownPos.top,
                      left: dropdownPos.left,
                      width: dropdownPos.width,
                      background: 'var(--panel)',
                      border: '1px solid var(--border)',
                      maxHeight: '800px',
                      overflowY: 'auto',
                    }}
                  >
                    {filteredOptions.map((opt, optIdx) => {
                      const matchSku = skuOptions.includes(opt);
                      const hintProduct = slots.find((s) => s.sku === opt)?.product_name;
                      const hintSku = slots.find((s) => s.product_name === opt)?.sku;
                      const isActive = optIdx === activeIdx;
                      const isSelected = filterProd === opt;
                      return (
                        <div
                          key={opt}
                          role="option"
                          aria-selected={isActive || isSelected}
                          data-option-index={optIdx}
                          onMouseDown={() => selectOption(opt)}
                          onMouseEnter={() => setActiveIdx(optIdx)}
                          className="px-3 py-2 text-xs cursor-pointer transition-all"
                          style={{
                            background:
                              isActive || isSelected ? `${mapColors.highlight}26` : 'transparent',
                            color: isActive || isSelected ? mapColors.highlight : 'var(--text)',
                            borderBottom: '1px solid var(--border)',
                          }}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className="font-sans font-bold"
                              style={{
                                color: matchSku ? 'var(--warn)' : 'var(--accent)',
                              }}
                            >
                              {matchSku ? `[${opt}]` : opt}
                            </span>
                            {matchSku && hintProduct && (
                              <span
                                style={{
                                  color: 'var(--dim)',
                                  fontSize: '10px',
                                }}
                              >
                                {hintProduct}
                              </span>
                            )}
                            {!matchSku && hintSku && (
                              <span
                                style={{
                                  color: 'var(--dim)',
                                  fontSize: '10px',
                                }}
                              >
                                SKU: {hintSku}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {showDropdown && searchQuery && filteredOptions.length === 0 && dropdownPos && (
                  <div
                    className="rounded-lg"
                    style={{
                      position: 'fixed',
                      zIndex: 9999,
                      top: dropdownPos.top,
                      left: dropdownPos.left,
                      width: dropdownPos.width,
                      background: 'var(--panel)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="px-3 py-2 text-xs text-center" style={{ color: 'var(--dim)' }}>
                      Tidak ditemukan
                    </div>
                  </div>
                )}
              </>,
              document.body,
            )}
        </div>
        {filterProd && (
          <span
            className="text-[11px] px-2 py-1 rounded font-sans font-bold flex-shrink-0"
            style={{
              background: 'var(--header)',
              border: `1px solid ${mapColors.highlightBorder}55`,
              color: mapColors.highlight,
            }}
          >
            {filterProd} · {highlightCount} lokasi
          </span>
        )}
      </div>

      {/* ── Stats: dipisah slot Rak vs Floor/Transit ─────────────────────── */}
      <div className="grid sm:grid-cols-2 gap-2 mb-4">
        {[
          {
            label: 'Rak',
            accent: 'var(--accent)',
            total: stats.rakTotal,
            terisi: stats.rakTerisi,
            kosong: stats.rakKosong,
          },
          {
            label: 'Floor / Transit',
            accent: mapColors.floorOcc,
            total: stats.floorTotal,
            terisi: stats.floorTerisi,
            kosong: stats.floorKosong,
          },
        ].map((group) => (
          <div
            key={group.label}
            className="rounded-lg px-4 py-2.5"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
              borderLeft: `3px solid ${group.accent}`,
            }}
          >
            <div
              className="text-[10px] font-bold uppercase tracking-widest font-sans"
              style={{ color: group.accent }}
            >
              {group.label}
            </div>
            <div className="grid grid-cols-3 gap-2 mt-1.5 text-center">
              {[
                { label: 'Total', val: group.total },
                { label: 'Terisi', val: group.terisi },
                { label: 'Kosong', val: group.kosong },
              ].map((s) => (
                <div key={s.label}>
                  <div
                    className="font-black text-xl leading-none font-sans tabular-nums"
                    style={{ color: group.accent }}
                  >
                    {s.val}
                  </div>
                  <div
                    className="text-[10px] uppercase tracking-widest mt-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    {s.label}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* ── Peta memakai lebar penuh. Detail slot tampil sebagai popup
          (lihat bagian bawah) saat user mengklik slot. ── */}
      <div className="mb-4">
        {/* ── Peta ─────────────────────────────────────────────────────────────── */}
        <div
          className="rounded-lg overflow-hidden flex-1 w-full min-w-0 max-w-full"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            className="px-4 py-2.5 flex items-center justify-between flex-wrap gap-2"
            style={{
              background: 'var(--header)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <span
              className="text-xs font-bold tracking-widest uppercase"
              style={{ color: 'var(--text2)' }}
            >
              Denah Interaktif
            </span>
            <div className="flex gap-2 items-center">
              {/* Toggle 2D / 3D */}
              <div
                className="flex items-center rounded overflow-hidden"
                style={{ border: '1px solid rgb(var(--accent-rgb) / .25)' }}
              >
                <button
                  onClick={() => setViewMode('2d')}
                  className="px-2.5 py-1 text-[11px] font-bold tracking-widest uppercase"
                  style={{
                    background:
                      viewMode === '2d'
                        ? 'rgb(var(--accent-rgb) / .2)'
                        : 'rgb(var(--accent-rgb) / .05)',
                    color: 'var(--text2)',
                  }}
                  title="Tampilan 2D"
                >
                  2D
                </button>
                <button
                  onClick={() => setViewMode('3d')}
                  className="px-2.5 py-1 text-[11px] font-bold tracking-widest uppercase"
                  style={{
                    background:
                      viewMode === '3d'
                        ? 'rgb(var(--accent-rgb) / .2)'
                        : 'rgb(var(--accent-rgb) / .05)',
                    color: 'var(--text2)',
                  }}
                  title="Tampilan 3D interaktif (drag untuk rotate, scroll untuk zoom)"
                >
                  3D
                </button>
              </div>

              {/* Zoom Controls — hanya relevan untuk tampilan 2D */}
              <div
                className="flex items-center gap-1.5"
                style={{ display: viewMode === '2d' ? 'flex' : 'none' }}
              >
                <button
                  onClick={() => setMapZoom(Math.max(50, mapZoom - 10))}
                  className="px-2 py-1 rounded text-xs"
                  style={{
                    background: 'rgb(var(--accent-rgb) / .1)',
                    border: '1px solid rgb(var(--accent-rgb) / .25)',
                    color: 'var(--text2)',
                  }}
                  title="Zoom out"
                >
                  −
                </button>
                <span
                  className="text-[11px] font-sans font-bold w-10 text-center"
                  style={{ color: 'var(--text2)' }}
                >
                  {mapZoom}%
                </span>
                <button
                  onClick={() => setMapZoom(Math.min(200, mapZoom + 10))}
                  className="px-2 py-1 rounded text-xs"
                  style={{
                    background: 'rgb(var(--accent-rgb) / .1)',
                    border: '1px solid rgb(var(--accent-rgb) / .25)',
                    color: 'var(--text2)',
                  }}
                  title="Zoom in"
                >
                  +
                </button>
                <button
                  onClick={() => setMapZoom(100)}
                  className="px-2 py-1 rounded text-xs"
                  style={{
                    background:
                      mapZoom === 100
                        ? 'rgb(var(--accent-rgb) / .2)'
                        : 'rgb(var(--accent-rgb) / .1)',
                    border: '1px solid rgb(var(--accent-rgb) / .25)',
                    color: 'var(--text2)',
                  }}
                  title="Reset zoom"
                >
                  ↺
                </button>
              </div>

              {/* Legend — mengikuti warna yang diatur di Menu → Warna Peta */}
              <div className="flex gap-3 text-[11px]" style={{ color: 'var(--text2)' }}>
                {[
                  {
                    label: 'Kosong',
                    bg: 'transparent',
                    border: mapColors.emptyBorder,
                  },
                  {
                    label: 'Terisi',
                    bg: mapColors.occupied,
                    border: mapColors.occupiedBorder,
                  },
                  {
                    label: 'Floor',
                    bg: mapColors.floorOcc,
                    border: mapColors.floorOccBorder,
                  },
                  {
                    label: 'Produk dicari',
                    bg: mapColors.highlight,
                    border: mapColors.highlightBorder,
                  },
                  {
                    label: 'Terpilih',
                    bg: mapColors.selected,
                    border: mapColors.selectedBorder,
                  },
                ].map((leg) => (
                  <span key={leg.label} className="flex items-center gap-1">
                    <span
                      className="w-2.5 h-2.5 rounded-sm inline-block"
                      style={{
                        background: leg.bg,
                        border: `1px solid ${leg.border}`,
                      }}
                    />
                    {leg.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Scrollable map container */}
          <div
            className={
              viewMode === '2d' ? 'w-full min-w-0 max-w-full overflow-x-auto overflow-y-auto' : ''
            }
            onPointerDown={viewMode === '2d' ? startMapPan : undefined}
            onPointerMove={viewMode === '2d' ? moveMapPan : undefined}
            onPointerUp={viewMode === '2d' ? endMapPan : undefined}
            onPointerCancel={viewMode === '2d' ? endMapPan : undefined}
            onClickCapture={
              viewMode === '2d'
                ? (event) => {
                    if (!suppressMapClickRef.current) return;
                    event.preventDefault();
                    event.stopPropagation();
                    suppressMapClickRef.current = false;
                  }
                : undefined
            }
            style={{
              width: viewMode === '2d' ? '100%' : undefined,
              minWidth: viewMode === '2d' ? 0 : undefined,
              maxWidth: viewMode === '2d' ? '100%' : undefined,
              maxHeight: viewMode === '2d' ? '900px' : undefined,
              background: 'var(--panel)',
              touchAction: viewMode === '2d' ? 'pan-y' : undefined,
              overscrollBehavior: viewMode === '2d' ? 'contain' : undefined,
              WebkitOverflowScrolling: viewMode === '2d' ? 'touch' : undefined,
              cursor: viewMode === '2d' ? 'grab' : undefined,
            }}
          >
            {loading ? (
              <div className="p-8 text-center" style={{ color: 'var(--text2)' }}>
                <LoadingState small />
              </div>
            ) : viewMode === '3d' ? (
              <WarehouseMap3D
                slots={slots}
                racks={racks}
                filter={filter}
                chamberLabel={chamberLabel}
                layoutType={chamberType}
                filterProd={filterProd}
                highlightedSlotIds={highlightedSlotIds}
                selectedId={selected?.id ?? null}
                onSelectSlot={(slot) => {
                  setSelected(slot);
                  setMainItemIdx(0);
                }}
                onHoverSlot={setTooltip}
                getRackLabel={getRackLabel}
                corridorPairs={activeChamber?.corridor_config ?? undefined}
                mapColors={mapColors}
              />
            ) : (
              renderMap()
            )}
          </div>

          <div
            className="px-4 py-2 text-[11px]"
            style={{
              borderTop: '1px solid rgba(13,48,85,.3)',
              color: 'var(--dim)',
            }}
          >
            Klik slot untuk melihat detail · Format alamat:{' '}
            <span className="font-sans">{chamberType}</span>
            {activeChamber?.layout_config && <> · {stats.total} slot terdaftar</>}
            {filterProd && (
              <>
                {' '}
                ·{' '}
                <span style={{ color: mapColors.highlight }}>
                  {highlightCount} slot berisi {filterProd}
                </span>
              </>
            )}
          </div>
        </div>
      </div>
      {/* end Peta */}

      {/* ── Popup detail slot ─────────────────────────────────────────────── */}
      {selected &&
        typeof window !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 flex items-center justify-center p-4"
            style={{ zIndex: 10000, background: 'rgba(0,0,0,.55)' }}
            onClick={() => setSelected(null)}
            role="dialog"
            aria-modal="true"
            aria-label={`Detail slot ${selected.address}`}
          >
            <div
              className="w-full max-w-[520px] max-h-[90vh] overflow-y-auto rounded-lg shadow-2xl"
              style={{
                background: 'var(--detail-bg)',
                border: '1px solid var(--border)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="px-4 py-2.5 flex items-center justify-between sticky top-0 z-10"
                style={{
                  background: 'var(--header)',
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <span
                  className="text-xs font-bold tracking-widest uppercase"
                  style={{ color: 'var(--text2)' }}
                >
                  Detail Slot
                </span>
                <button
                  onClick={() => setSelected(null)}
                  aria-label="Tutup"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text2)',
                    cursor: 'pointer',
                  }}
                >
                  ✕
                </button>
              </div>
              <div className="p-4">
                <div className="flex items-center gap-3 flex-wrap mb-1">
                  {/* Address Badge */}
                  <span className="font-sans font-bold text-xl tracking-widest px-3 py-1 text-[var(--text)]">
                    {selected.address}
                  </span>

                  {/* Search Match Badge */}
                  {filterProd && highlightedSlotIds.has(selected.id) && (
                    <span className="px-2 py-0.5 rounded text-xs font-bold bg-orange-500/15 border border-orange-500/40 text-orange-500">
                      🔍 Produk/SKU yang dicari
                    </span>
                  )}

                  {/* Total Item Count Badge */}
                  {selected.item_count > 1 && (
                    <div className="px-3 py-1 rounded border border-[var(--border)] text-[var(--text)] text-xs font-bold uppercase tracking-widest">
                      Total: {selected.total_qty} {selected.unit}
                    </div>
                  )}
                </div>

                {/* Parsed address */}
                {(() => {
                  const parts = parseAddress(selected.address, chamberType);
                  return (
                    <div className="flex flex-wrap gap-2 mb-4">
                      {Object.entries(parts).map(([k, v]) => (
                        <div
                          key={k}
                          className="px-2 py-1 rounded text-[11px]"
                          style={{
                            background: 'rgb(var(--accent-rgb) / .06)',
                            border: '1px solid rgb(var(--accent-rgb) / .15)',
                          }}
                        >
                          <span style={{ color: 'var(--dim)' }}>{k}: </span>
                          <span className="font-sans font-bold" style={{ color: 'var(--accent)' }}>
                            {v}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {selected.is_occupied ? (
                  <div>
                    {/* Tampilkan semua items jika ada lebih dari 1 */}
                    {selected.item_count > 1 && (
                      <div
                        className="mb-4 p-3 rounded-lg border-l-4"
                        style={{
                          background: 'rgba(255,107,53,.05)',
                          borderLeftColor: 'var(--accent)',
                        }}
                      >
                        <div
                          className="text-small font-bold uppercase tracking-widest mb-2"
                          style={{ color: 'var(--text)' }}
                        >
                          {selected.item_count} Item
                        </div>
                        <div className="space-y-2">
                          {selected.inventories.map((item, idx) => {
                            const isMain = idx === mainItemIdx;
                            return (
                              <div
                                key={idx}
                                className="p-2.5 rounded"
                                style={{
                                  background: isMain ? 'var(--panel)' : 'var(--bg)',
                                  border: isMain
                                    ? '1px solid var(--accent)'
                                    : '1px solid var(--border)',
                                }}
                              >
                                <div className="flex items-center justify-between mb-2 flex-wrap gap-1">
                                  <span className="flex items-center gap-1.5">
                                    <span
                                      className="text-xs font-bold"
                                      style={{ color: 'var(--accent)' }}
                                    >
                                      Item {idx + 1}
                                    </span>
                                    {isMain && (
                                      <span
                                        className="px-1.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-widest"
                                        style={{
                                          color: 'var(--text)',
                                        }}
                                      >
                                        ★
                                      </span>
                                    )}
                                  </span>
                                  <span
                                    className="text-xs font-sans"
                                    style={{ color: 'var(--text)' }}
                                  >
                                    {item.qty} {item.unit}
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 gap-2 text-[11px]">
                                  <div>
                                    <span style={{ color: 'var(--dim)' }}>Produk:</span>
                                    <span
                                      className="ml-1 font-semibold uppercase *:font-sans"
                                      style={{ color: 'var(--text)' }}
                                    >
                                      {item.product_name}
                                    </span>
                                  </div>
                                  {item.owner_code && (
                                    <div>
                                      <span style={{ color: 'var(--dim)' }}>Pemilik:</span>
                                      <span
                                        className="ml-1 font-sans font-bold"
                                        style={{ color: 'var(--accent)' }}
                                        title={item.owner_name || ''}
                                      >
                                        {item.owner_code}
                                      </span>
                                    </div>
                                  )}
                                  {item.sku && (
                                    <div>
                                      <span style={{ color: 'var(--dim)' }}>SKU:</span>
                                      <span
                                        className="ml-1 font-sans font-bold"
                                        style={{ color: 'var(--text)' }}
                                      >
                                        {item.sku}
                                      </span>
                                    </div>
                                  )}
                                  {item.serial_no && (
                                    <div className="col-span-2">
                                      <span style={{ color: 'var(--dim)' }}>Serial:</span>
                                      <span
                                        className="ml-1 font-sans font-bold text-[11px]"
                                        style={{ color: 'var(--text)' }}
                                      >
                                        {item.serial_no}
                                      </span>
                                    </div>
                                  )}
                                  {item.exp_date && (
                                    <div className="col-span-2">
                                      <span style={{ color: 'var(--dim)' }}>Exp Date:</span>
                                      <span className="ml-1 font-sans font-bold">
                                        {format(new Date(item.exp_date), 'd MMM yyyy', {
                                          locale: id,
                                        })}
                                      </span>
                                    </div>
                                  )}
                                </div>

                                {/* ── Aksi per item: cetak label item ini, dan (kalau
                              belum jadi utama) tombol untuk menjadikannya
                              item utama. Sebelumnya hanya item utama yang
                              bisa dicetak labelnya — sekarang tiap item bisa
                              dicetak masing-masing. ── */}
                                <div className="flex gap-2 mt-2.5 flex-wrap">
                                  {item.serial_no && (
                                    <button
                                      onClick={() => printItemLabel(item, selected.address)}
                                      className="px-2.5 py-1 rounded text-[11px] font-semibold"
                                      title="Cetak label"
                                      style={{
                                        background: 'var(--bg)',
                                        border: '1px solid var(--border)',
                                        color: 'var(--text)',
                                      }}
                                    >
                                      🖨️ Print
                                    </button>
                                  )}
                                  {!isMain && (
                                    <button
                                      onClick={() => setMainItemIdx(idx)}
                                      className="px-2.5 py-1 rounded text-[11px] font-semibold"
                                      title="Jadikan item utama"
                                      style={{
                                        background: 'var(--bg)',
                                        border: '1px solid var(--border)',
                                        color: 'var(--text)',
                                      }}
                                    >
                                      ⭐
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Detail item utama */}
                    <div className="mb-4">
                      <div
                        className="text-xs font-bold uppercase tracking-widest mb-2"
                        style={{ color: 'var(--dim)' }}
                      >
                        {selected.item_count > 1 ? 'Item Utama' : 'Detail Item'}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                        {[
                          ['Produk', mainItem?.product_name || '—'],
                          ['SKU', mainItem?.sku || '—'],
                          ['Serial No', mainItem?.serial_no || '—'],
                          ['Qty', `${mainItem?.qty || 0} ${mainItem?.unit || ''}`],
                          [
                            'Exp Date',
                            mainItem?.exp_date
                              ? format(new Date(mainItem.exp_date), 'd MMM yyyy', {
                                  locale: id,
                                })
                              : '—',
                          ],
                        ].map(([k, v]) => (
                          <div key={k as string}>
                            <div
                              className="text-[11px] uppercase tracking-widest"
                              style={{ color: 'var(--dim)' }}
                            >
                              {k}
                            </div>
                            <div
                              className="font-semibold mt-0.5 font-sans text-xs"
                              style={{ color: 'var(--text)' }}
                            >
                              {v as string}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Total qty jika multiple items */}

                    {mainItem?.serial_no && (
                      <button
                        onClick={() => printItemLabel(mainItem, selected.address)}
                        className="mt-3 px-4 py-2 rounded text-sm font-semibold"
                        style={{
                          background: 'var(--bg)',
                          border: '1px solid var(--border)',
                          color: 'var(--text)',
                        }}
                      >
                        🖨️ Print Label
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="text-sm" style={{ color: 'var(--dim)' }}>
                    Slot ini kosong.
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* ── Tooltip ───────────────────────────────────────────────────────────── */}
      {tooltip && !selected && (
        <div
          className="fixed z-50 pointer-events-none rounded-md px-2.5 py-1.5 text-xs font-sans"
          style={{
            top: tooltip.y - 40,
            left: tooltip.x + 12,
            background: 'var(--bg)',
            border: `1px solid ${filterProd && highlightedSlotIds.has(tooltip.slot.id) ? mapColors.highlightBorder : 'var(--border)'}`,
            boxShadow:
              filterProd && highlightedSlotIds.has(tooltip.slot.id)
                ? `0 0 14px ${mapColors.highlight}80`
                : '0 0 14px rgb(var(--accent-rgb) / .3)',
            lineHeight: 1.6,
          }}
        >
          <div
            style={{
              color: 'var(--text)',
              fontWeight: 700,
            }}
          >
            {tooltip.slot.address}
          </div>
          {tooltip.slot.sku && (
            <div style={{ color: 'var(--br)', fontSize: '10px' }}>[{tooltip.slot.sku}]</div>
          )}
          {tooltip.slot.is_occupied ? (
            <div>
              <div style={{ color: 'var(--text)' }}>📦 {tooltip.slot.product_name}</div>
              <div style={{ color: 'var(--accent2)', fontSize: '11px' }}>
                {tooltip.slot.total_qty} {tooltip.slot.unit}
              </div>
              {tooltip.slot.item_count > 1 && (
                <div
                  style={{
                    color: mapColors.multiItem,
                    fontSize: '10px',
                    marginTop: '2px',
                    fontWeight: 'bold',
                  }}
                >
                  ⚠️ {tooltip.slot.item_count} item
                </div>
              )}
            </div>
          ) : (
            <div style={{ color: 'var(--accent2)' }}>✅ Kosong</div>
          )}
        </div>
      )}
    </div>
  );
}



