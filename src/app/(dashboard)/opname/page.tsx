'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Printer,
  ChevronDown,
  ChevronRight,
  Lock,
  Scale,
  SlidersHorizontal,
  ListFilter,
  Plus,
  CalendarClock,
  X,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  ScanLine,
  Hash,
  Eye,
  Check,
  User,
  Building2,
  Search,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPost, apiPatch, apiDelete, rpc } from '@/lib/api';
import type { OpnameSession, OpnameItem, Owner } from '@/types';
import { format, parseISO } from 'date-fns';
import { id } from 'date-fns/locale';
import { useChamber } from '@/context/ChamberContext';
import OpnameAdjustmentPanel from '@/components/opname/OpnameAdjustmentPanel';
import * as XLSX from 'xlsx';
import LoadingState from '@/components/LoadingState';
import { compareByAddressSort } from '@/lib/addressSort';

function genCode() {
  return (
    'OPN-' +
    new Date().toISOString().slice(0, 10).replace(/-/g, '') +
    '-' +
    Math.random().toString(36).substr(2, 4).toUpperCase()
  );
}

const STATUS_STYLE: Record<string, string> = {
  pending: 'rgba(255,194,53,.12)|rgba(255,194,53,.4)|var(--accent)',
  match: 'rgba(0,255,157,.12)|rgba(0,255,157,.4)|var(--dim)',
  surplus: 'rgb(var(--accent-rgb) / .12)|rgb(var(--accent-rgb) / .4)|var(--accent3)',
  shortage: 'rgba(255,92,53,.12)|rgba(255,92,53,.4)|var(--accent2)',
  ghost: 'rgba(180,180,180,.12)|rgba(180,180,180,.4)|#aaa',
};

const STATUS_LABEL: Record<string, string> = {
  pending: 'Belum dihitung',
  match: 'Sesuai',
  surplus: 'Lebih',
  shortage: 'Kurang',
  ghost: 'Tidak ditemukan',
};

function itemStatus(qtySystem: number, qtyActual: number | null): OpnameItem['status'] {
  if (qtyActual === null) return 'pending';
  if (qtyActual === 0 && qtySystem > 0) return 'ghost';
  if (qtyActual > qtySystem) return 'surplus';
  if (qtyActual < qtySystem) return 'shortage';
  return 'match';
}

// ─── Penanda "Temuan" (produk ditemukan di rak, tidak ada di daftar opname) ──
// Disimpan sebagai tag pada kolom notes, mengikuti pola yang sama dengan
// tag [TIPE:...] pada notes sesi opname.
const FOUNDING_TAG = '[TEMUAN]';

function isFoundingItem(item: Pick<OpnameItem, 'notes'>): boolean {
  return !!item.notes && item.notes.includes(FOUNDING_TAG);
}

function getCleanItemNotes(notes: string | null): string {
  if (!notes) return '';
  return notes.replace(FOUNDING_TAG, '').trim();
}

// ─── Helper: ekstrak filter address berdasarkan tipe chamber ─────────────────
function extractAddressParts(address: string, chamberType: string) {
  const parts = address.split('.');
  switch (chamberType) {
    case 'legacy': {
      // format: CODE.rack.plong.subLevel  e.g. C3.1.01.A1
      return {
        rack: parts[1] || '',
        second: parts[2] || '', // plong
        third: parts[3]?.[0] || '', // sub (A/B/C/D)
        level: parts[3]?.slice(1) || '', // level number
      };
    }
    case 'jombang': {
      // format: FG.CS2.{rack}{level}.B{row}
      const rl = parts[2] || '';
      const m = rl.match(/^([A-Za-z]+)(\d*)$/);
      return {
        rack: m?.[1] || '',
        second: m?.[2] || '', // tingkat
        third: (parts[3] || '').replace(/\D/g, ''), // baris
        level: m?.[2] || '',
      };
    }
    case 'bali':
    case 'bekasi': {
      // format: BL-CS1.{rack}{level}.B{row}
      const rl = parts[1] || '';
      const m = rl.match(/^([A-Za-z]+)(\d*)$/);
      return {
        rack: m?.[1] || '',
        second: m?.[2] || '',
        third: (parts[2] || '').replace(/\D/g, ''),
        level: m?.[2] || '',
      };
    }
    case 'bandung': {
      // format: BDG.C1.{rack}{level}.B{row}
      const rl = parts[2] || '';
      const m = rl.match(/^([A-Za-z]+)(\d*)$/);
      return {
        rack: m?.[1] || '',
        second: m?.[2] || '',
        third: (parts[3] || '').replace(/\D/g, ''),
        level: m?.[2] || '',
      };
    }
    default:
      return { rack: '', second: '', third: '', level: '' };
  }
}

function getFilterLabels(chamberType: string) {
  switch (chamberType) {
    case 'legacy':
      return { rack: 'Rak', second: 'Plong', third: 'Sub (A/B/C/D)' };
    case 'jombang':
    case 'bali':
    case 'bekasi':
    case 'bandung':
      return { rack: 'Rak', second: 'Tingkat', third: 'Baris' };
    default:
      return { rack: 'Rak', second: 'Plong/Tingkat', third: 'Baris/Sub' };
  }
}

// Bangun query ilike filter berdasarkan chamberType
function buildAddressFilters(
  chamberType: string,
  fRack: string,
  fSecond: string,
  fThird: string,
): { rack?: string; second?: string; third?: string } {
  return { rack: fRack, second: fSecond, third: fThird };
}

// Cek apakah address cocok dengan filter
function matchesAddressFilter(
  address: string,
  chamberType: string,
  fRack: string,
  fSecond: string,
  fThird: string,
): boolean {
  if (!fRack && !fSecond && !fThird) return true;
  const parts = extractAddressParts(address, chamberType);
  if (fRack && parts.rack !== fRack) return false;
  if (fSecond && parts.second !== fSecond) return false;
  if (fThird && parts.third !== fThird) return false;
  return true;
}

export default function OpnamePage() {
  const { data: session } = useSession();
  const { activeChamber, chamberLabel, warehouseCode, userRole } = useChamber();
  const isOperator = userRole === 'operator';

  const chamberType = activeChamber?.layout_config?.type || 'legacy';
  const filterLabels = getFilterLabels(chamberType);

  const [sessions, setSessions] = useState<OpnameSession[]>([]);
  const [activeSession, setActive] = useState<OpnameSession | null>(null);
  const [items, setItems] = useState<OpnameItem[]>([]);
  const [loadingSess, setLoadingSess] = useState(true);
  const [loadingItems, setLoadingItems] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAdjPanel, setShowAdjPanel] = useState(false);

  const [showNew, setShowNew] = useState(false);
  const [newMode, setNewMode] = useState<'scan' | 'qty'>('scan');
  const [newNotes, setNewNotes] = useState('');

  useEffect(() => {
    if (isOperator) setNewMode('qty');
  }, [isOperator]);

  const [executionType, setExecutionType] = useState<
    'Mandiri' | 'Audit Internal' | 'Audit Eksternal'
  >('Mandiri');
  const [userProfiles, setUserProfiles] = useState<Record<string, string>>({});

  // ── Filter muat inventory (mode QTY) ──
  const [fRack, setFRack] = useState('');
  const [fSecond, setFSecond] = useState(''); // plong / tingkat
  const [fThird, setFThird] = useState(''); // sub / baris
  // Filter legacy compat (used internally)
  const [fPlong, setFPlong] = useState('');

  // ── Opsi filter dinamis dari slots ──
  const [allRackOptions, setAllRackOptions] = useState<string[]>([]);
  const [allSecondOptions, setAllSecondOptions] = useState<string[]>([]);
  const [allThirdOptions, setAllThirdOptions] = useState<string[]>([]);

  const [invSearch, setInvSearch] = useState('');
  // ── Filter tabel Item Opname (status & rak) ──
  const [itemStatusFilter, setItemStatusFilter] = useState<string>('all');
  // Draft untuk UI — filter status baru benar-benar diterapkan saat user
  // menekan "Terapkan", supaya baris tidak hilang saat sedang diedit.
  const [itemStatusDraft, setItemStatusDraft] = useState<string>('all');
  const [itemRackFilter, setItemRackFilter] = useState<string>('all');
  const [itemLevelFilter, setItemLevelFilter] = useState<string>('all');

  // Reset filter tabel saat berpindah sesi opname
  useEffect(() => {
    setItemStatusFilter('all');
    setItemStatusDraft('all');
    setItemRackFilter('all');
    setItemLevelFilter('all');
  }, [activeSession?.id]);

  const [scanInput, setScanInput] = useState('');
  const scanRef = useRef<HTMLInputElement>(null);

  // ── Form Temuan (produk ditemukan, belum ada di daftar sesi) ──
  const [showFoundingModal, setShowFoundingModal] = useState(false);
  const [foundingSaving, setFoundingSaving] = useState(false);
  const [founding, setFounding] = useState({
    address: '',
    sku: '',
    product_name: '',
    category_id: '' as string | null,
    qty: '',
    unit: 'Karton',
    exp_date_actual: '',
    condition: '',
    owner_id: '',
  });
  const [owners, setOwners] = useState<Owner[]>([]);
  const [foundingAddressManual, setFoundingAddressManual] = useState(false);
  const [foundingAddressQuery, setFoundingAddressQuery] = useState('');
  const [showAddressSuggestions, setShowAddressSuggestions] = useState(false);
  const [foundingAddressIdx, setFoundingAddressIdx] = useState(-1);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const [foundingProductManual, setFoundingProductManual] = useState(false);
  const [foundingProductQuery, setFoundingProductQuery] = useState('');
  const [showProductSuggestions, setShowProductSuggestions] = useState(false);

  // Reset state combobox alamat tiap kali modal temuan dibuka/ditutup
  useEffect(() => {
    setFoundingAddressQuery('');
    setShowAddressSuggestions(false);
    setFoundingAddressIdx(-1);
  }, [showFoundingModal]);

  // ── Modal pilihan mode cetak lembar opname (Ringkas / Detail Rak / Export Excel) ──
  const [showPrintModal, setShowPrintModal] = useState(false);

  // ── Modal pilihan laporan hasil (Komprehensif / Detail) ──
  const [showReportModal, setShowReportModal] = useState(false);

  // ── Dropdown grup "Aksi Sesi" (Tutup Sesi / Adjustment) ──
  const [showActionMenu, setShowActionMenu] = useState(false);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setShowActionMenu(false);
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // ── Load sessions ──
  const loadSessions = useCallback(async () => {
    if (!activeChamber) return;
    setLoadingSess(true);
    const data = await apiGet('/api/opname-sessions', {
      chamber_id: activeChamber.id,
      limit: '20',
    });
    setSessions(data || []);
    setLoadingSess(false);
  }, [activeChamber]);

  // ── Load filter options dari inventory ──
  const loadFilterOptions = useCallback(async () => {
    if (!activeChamber) return;
    const data = await apiGet('/api/inventory', {
      chamber_id: activeChamber.id,
      fields: 'address',
      limit: '5000',
    });

    const racks = new Set<string>();
    const seconds = new Set<string>();
    const thirds = new Set<string>();

    for (const row of data || []) {
      const p = extractAddressParts(row.address || '', chamberType);
      if (p.rack) racks.add(p.rack);
      if (p.second) seconds.add(p.second);
      if (p.third) thirds.add(p.third);
    }

    const sortSet = (s: Set<string>) =>
      Array.from(s).sort((a, b) => {
        const na = Number(a),
          nb = Number(b);
        if (!isNaN(na) && !isNaN(nb)) return na - nb;
        return a.localeCompare(b);
      });

    setAllRackOptions(sortSet(racks));
    setAllSecondOptions(sortSet(seconds));
    setAllThirdOptions(sortSet(thirds));
  }, [activeChamber, chamberType]);

  // ── Load items ──
  const loadItems = useCallback(async (sessionId: string) => {
    setLoadingItems(true);
    const data = await apiGet('/api/opname-items', {
      session_id: sessionId,
      limit: '100000',
    });
    setItems(data || []);
    setLoadingItems(false);
  }, []);

  useEffect(() => {
    if (activeChamber) {
      loadSessions();
      loadFilterOptions();
    }
  }, [activeChamber, loadSessions, loadFilterOptions]);

  useEffect(() => {
    async function fetchProfiles() {
      const data = await apiGet('/api/profiles', { basic: 'true' });
      if (data) {
        const profiles = Array.isArray(data) ? data : [data];
        const map: Record<string, string> = {};
        profiles.forEach((p: any) => {
          map[p.id] = p.full_name || p.email || p.id;
        });
        setUserProfiles(map);
      }
    }
    fetchProfiles();
  }, []);

  // ── Master produk & alamat slot (untuk form Temuan — pilih dari master, bukan ketik manual) ──
  const [productMaster, setProductMaster] = useState<
    {
      id: string;
      name: string;
      sku: string | null;
      default_unit: string | null;
      category_id: string | null;
    }[]
  >([]);
  const [slotAddresses, setSlotAddresses] = useState<string[]>([]);

  useEffect(() => {
    const locationId = activeChamber?.location_id;
    if (!locationId) return;
    async function fetchOwners() {
      // Hanya pemilik yang terdaftar di lokasi chamber aktif.
      const rows: Owner[] =
        (await apiGet('/api/owners', { active: 'true', location_id: locationId })) || [];
      setOwners(rows);
      setFounding((f) => ({
        ...f,
        owner_id: rows.some((o) => o.id === f.owner_id)
          ? f.owner_id
          : rows.find((o) => o.is_default)?.id || rows[0]?.id || '',
      }));
    }
    fetchOwners().catch((err) => console.warn('Gagal memuat pemilik barang:', err));
  }, [activeChamber?.location_id]);

  useEffect(() => {
    async function fetchProductMaster() {
      const data = await apiGet('/api/products', { active: 'true' });
      setProductMaster(Array.isArray(data) ? data : data ? [data] : []);
    }
    fetchProductMaster();
  }, []);

  useEffect(() => {
    async function fetchSlotAddresses() {
      if (!activeChamber) return;
      const data = await apiGet('/api/pallet-slots', { chamber_id: activeChamber.id });
      const list = Array.isArray(data) ? data : [];
      const addrs = Array.from(
        new Map<string, number | null | undefined>(
          list.map((s: any) => [s.address, s.address_sort]),
        ).entries(),
      )
        .filter(([a]) => Boolean(a))
        .sort(
          ([, aSort], [, bSort]) =>
            (Number(aSort) || Number.MAX_SAFE_INTEGER) - (Number(bSort) || Number.MAX_SAFE_INTEGER),
        )
        .map(([a]) => a) as string[];
      setSlotAddresses(addrs);
    }
    fetchSlotAddresses();
  }, [activeChamber]);

  useEffect(() => {
    if (activeSession) loadItems(activeSession.id);
  }, [activeSession, loadItems]);

  // ── Buat sesi baru ──
  async function createSession() {
    if (!activeChamber) return;
    setSaving(true);
    const userId = (session?.user as any)?.id;
    const notesValue = [`[TIPE:${executionType}]`, newNotes || null].filter(Boolean).join(' ');

    try {
      const data = await apiPost('/api/opname-sessions', {
        session_code: genCode(),
        mode: newMode,
        notes: notesValue,
        warehouse: warehouseCode,
        chamber_id: activeChamber.id,
        created_by: userId,
      });
      setActive(data);
      setShowNew(false);
      setNewNotes('');
      setExecutionType('Mandiri');
      await loadSessions();
    } catch (err: any) {
      alert('Gagal buat sesi: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  // ── Mode QTY: load inventory dengan filter partial ──
  async function loadInventoryToSession() {
    if (!activeSession || !activeChamber) return;
    setSaving(true);

    const scopeParts: string[] = [];
    if (fRack) scopeParts.push(`${filterLabels.rack} ${fRack}`);
    if (fSecond) scopeParts.push(`${filterLabels.second} ${fSecond}`);
    if (fThird) scopeParts.push(`${filterLabels.third} ${fThird}`);
    const scopeLabel = scopeParts.length > 0 ? scopeParts.join(', ') : 'Semua';

    try {
      const params: Record<string, string> = {
        chamber_id: activeChamber.id,
        with_product: 'true',
        limit: '100000',
      };
      if (fRack) params.address_rack = fRack;

      let inv = await apiGet('/api/inventory', params);
      inv = inv || [];

      // Filter presisi berdasarkan second & third
      if (fSecond || fThird) {
        inv = inv.filter((i: any) =>
          matchesAddressFilter(i.address || '', chamberType, fRack, fSecond, fThird),
        );
      }

      if (inv.length === 0) {
        alert(`Tidak ada inventory untuk filter: ${scopeLabel}`);
        setSaving(false);
        return;
      }

      const existingSerials = new Set(items.map((i) => i.serial_no));
      const toInsert = inv
        .filter((i: any) => !existingSerials.has(i.serial_no))
        .map((i: any) => ({
          session_id: activeSession.id,
          inventory_id: i.id,
          serial_no: i.serial_no,
          address: i.address,
          product_name: i.product_name,
          category_id: i.category_id,
          sku: i.sku || null,
          unit: i.unit,
          exp_date: i.exp_date || null,
          qty_system: i.qty,
          qty_actual: null,
          status: 'pending',
        }));

      if (toInsert.length === 0) {
        alert(`Semua inventory dari scope "${scopeLabel}" sudah ada di sesi ini`);
        setSaving(false);
        return;
      }

      // Insert in batches of 200
      const BATCH = 200;
      for (let i = 0; i < toInsert.length; i += BATCH) {
        await apiPost('/api/opname-items', toInsert.slice(i, i + BATCH));
      }

      await loadItems(activeSession.id);
      alert(`✅ ${toInsert.length} item dimuat dari scope: ${scopeLabel}`);
    } catch (err: any) {
      alert('Gagal load inventory: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  // ── Mode SCAN ──
  async function processScan(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    const sn = scanInput.trim().toUpperCase();
    if (!sn || !activeSession) return;
    setScanInput('');

    const existing = items.find((i) => i.serial_no === sn);
    if (existing) {
      const newQty = (existing.qty_actual || 0) + 1;
      const newStatus = itemStatus(existing.qty_system, newQty);
      await apiPatch('/api/opname-items', {
        id: existing.id,
        qty_actual: newQty,
        status: newStatus,
      });
      await loadItems(activeSession.id);
      return;
    }

    try {
      const invData = await apiGet('/api/inventory', {
        serial_no: sn,
        with_product: 'true',
        limit: '1',
      });
      const inv = invData?.[0];

      if (inv) {
        await apiPost('/api/opname-items', {
          session_id: activeSession.id,
          inventory_id: inv.id,
          serial_no: sn,
          address: inv.address,
          product_name: inv.product_name,
          category_id: inv.category_id,
          sku: (inv as any).sku || null,
          unit: inv.unit,
          exp_date: inv.exp_date || null,
          qty_system: inv.qty,
          qty_actual: 1,
          status: itemStatus(inv.qty, 1),
        });
      } else {
        await apiPost('/api/opname-items', {
          session_id: activeSession.id,
          serial_no: sn,
          address: '(tidak diketahui)',
          product_name: '(tidak ditemukan di sistem)',
          sku: null,
          qty_system: 0,
          qty_actual: 1,
          status: 'surplus',
        });
      }
      await loadItems(activeSession.id);
    } catch (err: any) {
      alert('Gagal proses scan: ' + err.message);
    }
  }

  // Baru — update qty + exp date aktual terpisah
  async function updateQtyActual(itemId: string, qtySystem: number, val: string) {
    const qtyActual = val === '' ? null : parseInt(val);
    const status = itemStatus(qtySystem, qtyActual);
    await apiPatch('/api/opname-items', { id: itemId, qty_actual: qtyActual, status });
    setItems((prev) =>
      prev.map((i) =>
        i.id === itemId
          ? {
              ...i,
              qty_actual: qtyActual,
              diff: qtyActual === null ? null : qtyActual - qtySystem,
              status,
            }
          : i,
      ),
    );
  }

  async function updateExpDateActual(itemId: string, val: string) {
    const expDateActual = val || null;
    await apiPatch('/api/opname-items', { id: itemId, exp_date_actual: expDateActual });
    setItems((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, exp_date_actual: expDateActual } : i)),
    );
  }

  // ── Samakan tanggal aktual 1 baris dengan tanggal sistem ──
  function copyExpFromSystem(item: OpnameItem) {
    if (!item.exp_date) return;
    const val = item.exp_date.slice(0, 10);
    updateExpDateActual(item.id, val);
  }

  // ── Samakan semua tanggal aktual (yang masih kosong) dengan tanggal sistem ──
  async function bulkCopyExpFromSystem() {
    const targets = items.filter((i) => !i.exp_date_actual && i.exp_date);
    if (targets.length === 0) {
      alert('Tidak ada item dengan Exp Date Aktual kosong yang bisa disamakan.');
      return;
    }
    if (
      !confirm(
        `Samakan Exp Date Aktual dengan Exp Date Sistem untuk ${targets.length} item yang masih kosong?`,
      )
    )
      return;
    setSaving(true);
    try {
      for (const item of targets) {
        const val = item.exp_date!.slice(0, 10);
        await apiPatch('/api/opname-items', { id: item.id, exp_date_actual: val });
      }
      setItems((prev) =>
        prev.map((i) =>
          !i.exp_date_actual && i.exp_date
            ? { ...i, exp_date_actual: i.exp_date!.slice(0, 10) }
            : i,
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  // ── Tambah item "Temuan": produk ditemukan di rak tapi tidak ada di daftar sesi ──
  function resetFoundingForm() {
    setFounding({
      address: '',
      sku: '',
      product_name: '',
      category_id: '',
      qty: '',
      unit: 'Karton',
      exp_date_actual: '',
      condition: '',
      // Pemilik tidak direset: temuan berurutan biasanya milik pemilik yang sama.
      owner_id: founding.owner_id,
    });
    setFoundingAddressManual(false);
    setFoundingProductManual(false);
    setFoundingProductQuery('');
    setShowProductSuggestions(false);
    setFoundingAddressQuery('');
    setShowAddressSuggestions(false);
    setFoundingAddressIdx(-1);
  }

  function selectFoundingProduct(p: {
    name: string;
    sku: string | null;
    default_unit: string | null;
    category_id: string | null;
  }) {
    setFounding((f) => ({
      ...f,
      product_name: p.name,
      sku: p.sku || '',
      unit: p.default_unit || f.unit,
      category_id: p.category_id,
    }));
    setFoundingProductQuery(p.name);
    setShowProductSuggestions(false);
  }

  async function submitFounding() {
    if (!activeSession) return;
    if (!founding.product_name.trim() || !founding.address.trim() || !founding.qty) {
      alert('Alamat, Nama Produk, dan Qty wajib diisi.');
      return;
    }
    const qty = parseInt(founding.qty);
    if (isNaN(qty) || qty <= 0) {
      alert('Qty harus berupa angka lebih dari 0.');
      return;
    }
    if (!founding.owner_id) {
      alert('Pilih Pemilik Barang untuk temuan ini.');
      return;
    }
    setFoundingSaving(true);
    try {
      const notesParts = [FOUNDING_TAG];
      if (founding.condition.trim()) notesParts.push(founding.condition.trim());
      await apiPost('/api/opname-items', {
        session_id: activeSession.id,
        inventory_id: null,
        serial_no: null,
        address: founding.address.trim(),
        product_name: founding.product_name.trim(),
        sku: founding.sku.trim() || null,
        category_id: founding.category_id || null,
        unit: founding.unit || null,
        exp_date: null,
        exp_date_actual: founding.exp_date_actual || null,
        qty_system: 0,
        qty_actual: qty,
        status: 'surplus',
        owner_id: founding.owner_id,
        notes: notesParts.join(' '),
      });
      await loadItems(activeSession.id);
      resetFoundingForm();
      setShowFoundingModal(false);
    } catch (err: any) {
      alert('Gagal simpan temuan: ' + err.message);
    } finally {
      setFoundingSaving(false);
    }
  }

  // ── Tutup sesi ──
  async function closeSession() {
    if (!activeSession) return;
    const pending = items.filter((i) => i.status === 'pending').length;
    if (pending > 0 && !confirm(`Masih ada ${pending} item belum dihitung. Tutup sesi?`)) return;

    setSaving(true);
    const userId = (session?.user as any)?.id;

    try {
      await apiPatch('/api/opname-sessions', {
        id: activeSession.id,
        status: 'closed',
        closed_by: userId,
        closed_at: new Date().toISOString(),
      });

      const { data: adjCount, error: adjErr } = await rpc('generate_opname_adjustments', {
        p_session_id: activeSession.id,
      });

      if (adjErr) {
        console.error('Gagal generate adjustments:', adjErr);
      } else if ((adjCount as any) > 0) {
        setShowAdjPanel(true);
      }

      await loadSessions();
      setActive((prev) => (prev ? { ...prev, status: 'closed' } : null));
    } catch (err: any) {
      alert('Gagal tutup sesi: ' + err.message);
    } finally {
      setSaving(false);
    }
  }

  // ── Helper bersama: ekstrak kode rak dari alamat (dipakai laporan & lembar cetak) ──
  function getRakFromAddress(addr: string | null): string {
    if (!addr) return 'UNKNOWN';
    const parts = addr.split('.');
    if (parts.length === 4 && parts[0] && parts[0].match(/^[A-Z]{3}$/)) {
      return parts[2] || 'UNKNOWN';
    }
    if (parts.length === 4 && parts[0] && parts[0].match(/^[A-Z]\d$/)) {
      return parts[1] || 'UNKNOWN';
    }
    return parts[1] || 'UNKNOWN';
  }

  // ── Laporan Komprehensif: akurasi, analisa per-rak, temuan, & rekomendasi ──
  function printComprehensiveReport() {
    if (!activeSession || !items.length) {
      alert(
        'Tidak ada data untuk dianalisa. Muat inventory atau lakukan penghitungan terlebih dahulu.',
      );
      return;
    }

    const foundingItems = items.filter(isFoundingItem);
    const plannedItems = items.filter((i) => !isFoundingItem(i));

    const summary = {
      total: items.length,
      match: items.filter((i) => i.status === 'match').length,
      surplus: items.filter((i) => i.status === 'surplus').length,
      shortage: items.filter((i) => i.status === 'shortage').length,
      ghost: items.filter((i) => i.status === 'ghost').length,
      pending: items.filter((i) => i.status === 'pending').length,
    };
    const counted = summary.total - summary.pending;
    const accuracy = counted > 0 ? (summary.match / counted) * 100 : 0;
    const accuracyColor = accuracy >= 98 ? '#047857' : accuracy >= 90 ? '#b45309' : '#b91c1c';

    // Analisa per-rak
    const rakMap: Record<
      string,
      {
        total: number;
        match: number;
        surplus: number;
        shortage: number;
        ghost: number;
        pending: number;
      }
    > = {};
    plannedItems.forEach((i) => {
      const rak = getRakFromAddress(i.address);
      if (!rakMap[rak])
        rakMap[rak] = { total: 0, match: 0, surplus: 0, shortage: 0, ghost: 0, pending: 0 };
      rakMap[rak].total++;
      rakMap[rak][i.status as 'match' | 'surplus' | 'shortage' | 'ghost' | 'pending']++;
    });
    const rakRows = Object.keys(rakMap)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
      .map((rak) => {
        const r = rakMap[rak];
        const rCounted = r.total - r.pending;
        const rAcc = rCounted > 0 ? (r.match / rCounted) * 100 : 0;
        const flag =
          rAcc < 90 && rCounted > 0
            ? `<span style="color:#b91c1c;font-weight:700">⚠ Perlu perhatian</span>`
            : rCounted === 0
              ? `<span style="color:#b45309">Belum dihitung</span>`
              : `<span style="color:#047857">Baik</span>`;
        return `<tr>
        <td style="font-weight:700;font-family:monospace">${rak}</td>
        <td style="text-align:center">${r.total}</td>
        <td style="text-align:center;color:#047857">${r.match}</td>
        <td style="text-align:center;color:#2563eb">${r.surplus}</td>
        <td style="text-align:center;color:#b91c1c">${r.shortage}</td>
        <td style="text-align:center;color:#666">${r.ghost}</td>
        <td style="text-align:center;color:#b45309">${r.pending}</td>
        <td style="text-align:center;font-weight:700">${rCounted > 0 ? rAcc.toFixed(1) + '%' : '—'}</td>
        <td>${flag}</td>
      </tr>`;
      })
      .join('');

    // Selisih terbesar (top 10)
    const diffItems = plannedItems
      .filter((i) => i.diff !== null && i.diff !== 0)
      .sort((a, b) => Math.abs(b.diff || 0) - Math.abs(a.diff || 0))
      .slice(0, 10);
    const diffRows = diffItems
      .map((i) => {
        const diffColor =
          (i.diff || 0) > 0 ? 'color:#2563eb;font-weight:700' : 'color:#b91c1c;font-weight:700';
        return `<tr>
        <td style="font-family:monospace;font-weight:700">${i.address || '—'}</td>
        <td style="font-family:monospace">${i.sku || '—'}</td>
        <td>${i.product_name || '—'}</td>
        <td style="text-align:center">${i.qty_system}</td>
        <td style="text-align:center">${i.qty_actual ?? '—'}</td>
        <td style="text-align:center;${diffColor}">${(i.diff || 0) > 0 ? '+' : ''}${i.diff}</td>
        <td>${STATUS_LABEL[i.status] || i.status}</td>
      </tr>`;
      })
      .join('');

    // Temuan (produk ditemukan, tidak ada di daftar sistem)
    const foundingRows = foundingItems
      .map(
        (i, idx) => `<tr>
      <td>${idx + 1}</td>
      <td style="font-family:monospace;font-weight:700">${i.address || '—'}</td>
      <td style="font-family:monospace">${i.sku || '—'}</td>
      <td>${i.product_name || '—'}</td>
      <td style="text-align:center">${i.qty_actual ?? '—'} ${i.unit || ''}</td>
      <td style="text-align:center">${i.exp_date_actual ? format(new Date(i.exp_date_actual), 'dd/MM/yyyy') : '—'}</td>
      <td>${getCleanItemNotes(i.notes) || '—'}</td>
    </tr>`,
      )
      .join('');

    // Rekomendasi otomatis berdasarkan hasil opname
    const recommendations: string[] = [];
    if (summary.pending > 0) {
      recommendations.push(
        `Masih ada <strong>${summary.pending} item belum dihitung</strong>. Selesaikan penghitungan sebelum menutup sesi agar laporan akurasi mencerminkan kondisi sebenarnya.`,
      );
    }
    if (summary.shortage > 0) {
      recommendations.push(
        `Terdapat <strong>${summary.shortage} item kurang (shortage)</strong>. Telusuri kemungkinan penyebab: keterlambatan input transaksi keluar, kesalahan pengambilan barang, atau kehilangan/kerusakan yang belum tercatat.`,
      );
    }
    if (summary.surplus > 0) {
      recommendations.push(
        `Terdapat <strong>${summary.surplus} item lebih (surplus)</strong>. Periksa kemungkinan transaksi masuk yang belum dicatat di sistem, atau kesalahan pencatatan qty sebelumnya.`,
      );
    }
    if (summary.ghost > 0) {
      recommendations.push(
        `Terdapat <strong>${summary.ghost} item tidak ditemukan secara fisik</strong> meski tercatat di sistem. Perlu investigasi lanjutan dan pertimbangkan penyesuaian (write-off) jika terbukti hilang.`,
      );
    }
    if (foundingItems.length > 0) {
      recommendations.push(
        `Ada <strong>${foundingItems.length} temuan produk</strong> di lapangan yang belum tercatat di sistem. Segera daftarkan ke inventory master (alamat & SKU) agar tidak terulang pada opname berikutnya.`,
      );
    }
    const lowAccRaks = Object.keys(rakMap).filter((rak) => {
      const r = rakMap[rak];
      const rCounted = r.total - r.pending;
      return rCounted > 0 && (r.match / rCounted) * 100 < 90;
    });
    if (lowAccRaks.length > 0) {
      recommendations.push(
        `Rak dengan akurasi rendah (<90%): <strong>${lowAccRaks.join(', ')}</strong>. Prioritaskan rak ini untuk audit ulang / cycle count lebih sering.`,
      );
    }
    if (recommendations.length === 0) {
      recommendations.push(
        `Seluruh item sesuai antara catatan sistem dan kondisi fisik. Pertahankan disiplin pencatatan transaksi harian.`,
      );
    }

    const win = window.open('', '_blank', 'width=1050,height=750');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Laporan Komprehensif Opname ${activeSession.session_code}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body  { font-family: Arial, sans-serif; font-size: 9pt; color: #111; }
  .hdr  { display:flex; justify-content:space-between; border-bottom:3px solid #111; padding-bottom:8px; margin-bottom:10px; }
  .hdr h1 { font-size:16pt; font-weight:900; margin:0; }
  .hdr p  { font-size:9pt; color:#555; margin:2px 0 0; }
  .meta   { text-align:right; font-size:9pt; color:#555; }
  h2.section { font-size:11pt; font-weight:900; text-transform:uppercase; letter-spacing:.03em; margin:16px 0 6px; padding-bottom:3px; border-bottom:1.5px solid #ccc; page-break-after:avoid; }
  .kpi-row { display:flex; gap:10px; flex-wrap:wrap; margin-bottom:6px; }
  .kpi { flex:1; min-width:110px; border:1px solid #ddd; border-radius:6px; padding:8px 10px; text-align:center; }
  .kpi .num { font-size:16pt; font-weight:900; }
  .kpi .lbl { font-size:7.5pt; color:#666; text-transform:uppercase; letter-spacing:.03em; margin-top:2px; }
  .accuracy-box { border:2px solid ${accuracyColor}; border-radius:8px; padding:10px 14px; text-align:center; margin-bottom:10px; }
  .accuracy-box .big { font-size:26pt; font-weight:900; color:${accuracyColor}; }
  .accuracy-box .cap { font-size:8.5pt; color:#555; }
  table { width:100%; border-collapse:collapse; margin-bottom:4px; }
  th    { background:#f0f0f0; padding:5px 6px; text-align:left; font-size:8pt; border-bottom:2px solid #999; white-space:nowrap; }
  td    { padding:4px 6px; border-bottom:1px solid #ddd; font-size:8pt; }
  .rec-list { margin:0; padding-left:18px; line-height:1.9; font-size:8.5pt; }
  .rec-list li { margin-bottom:3px; }
  .empty-note { font-size:8.5pt; color:#888; font-style:italic; padding:6px 0; }
  .foot { margin-top:10mm; font-size:7pt; color:#888; border-top:1px solid #ccc; padding-top:3px; }
  .page-break { page-break-before: always; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>LAPORAN KOMPREHENSIF STOCK OPNAME</h1>
    <p>${chamberLabel} · Sesi: ${activeSession.session_code} · Mode: ${activeSession.mode === 'scan' ? 'Scan Serial' : 'Input Qty'} · Tipe: ${getExecutionType(activeSession.notes)}</p>
    ${getCleanNotes(activeSession.notes) ? `<p>Catatan: ${getCleanNotes(activeSession.notes)}</p>` : ''}
  </div>
  <div class="meta">
    <div>Dibuat: ${format(new Date(activeSession.created_at), 'd MMM yyyy HH:mm', { locale: id })}</div>
    ${activeSession.closed_at ? `<div>Ditutup: ${format(new Date(activeSession.closed_at), 'd MMM yyyy HH:mm', { locale: id })}</div>` : `<div>Status: <strong>Masih berjalan</strong></div>`}
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>

<h2 class="section">1. Ringkasan Akurasi Stok</h2>
<div class="accuracy-box">
  <div class="big">${counted > 0 ? accuracy.toFixed(1) + '%' : '—'}</div>
  <div class="cap">Tingkat Akurasi (Sesuai / Sudah Dihitung) &nbsp;·&nbsp; ${summary.match} sesuai dari ${counted} item dihitung (total ${summary.total} item)</div>
</div>
<div class="kpi-row">
  <div class="kpi" style="border-color:#86efac"><div class="num" style="color:#047857">${summary.match}</div><div class="lbl">Sesuai</div></div>
  <div class="kpi" style="border-color:#93c5fd"><div class="num" style="color:#2563eb">${summary.surplus}</div><div class="lbl">Lebih</div></div>
  <div class="kpi" style="border-color:#fca5a5"><div class="num" style="color:#b91c1c">${summary.shortage}</div><div class="lbl">Kurang</div></div>
  <div class="kpi" style="border-color:#d1d5db"><div class="num" style="color:#555">${summary.ghost}</div><div class="lbl">Tak Ditemukan</div></div>
  <div class="kpi" style="border-color:#fcd34d"><div class="num" style="color:#b45309">${summary.pending}</div><div class="lbl">Belum Dihitung</div></div>
  <div class="kpi" style="border-color:#ccc"><div class="num">${foundingItems.length}</div><div class="lbl">Temuan Baru</div></div>
</div>

<h2 class="section">2. Analisa Stok per Rak</h2>
${
  rakRows
    ? `<table>
  <thead><tr>
    <th>Rak</th><th>Total</th><th>Sesuai</th><th>Lebih</th><th>Kurang</th><th>Tak Ada</th><th>Belum</th><th>Akurasi</th><th>Catatan</th>
  </tr></thead>
  <tbody>${rakRows}</tbody>
</table>`
    : `<div class="empty-note">Belum ada data per rak.</div>`
}

<h2 class="section">3. Selisih Terbesar (Top ${diffItems.length})</h2>
${
  diffRows
    ? `<table>
  <thead><tr><th>Alamat</th><th>SKU</th><th>Produk</th><th>Qty WMS</th><th>Qty Aktual</th><th>Selisih</th><th>Status</th></tr></thead>
  <tbody>${diffRows}</tbody>
</table>`
    : `<div class="empty-note">Tidak ada selisih signifikan — seluruh item yang sudah dihitung sesuai.</div>`
}

<h2 class="section">4. Temuan Produk (Tidak Tercatat di Sistem)</h2>
${
  foundingRows
    ? `<table>
  <thead><tr><th>No</th><th>Alamat</th><th>SKU</th><th>Produk</th><th>Qty</th><th>Exp Date</th><th>Keterangan</th></tr></thead>
  <tbody>${foundingRows}</tbody>
</table>`
    : `<div class="empty-note">Tidak ada temuan produk baru pada sesi ini.</div>`
}

<h2 class="section">5. Rekomendasi</h2>
<ol class="rec-list">${recommendations.map((r) => `<li>${r}</li>`).join('')}</ol>

<div class="foot">Coldia WMS — Laporan Komprehensif Stock Opname · ${activeSession.session_code}</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  // ── Print manual ──
  const SIGN4_HTML = `
  <div class="sign4">
    <div class="sign-box sign-highlight">
      <div class="stitle">Petugas Hitung 1</div>
      <div class="sname-line"></div>
      <div class="sname-label">Nama Lengkap &amp; Tanda Tangan</div>
    </div>
    <div class="sign-box sign-highlight">
      <div class="stitle">Petugas Hitung 2</div>
      <div class="sname-line"></div>
      <div class="sname-label">Nama Lengkap &amp; Tanda Tangan</div>
    </div>
    <div class="sign-box">
      <div class="stitle">Inventory Control</div>
      <div class="sname-line"></div>
      <div class="sname-label">Nama &amp; Tanda Tangan</div>
    </div>
    <div class="sign-box">
      <div class="stitle">Supervisor</div>
      <div class="sname-line"></div>
      <div class="sname-label">Nama &amp; Tanda Tangan</div>
    </div>
  </div>`;

  const SHARED_STYLE = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  @page { size: A4 portrait; margin: 10mm; }
  body { font-family: Arial, sans-serif; font-size: 10pt; color: #000; }
  .page { page-break-after: always; min-height: 100vh; display: flex; flex-direction: column; }
  .page:last-child { page-break-after: avoid; }
  .hdr { margin-bottom: 8px; }
  .hdr h2 { font-size: 11pt; font-weight: bold; margin-bottom: 2px; }
  .hdr .info { font-size: 9pt; color: #555; }
  .hdr .rak-title { font-size: 13pt; font-weight: bold; color: #003d82; margin: 3px 0; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
  th { background: #e0e0e0; padding: 4px 3px; text-align: center; font-weight: bold; font-size: 9pt; border: 1px solid #999; }
  td { padding: 3px 3px; border: 1px solid #ccc; font-size: 8pt; }
  td.addr { font-weight: bold; font-family: monospace; }
  td.prod { font-weight: 500; }
  td.empty { background: #f9f9f9; }
  tr.rak-divider td { background: #dbeafe; font-weight: 900; font-size: 8.5pt; padding: 4px 6px; border: 1px solid #93c5fd; }

  /* ── Catatan Temuan Digital (pengganti form kertas) ── */
  .digital-note {
    margin-top: 6px;
    padding: 5px 8px;
    border: 1px dashed #888;
    border-radius: 3px;
    font-size: 7.5pt;
    color: #444;
    background: #fafafa;
    page-break-inside: avoid;
  }

  /* ── Form Produk Ditemukan (cadangan kertas, ringkas) ── */
  .form-founding {
    margin-top: 8px;
    border: 1.5px dashed #444;
    border-radius: 3px;
    padding: 5px 8px;
    font-size: 7.5pt;
    page-break-inside: avoid;
  }
  .form-founding .ftitle { font-weight: 900; font-size: 8.5pt; text-transform: uppercase; margin-bottom: 4px; }
  .founding-table { width: 100%; border-collapse: collapse; font-size: 7.5pt; }
  .founding-table th { background: #e0e0e0; padding: 3px 5px; text-align: left; font-weight: 700; border: 1px solid #999; font-size: 7pt; }
  .founding-table td { padding: 3px 5px; border: 1px solid #ccc; height: 16px; }

  /* ── Tanda Tangan 4 Kolom ── */
  .sign4 { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 10px; margin-top: 10px; page-break-inside: avoid; }
  .sign4 .sign-box { text-align: center; font-size: 7.5pt; }
  .sign4 .sign-box .stitle { font-weight: 900; font-size: 8pt; margin-bottom: 3px; padding: 2px 4px; background: #f0f0f0; border: 1px solid #ccc; border-radius: 2px; }
  .sign4 .sign-box .sname-line { border-bottom: 1px solid #111; height: 52px; margin-bottom: 3px; }
  .sign4 .sign-box .sname-label { font-size: 7pt; color: #555; font-style: italic; }
  .sign-highlight .stitle { background: #fff9c4 !important; border-color: #f59e0b !important; color: #92400e; }
  .sign-highlight .sname-line { border-bottom: 1.5px solid #f59e0b !important; }

  .page-footer { font-size: 7pt; color: #888; text-align: center; margin-top: auto; padding-top: 6px; border-top: 1px solid #ddd; }
  `;

  // ── Cetak Lembar Opname (kosong, untuk diisi manual di lapangan) ──
  // mode "detail": 1 rak = 1 halaman, tanda tangan tiap halaman (cocok utk audit formal per-rak)
  // mode "ringkas": beberapa rak digabung per halaman, tanda tangan hanya di halaman terakhir (hemat kertas)
  function printManualReport(mode: 'ringkas' | 'detail' = 'ringkas') {
    if (!activeSession || !items.length) {
      alert('Tidak ada data');
      return;
    }

    const sortedItems = [...items].filter((i) => !isFoundingItem(i)).sort(compareByAddressSort);

    const groupedByRak: Record<string, typeof items> = {};
    sortedItems.forEach((item) => {
      const rak = getRakFromAddress(item.address);
      if (!groupedByRak[rak]) groupedByRak[rak] = [];
      groupedByRak[rak].push(item);
    });
    const raks = Object.keys(groupedByRak).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
    );

    const rowHtml = (item: OpnameItem) => `<tr>
        <td class="addr">${item.address || '—'}</td>
        <td class="prod">${item.sku || '—'}</td>
        <td class="prod" style="text-transform: uppercase;">${item.product_name || '—'}</td>
        <td class="empty" style="text-align:center; width:40px;"></td>
        <td class="empty" style="width:55px;"></td>
        <td class="empty" style="width:70px;"></td>
      </tr>`;

    const tableHead = `<thead>
      <tr>
        <th style="width:12%; text-align:left;">Alamat</th>
        <th style="width:10%; text-align:left;">SKU</th>
        <th style="width:45%; text-align:left;">Nama Produk</th>
        <th style="width:10%;">Qty</th>
        <th style="width:11%;">Exp Date</th>
        <th style="width:12%;">Note</th>
      </tr>
    </thead>`;

    const digitalNoteHtml = `<div class="digital-note">💡 Produk yang ditemukan di rak namun <strong>tidak tercantum</strong> di lembar ini, catat di lembar founding.</div>`;

    let html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Lembar Opname (${mode === 'detail' ? 'Detail per Rak' : 'Ringkas'}) - Coldia WMS ${activeSession.session_code}</title>
<style>${SHARED_STYLE}</style>
</head><body>`;

    if (mode === 'detail') {
      // ── 1 rak = 1 halaman, lengkap dengan tanda tangan tiap halaman ──
      raks.forEach((rak, pageIndex) => {
        const rakItems = groupedByRak[rak];
        const rows = rakItems.map(rowHtml).join('');
        html += `
<div class="page">
  <div class="hdr">
    <h2>LEMBAR OPNAME — Coldia WMS</h2>
    <div class="info">Sesi: <strong>${activeSession.session_code}</strong> &nbsp;|&nbsp; Gudang: <strong>${chamberLabel}</strong> &nbsp;|&nbsp; Tanggal: <strong>${format(new Date(activeSession.created_at), 'd MMM yyyy', { locale: id })}</strong> &nbsp;|&nbsp; Halaman: <strong>${pageIndex + 1} / ${raks.length}</strong></div>
    <div class="rak-title">RAK ${rak}</div>
  </div>
  <table>${tableHead}<tbody>${rows}</tbody></table>
  ${digitalNoteHtml}
  ${SIGN4_HTML}
  <div class="page-footer">Coldia WMS &nbsp;·&nbsp; Rak ${rak} &nbsp;·&nbsp; Sesi ${activeSession.session_code} &nbsp;·&nbsp; Hal. ${pageIndex + 1}/${raks.length}</div>
</div>`;
      });
    } else {
      // ── Ringkas: gabungkan beberapa rak per halaman, hemat kertas ──
      const ROWS_PER_PAGE = 42;
      type Segment = { rak: string; items: typeof items };
      type Page = { segments: Segment[] };
      const pages: Page[] = [];
      let current: Page = { segments: [] };
      let currentRows = 0;

      raks.forEach((rak) => {
        const rakItems = groupedByRak[rak];
        const weight = 1 + rakItems.length; // 1 baris untuk divider rak
        if (currentRows > 0 && currentRows + weight > ROWS_PER_PAGE) {
          pages.push(current);
          current = { segments: [] };
          currentRows = 0;
        }
        current.segments.push({ rak, items: rakItems });
        currentRows += weight;
      });
      if (current.segments.length > 0) pages.push(current);

      pages.forEach((page, pageIndex) => {
        const isLast = pageIndex === pages.length - 1;
        const bodyRows = page.segments
          .map(
            (seg) =>
              `<tr class="rak-divider"><td colspan="6">RAK ${seg.rak} &nbsp;(${seg.items.length} item)</td></tr>` +
              seg.items.map(rowHtml).join(''),
          )
          .join('');
        html += `
<div class="page">
  <div class="hdr">
    <h2>LEMBAR OPNAME — Coldia WMS</h2>
    <div class="info">Sesi: <strong>${activeSession.session_code}</strong> &nbsp;|&nbsp; Gudang: <strong>${chamberLabel}</strong> &nbsp;|&nbsp; Tanggal: <strong>${format(new Date(activeSession.created_at), 'd MMM yyyy', { locale: id })}</strong> &nbsp;|&nbsp; Halaman: <strong>${pageIndex + 1} / ${pages.length}</strong></div>
  </div>
  <table>${tableHead}<tbody>${bodyRows}</tbody></table>
  ${isLast ? digitalNoteHtml + SIGN4_HTML : ''}
  <div class="page-footer">Coldia WMS &nbsp;·&nbsp; Sesi ${activeSession.session_code} &nbsp;·&nbsp; Hal. ${pageIndex + 1}/${pages.length}</div>
</div>`;
      });
    }

    html += `</body></html>`;

    const win = window.open('', '_blank', 'width=800,height=1000');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  // ── Export Excel Manual Opname ──
  function exportManualExcel() {
    if (!activeSession || !items.length) {
      alert('Tidak ada data');
      return;
    }

    const getRak = getRakFromAddress;

    const sortedItems = [...items].filter((i) => !isFoundingItem(i)).sort(compareByAddressSort);

    const groupedByRak: Record<string, typeof items> = {};
    sortedItems.forEach((item) => {
      const rak = getRak(item.address);
      if (!groupedByRak[rak]) groupedByRak[rak] = [];
      groupedByRak[rak].push(item);
    });

    const raks = Object.keys(groupedByRak).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
    );
    const wb = XLSX.utils.book_new();

    // Sheet per Rak
    raks.forEach((rak) => {
      const rakItems = groupedByRak[rak];
      const rows = rakItems.map((item, idx) => ({
        No: idx + 1,
        Alamat: item.address || '—',
        SKU: item.sku || '—',
        'Nama Produk': item.product_name || '—',
        Qty: '', // kolom kosong untuk diisi manual
        'Exp Date': '', // kolom kosong untuk diisi manual
        Keterangan: '',
      }));

      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [
        { wch: 5 },
        { wch: 16 },
        { wch: 14 },
        { wch: 35 },
        { wch: 8 },
        { wch: 12 },
        { wch: 20 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, `Rak ${rak}`.slice(0, 31));
    });

    // Sheet ringkasan semua rak
    const allRows = sortedItems.map((item, idx) => ({
      No: idx + 1,
      Rak: getRak(item.address),
      Alamat: item.address || '—',
      SKU: item.sku || '—',
      'Nama Produk': item.product_name || '—',
      Qty: '',
      'Exp Date': '',
      Keterangan: '',
    }));

    const wsSemua = XLSX.utils.json_to_sheet(allRows);
    wsSemua['!cols'] = [
      { wch: 5 },
      { wch: 8 },
      { wch: 16 },
      { wch: 14 },
      { wch: 35 },
      { wch: 8 },
      { wch: 12 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, wsSemua, 'Semua Rak');

    // Sheet info sesi
    const infoRows = [
      { Key: 'Kode Sesi', Value: activeSession.session_code },
      { Key: 'Gudang', Value: chamberLabel },
      {
        Key: 'Tanggal',
        Value: format(new Date(activeSession.created_at), 'd MMMM yyyy', { locale: id }),
      },
      { Key: 'Mode', Value: activeSession.mode === 'scan' ? 'Scan Serial' : 'Input Qty' },
      { Key: 'Total Item', Value: items.length },
      { Key: 'Diekspor', Value: format(new Date(), 'd MMM yyyy HH:mm', { locale: id }) },
    ];
    const wsInfo = XLSX.utils.json_to_sheet(infoRows);
    wsInfo['!cols'] = [{ wch: 16 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(wb, wsInfo, 'Info');

    const filename = `opname_manual_${activeSession.session_code}_${format(new Date(), 'yyyyMMdd')}.xlsx`;
    XLSX.writeFile(wb, filename);
  }

  // ── Export Excel: hasil opname (ringkasan akurasi + rincian per item) ──
  function exportOpnameResultExcel() {
    if (!activeSession || !items.length) {
      alert(
        'Tidak ada data untuk diekspor. Muat inventory atau lakukan penghitungan terlebih dahulu.',
      );
      return;
    }

    const getRak = getRakFromAddress;
    const founding = items.filter(isFoundingItem);
    const planned = items.filter((i) => !isFoundingItem(i));
    const counted = items.filter((i) => i.status !== 'pending').length;
    const summary = {
      total: items.length,
      counted,
      match: items.filter((i) => i.status === 'match').length,
      surplus: items.filter((i) => i.status === 'surplus').length,
      shortage: items.filter((i) => i.status === 'shortage').length,
      ghost: items.filter((i) => i.status === 'ghost').length,
      pending: items.filter((i) => i.status === 'pending').length,
      temuan: founding.length,
    };
    const accuracy = counted > 0 ? (summary.match / counted) * 100 : 0;

    const wb = XLSX.utils.book_new();

    // Sheet ringkasan sesi
    const infoRows = [
      { Item: 'Coldia WMS — Laporan Hasil Opname', Nilai: '' },
      { Item: 'Kode Sesi', Nilai: activeSession.session_code },
      { Item: 'Gudang / Lokasi', Nilai: chamberLabel },
      { Item: 'Mode', Nilai: activeSession.mode === 'scan' ? 'Scan Serial' : 'Input Qty' },
      {
        Item: 'Status Sesi',
        Nilai: activeSession.status === 'closed' ? 'Ditutup' : 'Masih berjalan',
      },
      {
        Item: 'Tanggal Mulai',
        Nilai: format(new Date(activeSession.created_at), 'd MMMM yyyy HH:mm', { locale: id }),
      },
      { Item: '', Nilai: '' },
      { Item: 'Total Item', Nilai: summary.total },
      { Item: 'Sudah Dihitung', Nilai: summary.counted },
      { Item: 'Sesuai', Nilai: summary.match },
      { Item: 'Lebih (Surplus)', Nilai: summary.surplus },
      { Item: 'Kurang (Shortage)', Nilai: summary.shortage },
      { Item: 'Tidak Ditemukan (Ghost)', Nilai: summary.ghost },
      { Item: 'Temuan (Belum Terdaftar)', Nilai: summary.temuan },
      { Item: 'Belum Dihitung', Nilai: summary.pending },
      { Item: 'Akurasi (Sesuai / Dihitung)', Nilai: `${accuracy.toFixed(1)}%` },
      { Item: '', Nilai: '' },
      {
        Item: 'Diekspor',
        Nilai: format(new Date(), 'd MMM yyyy HH:mm', { locale: id }),
      },
    ];
    const wsInfo = XLSX.utils.json_to_sheet(infoRows);
    wsInfo['!cols'] = [{ wch: 34 }, { wch: 46 }];
    XLSX.utils.book_append_sheet(wb, wsInfo, 'Ringkasan');

    // Sheet akurasi per rak
    const rakMap = new Map<
      string,
      {
        total: number;
        counted: number;
        match: number;
        surplus: number;
        shortage: number;
        ghost: number;
        pending: number;
      }
    >();
    planned.forEach((i) => {
      const rak = getRak(i.address);
      const entry = rakMap.get(rak) ?? {
        total: 0,
        counted: 0,
        match: 0,
        surplus: 0,
        shortage: 0,
        ghost: 0,
        pending: 0,
      };
      entry.total += 1;
      if (i.status !== 'pending') entry.counted += 1;
      entry[i.status as 'match' | 'surplus' | 'shortage' | 'ghost' | 'pending'] += 1;
      rakMap.set(rak, entry);
    });
    const rakRows = Array.from(rakMap.entries())
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([rak, r]) => ({
        Rak: `Rak ${rak}`,
        'Total Item': r.total,
        'Sudah Dihitung': r.counted,
        Sesuai: r.match,
        Lebih: r.surplus,
        Kurang: r.shortage,
        'Tidak Ditemukan': r.ghost,
        'Belum Dihitung': r.pending,
        'Akurasi (%)': r.counted > 0 ? Math.round((r.match / r.counted) * 1000) / 10 : 0,
      }));
    if (rakRows.length > 0) {
      const wsRak = XLSX.utils.json_to_sheet(rakRows);
      wsRak['!cols'] = [{ wch: 12 }, ...Array(8).fill({ wch: 15 })];
      XLSX.utils.book_append_sheet(wb, wsRak, 'Akurasi per Rak');
    }

    // Sheet rincian seluruh item
    const detailRows = [...items].sort(compareByAddressSort).map((item, idx) => ({
      No: idx + 1,
      Rak: getRak(item.address),
      Alamat: item.address || '—',
      Serial: item.serial_no || '—',
      SKU: item.sku || '—',
      'Nama Produk': item.product_name || '—',
      Pemilik: item.owner_code ?? '—',
      Satuan: item.unit || '—',
      'Qty WMS': item.qty_system,
      'Qty Aktual': item.qty_actual === null ? '' : item.qty_actual,
      Selisih: item.diff === null ? '' : item.diff,
      'Exp WMS': item.exp_date ? format(parseISO(item.exp_date), 'd MMM yyyy') : '—',
      'Exp Aktual': item.exp_date_actual
        ? format(parseISO(item.exp_date_actual), 'd MMM yyyy')
        : '—',
      Status: isFoundingItem(item) ? 'Temuan' : (STATUS_LABEL[item.status] ?? item.status),
      Catatan:
        getCleanNotes(item.notes) ||
        (isFoundingItem(item) ? 'Temuan di rak (belum terdaftar)' : ''),
    }));
    const wsDetail = XLSX.utils.json_to_sheet(detailRows);
    wsDetail['!cols'] = [5, 8, 16, 18, 14, 38, 10, 8, 10, 10, 9, 14, 14, 14, 30].map((wch) => ({
      wch,
    }));
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Hasil Opname');

    const filename = `opname_hasil_${activeSession.session_code}_${format(new Date(), 'yyyyMMdd')}.xlsx`;
    XLSX.writeFile(wb, filename);
  }

  // ── Laporan Detail: rincian LENGKAP hasil perhitungan tiap item (qty sistem,
  // qty aktual, selisih, exp date aktual, status) dikelompokkan per rak.
  // Berbeda dengan Laporan Komprehensif (ringkasan + top 10 selisih) — laporan
  // ini menampilkan SELURUH item hasil opname secara utuh untuk arsip/audit.
  function printDetailReport() {
    if (!activeSession || !items.length) {
      alert(
        'Tidak ada data untuk dicetak. Muat inventory atau lakukan penghitungan terlebih dahulu.',
      );
      return;
    }

    const foundingItems = items.filter(isFoundingItem);
    const plannedItems = items.filter((i) => !isFoundingItem(i));

    const summary = {
      total: items.length,
      match: items.filter((i) => i.status === 'match').length,
      surplus: items.filter((i) => i.status === 'surplus').length,
      shortage: items.filter((i) => i.status === 'shortage').length,
      ghost: items.filter((i) => i.status === 'ghost').length,
      pending: items.filter((i) => i.status === 'pending').length,
    };
    const counted = summary.total - summary.pending;
    const accuracy = counted > 0 ? (summary.match / counted) * 100 : 0;
    const accuracyColor = accuracy >= 98 ? '#047857' : accuracy >= 90 ? '#b45309' : '#b91c1c';

    const sortedItems = [...plannedItems].sort(compareByAddressSort);

    const groupedByRak: Record<string, typeof items> = {};
    sortedItems.forEach((item) => {
      const rak = getRakFromAddress(item.address);
      if (!groupedByRak[rak]) groupedByRak[rak] = [];
      groupedByRak[rak].push(item);
    });
    const raks = Object.keys(groupedByRak).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
    );

    const statusColor = (status: string) =>
      status === 'match'
        ? '#047857'
        : status === 'surplus'
          ? '#2563eb'
          : status === 'shortage'
            ? '#b91c1c'
            : status === 'ghost'
              ? '#666'
              : '#b45309';

    const detailRowHtml = (item: OpnameItem, idx: number) => `<tr>
        <td style="text-align:center">${idx + 1}</td>
        <td style="font-family:monospace;font-weight:700">${item.address || '—'}</td>
        <td style="font-family:monospace">${item.sku || '—'}</td>
        <td>${item.product_name || '—'}</td>
        <td style="text-align:center">${item.qty_system}</td>
        <td style="text-align:center;font-weight:700">${item.qty_actual ?? '—'}</td>
        <td style="text-align:center;font-weight:700;color:${
          item.diff === null
            ? '#888'
            : (item.diff || 0) > 0
              ? '#2563eb'
              : (item.diff || 0) < 0
                ? '#b91c1c'
                : '#047857'
        }">${item.diff === null ? '—' : (item.diff > 0 ? '+' : '') + item.diff}</td>
        <td style="text-align:center">${item.exp_date_actual ? format(new Date(item.exp_date_actual), 'dd/MM/yyyy') : '—'}</td>
        <td style="text-align:center"><span style="color:${statusColor(item.status)};font-weight:700">${
          STATUS_LABEL[item.status] || item.status
        }</span></td>
      </tr>`;

    const rakSections = raks
      .map((rak) => {
        const rakItems = groupedByRak[rak];
        const rCounted = rakItems.filter((i) => i.status !== 'pending').length;
        const rMatch = rakItems.filter((i) => i.status === 'match').length;
        const rAcc = rCounted > 0 ? (rMatch / rCounted) * 100 : 0;
        const rows = rakItems.map((item, idx) => detailRowHtml(item, idx)).join('');
        return `
<h2 class="section">RAK ${rak} <span style="font-weight:400;font-size:9pt;color:#666">(${rakItems.length} item &middot; Akurasi ${
          rCounted > 0 ? rAcc.toFixed(1) + '%' : '—'
        })</span></h2>
<table>
  <thead><tr>
    <th style="width:4%;">No</th><th style="width:12%;">Alamat</th><th style="width:10%;">SKU</th><th style="width:26%;">Produk</th>
    <th style="width:8%;">Qty Sistem</th><th style="width:8%;">Qty Aktual</th><th style="width:8%;">Selisih</th><th style="width:10%;">Exp Aktual</th><th style="width:10%;">Status</th>
  </tr></thead>
  <tbody>${rows}</tbody>
</table>`;
      })
      .join('');

    const foundingRows = foundingItems
      .map(
        (i, idx) => `<tr>
      <td style="text-align:center">${idx + 1}</td>
      <td style="font-family:monospace;font-weight:700">${i.address || '—'}</td>
      <td style="font-family:monospace">${i.sku || '—'}</td>
      <td>${i.product_name || '—'}</td>
      <td style="text-align:center">${i.qty_actual ?? '—'}</td>
      <td style="text-align:center">${i.unit || ''}</td>
      <td style="text-align:center">${i.exp_date_actual ? format(new Date(i.exp_date_actual), 'dd/MM/yyyy') : '—'}</td>
      <td>${getCleanItemNotes(i.notes) || '—'}</td>
    </tr>`,
      )
      .join('');

    const win = window.open('', '_blank', 'width=1050,height=750');
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>Laporan Detail Opname ${activeSession.session_code}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body  { font-family: Arial, sans-serif; font-size: 8.5pt; color: #111; }
  .hdr  { display:flex; justify-content:space-between; border-bottom:3px solid #111; padding-bottom:8px; margin-bottom:10px; }
  .hdr h1 { font-size:15pt; font-weight:900; margin:0; }
  .hdr p  { font-size:9pt; color:#555; margin:2px 0 0; }
  .meta   { text-align:right; font-size:9pt; color:#555; }
  h2.section { font-size:10.5pt; font-weight:900; text-transform:uppercase; letter-spacing:.03em; margin:14px 0 5px; padding-bottom:3px; border-bottom:1.5px solid #ccc; page-break-after:avoid; }
  .kpi-row { display:flex; gap:10px; flex-wrap:wrap; margin-bottom:6px; }
  .kpi { flex:1; min-width:100px; border:1px solid #ddd; border-radius:6px; padding:8px 10px; text-align:center; }
  .kpi .num { font-size:15pt; font-weight:900; }
  .kpi .lbl { font-size:7.5pt; color:#666; text-transform:uppercase; letter-spacing:.03em; margin-top:2px; }
  .accuracy-box { border:2px solid ${accuracyColor}; border-radius:8px; padding:10px 14px; text-align:center; margin-bottom:10px; }
  .accuracy-box .big { font-size:24pt; font-weight:900; color:${accuracyColor}; }
  .accuracy-box .cap { font-size:8.5pt; color:#555; }
  table { width:100%; border-collapse:collapse; margin-bottom:8px; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th    { background:#f0f0f0; padding:4px 5px; text-align:left; font-size:7.5pt; border-bottom:2px solid #999; white-space:nowrap; }
  td    { padding:3px 5px; border-bottom:1px solid #ddd; font-size:7.8pt; }
  .empty-note { font-size:8.5pt; color:#888; font-style:italic; padding:6px 0; }
  .foot { margin-top:10mm; font-size:7pt; color:#888; border-top:1px solid #ccc; padding-top:3px; }
  .sign4 { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 10px; margin-top: 14px; page-break-inside: avoid; }
  .sign4 .sign-box { text-align: center; font-size: 7.5pt; }
  .sign4 .sign-box .stitle { font-weight: 900; font-size: 8pt; margin-bottom: 3px; padding: 2px 4px; background: #f0f0f0; border: 1px solid #ccc; border-radius: 2px; }
  .sign4 .sign-box .sname-line { border-bottom: 1px solid #111; height: 52px; margin-bottom: 3px; }
  .sign4 .sign-box .sname-label { font-size: 7pt; color: #555; font-style: italic; }
  .sign-highlight .stitle { background: #fff9c4 !important; border-color: #f59e0b !important; color: #92400e; }
  .sign-highlight .sname-line { border-bottom: 1.5px solid #f59e0b !important; }
</style>
</head><body>
<div class="hdr">
  <div>
    <h1>LAPORAN DETAIL HASIL OPNAME</h1>
    <p>${chamberLabel} · Sesi: ${activeSession.session_code} · Mode: ${activeSession.mode === 'scan' ? 'Scan Serial' : 'Input Qty'} · Tipe: ${getExecutionType(activeSession.notes)}</p>
    ${getCleanNotes(activeSession.notes) ? `<p>Catatan: ${getCleanNotes(activeSession.notes)}</p>` : ''}
  </div>
  <div class="meta">
    <div>Dibuat: ${format(new Date(activeSession.created_at), 'd MMM yyyy HH:mm', { locale: id })}</div>
    ${activeSession.closed_at ? `<div>Ditutup: ${format(new Date(activeSession.closed_at), 'd MMM yyyy HH:mm', { locale: id })}</div>` : `<div>Status: <strong>Masih berjalan</strong></div>`}
    <div>Dicetak: ${format(new Date(), 'd MMM yyyy HH:mm', { locale: id })}</div>
  </div>
</div>

<h2 class="section">Ringkasan Keseluruhan</h2>
<div class="accuracy-box">
  <div class="big">${counted > 0 ? accuracy.toFixed(1) + '%' : '—'}</div>
  <div class="cap">Tingkat Akurasi (Sesuai / Sudah Dihitung) &nbsp;·&nbsp; ${summary.match} sesuai dari ${counted} item dihitung (total ${summary.total} item)</div>
</div>
<div class="kpi-row">
  <div class="kpi" style="border-color:#86efac"><div class="num" style="color:#047857">${summary.match}</div><div class="lbl">Sesuai</div></div>
  <div class="kpi" style="border-color:#93c5fd"><div class="num" style="color:#2563eb">${summary.surplus}</div><div class="lbl">Lebih</div></div>
  <div class="kpi" style="border-color:#fca5a5"><div class="num" style="color:#b91c1c">${summary.shortage}</div><div class="lbl">Kurang</div></div>
  <div class="kpi" style="border-color:#d1d5db"><div class="num" style="color:#555">${summary.ghost}</div><div class="lbl">Tak Ditemukan</div></div>
  <div class="kpi" style="border-color:#fcd34d"><div class="num" style="color:#b45309">${summary.pending}</div><div class="lbl">Belum Dihitung</div></div>
  <div class="kpi" style="border-color:#ccc"><div class="num">${foundingItems.length}</div><div class="lbl">Temuan Baru</div></div>
</div>

<h2 class="section">Rincian Hasil Perhitungan per Rak</h2>
${rakSections || `<div class="empty-note">Belum ada item pada sesi ini.</div>`}

${
  foundingItems.length > 0
    ? `
<h2 class="section">Temuan Produk (Tidak Tercatat di Sistem)</h2>
<table>
  <thead><tr><th>No</th><th>Alamat</th><th>SKU</th><th>Produk</th><th>Qty</th><th>Unit</th><th>Exp Date</th><th>Keterangan</th></tr></thead>
  <tbody>${foundingRows}</tbody>
</table>`
    : ''
}

<div class="sign4">
  <div class="sign-box sign-highlight">
    <div class="stitle">Petugas Hitung 1</div>
    <div class="sname-line"></div>
    <div class="sname-label">Nama Lengkap &amp; Tanda Tangan</div>
  </div>
  <div class="sign-box sign-highlight">
    <div class="stitle">Petugas Hitung 2</div>
    <div class="sname-line"></div>
    <div class="sname-label">Nama Lengkap &amp; Tanda Tangan</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Inventory Control</div>
    <div class="sname-line"></div>
    <div class="sname-label">Nama &amp; Tanda Tangan</div>
  </div>
  <div class="sign-box">
    <div class="stitle">Supervisor</div>
    <div class="sname-line"></div>
    <div class="sname-label">Nama &amp; Tanda Tangan</div>
  </div>
</div>

<div class="foot">Coldia WMS — Laporan Detail Hasil Opname &middot; ${activeSession.session_code}</div>
</body></html>`);
    win.document.close();
    setTimeout(() => {
      win.print();
      win.close();
    }, 500);
  }

  // Opsi rak untuk filter tabel (dari item yang sudah dimuat)
  const itemRackOptions = Array.from(
    new Set(items.map((i) => extractAddressParts(i.address || '', chamberType).rack)),
  )
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  // Opsi tingkat (level) untuk filter tabel — urutan angka (1, 2, 3, …)
  const itemLevelOptions = Array.from(
    new Set(items.map((i) => extractAddressParts(i.address || '', chamberType).level)),
  )
    .filter(Boolean)
    .sort((a, b) => (Number(a) || 999) - (Number(b) || 999));

  const isItemFilterActive =
    itemStatusFilter !== 'all' ||
    itemRackFilter !== 'all' ||
    itemLevelFilter !== 'all' ||
    invSearch.trim() !== '';

  const displayItems = [...items]
    .filter((i) => {
      if (itemStatusFilter === 'temuan') {
        if (!isFoundingItem(i)) return false;
      } else if (itemStatusFilter !== 'all' && i.status !== itemStatusFilter) {
        return false;
      }
      if (
        itemRackFilter !== 'all' &&
        extractAddressParts(i.address || '', chamberType).rack !== itemRackFilter
      ) {
        return false;
      }
      if (
        itemLevelFilter !== 'all' &&
        extractAddressParts(i.address || '', chamberType).level !== itemLevelFilter
      ) {
        return false;
      }
      if (!invSearch) return true;
      const q = invSearch.toLowerCase();
      return (
        i.serial_no?.toLowerCase().includes(q) ||
        i.product_name?.toLowerCase().includes(q) ||
        i.address?.toLowerCase().includes(q)
      );
    })
    // Urutkan per rak (address_sort: rak → plong → tingkat → sub)
    .sort(compareByAddressSort);

  const summary = {
    match: items.filter((i) => i.status === 'match').length,
    surplus: items.filter((i) => i.status === 'surplus').length,
    shortage: items.filter((i) => i.status === 'shortage').length,
    ghost: items.filter((i) => i.status === 'ghost').length,
    pending: items.filter((i) => i.status === 'pending').length,
  };

  // Scope label untuk ditampilkan di UI
  const currentScopeLabel = (() => {
    const parts: string[] = [];
    if (fRack) parts.push(`${filterLabels.rack} ${fRack}`);
    if (fSecond) parts.push(`${filterLabels.second} ${fSecond}`);
    if (fThird) parts.push(`${filterLabels.third} ${fThird}`);
    return parts.length > 0 ? parts.join(' · ') : 'Semua Inventory';
  })();

  // Scope yang sudah dimuat (dari items yang ada)
  const loadedScopes = (() => {
    if (items.length === 0) return null;
    const uniqueRacks = new Set(
      items.map((i) => extractAddressParts(i.address || '', chamberType).rack),
    );
    return Array.from(uniqueRacks).filter(Boolean).sort().join(', ');
  })();

  // Opsi alamat yang cocok untuk combobox founding (maks 60 ditampilkan)
  const addressMatches = (() => {
    const q = foundingAddressQuery.trim().toLowerCase();
    const list = q ? slotAddresses.filter((a) => a.toLowerCase().includes(q)) : slotAddresses;
    return list.slice(0, 60);
  })();

  const addressListRef = useRef<HTMLDivElement>(null);

  function selectFoundingAddress(a: string) {
    setFounding((f) => ({ ...f, address: a }));
    setFoundingAddressQuery(a);
    setShowAddressSuggestions(false);
    setFoundingAddressIdx(-1);
  }

  useEffect(() => {
    if (foundingAddressIdx < 0) return;
    const el = addressListRef.current?.querySelector(
      `[data-option-index="${foundingAddressIdx}"]`,
    ) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [foundingAddressIdx]);

  function handleAddressKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const total = addressMatches.length;
    if (e.key === 'ArrowDown' && total > 0) {
      e.preventDefault();
      setShowAddressSuggestions(true);
      setFoundingAddressIdx((i) => (i + 1 >= total ? 0 : i + 1));
      return;
    }
    if (e.key === 'ArrowUp' && total > 0) {
      e.preventDefault();
      setShowAddressSuggestions(true);
      setFoundingAddressIdx((i) => (i <= 0 ? total - 1 : i - 1));
      return;
    }
    if (e.key === 'Enter') {
      if (showAddressSuggestions && foundingAddressIdx >= 0 && foundingAddressIdx < total) {
        e.preventDefault();
        selectFoundingAddress(addressMatches[foundingAddressIdx]);
      }
      return;
    }
    if (e.key === 'Escape') setShowAddressSuggestions(false);
  }

  // Helper: ekstrak execution type dari notes
  function getExecutionType(notes: string | null): string {
    if (!notes) return 'Mandiri';
    const match = notes.match(/\[TIPE:([^\]]+)\]/);
    return match ? match[1] : 'Mandiri';
  }

  function getCleanNotes(notes: string | null): string {
    if (!notes) return '';
    return notes.replace(/\[TIPE:[^\]]+\]\s*/g, '').trim();
  }

  const EXEC_TYPE_STYLE: Record<string, { bg: string; border: string; color: string }> = {
    Mandiri: {
      bg: 'rgb(var(--accent-rgb) / .1)',
      border: 'rgb(var(--accent-rgb) / .3)',
      color: 'var(--accent)',
    },
    'Audit Internal': {
      bg: 'rgba(255,194,53,.1)',
      border: 'rgba(255,194,53,.3)',
      color: 'var(--accent2)',
    },
    'Audit Eksternal': {
      bg: 'rgba(255,92,53,.1)',
      border: 'rgba(255,92,53,.3)',
      color: 'var(--accent3)',
    },
  };

  if (!activeChamber) return <LoadingState />;

  return (
    <div>
      {/* ── Header ── */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Stock Opname
          </h1>
          <div className="text-[15px] mt-0.5 font-sans" style={{ color: 'var(--dim)' }}>
            {chamberLabel}
          </div>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {activeSession && (
            <>
              {/* ── Cetak & Export (like inventory: pill ber-border) ── */}
              <button
                onClick={() => setShowPrintModal(true)}
                title="Cetak lembar / export excel untuk hitung fisik di lapangan"
                className="px-3 py-1.5 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all"
                style={{
                  border: '1px solid var(--border)',
                  background: 'transparent',
                  color: 'var(--dim)',
                }}
              >
                <Printer size={13} aria-hidden />
                Cetak &amp; Export
                <ChevronDown size={12} aria-hidden />
              </button>

              {/* ── Laporan Hasil ── */}
              <button
                onClick={() => setShowReportModal(true)}
                title="Laporan hasil opname: ringkasan/komprehensif atau rincian detail per item"
                className="px-3 py-1.5 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all"
                style={{
                  border: '1px solid var(--border)',
                  background: 'transparent',
                  color: 'var(--dim)',
                }}
              >
                <BarChart3 size={13} aria-hidden />
                Laporan
                <ChevronDown size={12} aria-hidden />
              </button>

              {/* ── Aksi Sesi (Tutup Sesi / Adjustment) ── */}
              {(activeSession.status === 'open' ||
                (!isOperator && activeSession.status === 'closed')) && (
                <div className="relative" ref={actionMenuRef}>
                  <button
                    onClick={() => setShowActionMenu((v) => !v)}
                    className="px-3 py-1.5 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all"
                    style={{
                      border: `1px solid ${showActionMenu ? 'var(--accent2)' : 'var(--border)'}`,
                      background: showActionMenu ? 'rgb(var(--accent-rgb) / .10)' : 'transparent',
                      color: showActionMenu ? 'var(--accent)' : 'var(--dim)',
                    }}
                  >
                    <SlidersHorizontal size={13} aria-hidden />
                    Aksi Sesi
                    <ChevronDown size={12} aria-hidden />
                  </button>
                  {showActionMenu && (
                    <div
                      className="absolute left-0 mt-1 w-60 rounded-lg overflow-hidden z-40 shadow-xl"
                      style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
                    >
                      {activeSession.status === 'open' && (
                        <button
                          onClick={() => {
                            setShowActionMenu(false);
                            closeSession();
                          }}
                          disabled={saving}
                          className="w-full text-left px-3 py-2.5 text-xs font-semibold inline-flex items-center gap-2"
                          style={{ color: 'var(--accent3)' }}
                        >
                          <Lock size={12} aria-hidden />
                          Tutup Sesi
                        </button>
                      )}
                      {!isOperator && activeSession.status === 'closed' && (
                        <button
                          onClick={() => {
                            setShowAdjPanel((v) => !v);
                            setShowActionMenu(false);
                          }}
                          className="w-full text-left px-3 py-2.5 text-xs font-semibold inline-flex items-center gap-2"
                          style={{ color: 'var(--text)' }}
                        >
                          <Scale size={12} aria-hidden />
                          {showAdjPanel ? 'Sembunyikan' : 'Lihat'} Adjustment
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <button
                onClick={() => setActive(null)}
                className="px-3 py-2 rounded-md text-sm font-semibold"
                style={{
                  border: '1px solid var(--coldia)',
                  color: 'var(--text)',
                }}
              >
                <ArrowLeft size={13} className="inline -mt-0.5" aria-hidden /> Kembali
              </button>
            </>
          )}
          {!isOperator && !activeSession && (
            <button
              onClick={() => setShowNew(true)}
              className="px-3 py-2 rounded-md text-sm font-semibold"
              style={{
                border: '1px solid var(--accent)',
                color: 'var(--dim)',
              }}
            >
              + Sesi Baru
            </button>
          )}
        </div>
      </div>

      {/* ── Modal buat sesi baru ── */}
      {showNew && (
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
              className="font-bold text-base mb-4 tracking-widest uppercase"
              style={{ color: 'var(--accent)' }}
            >
              Buat Sesi Opname Baru
            </h2>
            <div className="space-y-4">
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Mode Opname
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(isOperator ? (['qty'] as const) : (['scan', 'qty'] as const)).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setNewMode(m)}
                      className="p-3 rounded-lg text-sm font-semibold text-left transition-all"
                      style={{
                        border: `2px solid ${newMode === m ? 'var(--accent)' : 'var(--border)'}`,
                        background: newMode === m ? 'rgb(var(--accent-rgb) / .08)' : 'transparent',
                        color: newMode === m ? 'var(--accent)' : 'var(--dim)',
                      }}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {m === 'scan' ? (
                          <>
                            <ScanLine size={12} aria-hidden /> Scan Serial
                          </>
                        ) : (
                          <>
                            <Hash size={12} aria-hidden /> Input Qty
                          </>
                        )}
                      </span>
                      <div className="text-[11px] font-normal mt-1" style={{ color: 'var(--dim)' }}>
                        {m === 'scan'
                          ? 'Scan barcode tiap karton satu per satu'
                          : 'Input jumlah aktual per serial / alamat'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-2"
                  style={{ color: 'var(--dim)' }}
                >
                  Tipe Pelaksanaan *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['Mandiri', 'Audit Internal', 'Audit Eksternal'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setExecutionType(t)}
                      className="p-2.5 rounded-lg text-xs font-bold transition-all text-center"
                      style={{
                        border: `2px solid ${
                          executionType === t
                            ? t === 'Mandiri'
                              ? 'var(--warn)'
                              : t === 'Audit Internal'
                                ? 'var(--warn)'
                                : 'var(--warn)'
                            : 'var(--border)'
                        }`,
                        background:
                          executionType === t
                            ? t === 'Mandiri'
                              ? 'rgb(var(--accent-rgb) / .08)'
                              : t === 'Audit Internal'
                                ? 'rgb(var(--accent-rgb) / .08)'
                                : 'rgb(var(--accent-rgb) / .08)'
                            : 'transparent',
                      }}
                    >
                      {t === 'Mandiri' ? (
                        <User size={12} />
                      ) : t === 'Audit Internal' ? (
                        <Building2 size={12} />
                      ) : (
                        <Search size={12} />
                      )}
                      <div className="mt-0.5">{t}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Catatan (opsional)
                </label>
                <input
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Misal: opname bulanan Mei 2026"
                  className="form-input w-full"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={createSession}
                  disabled={saving}
                  className="flex-1 py-2 rounded-md text-sm font-semibold"
                  style={{
                    background: 'rgba(0,255,157,.08)',
                    border: '1px solid var(--accent2)',
                    color: 'var(--accent2)',
                  }}
                >
                  {saving ? 'Membuat...' : 'Mulai Sesi'}
                </button>
                <button
                  onClick={() => setShowNew(false)}
                  className="px-4 py-2 rounded-md text-sm"
                  style={{
                    border: '1px solid var(--border)',
                    color: 'var(--dim)',
                  }}
                >
                  Batal
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal pilih mode cetak lembar opname ── */}
      {showPrintModal && activeSession && (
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
              Cetak &amp; Export
            </h2>
            <div className="text-[11px] mb-4" style={{ color: 'var(--dim)' }}>
              Lembar kosong untuk diisi manual saat hitung fisik di lapangan.
            </div>
            <div className="space-y-2">
              <button
                onClick={() => {
                  printManualReport('ringkas');
                  setShowPrintModal(false);
                }}
                className="w-full p-3 rounded-lg text-left transition-all"
                style={{ border: '2px solid var(--accent2)', background: 'rgba(0,255,157,.06)' }}
              >
                <div className="text-sm font-bold" style={{ color: 'var(--accent2)' }}>
                  Lembar Opname — Ringkas{' '}
                  <span className="font-normal text-[11px]" style={{ color: 'var(--dim)' }}>
                    (direkomendasikan)
                  </span>
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                  Beberapa rak digabung tiap halaman. Hemat kertas, tanda tangan hanya di halaman
                  terakhir.
                </div>
              </button>
              <button
                onClick={() => {
                  printManualReport('detail');
                  setShowPrintModal(false);
                }}
                className="w-full p-3 rounded-lg text-left transition-all"
                style={{ border: '2px solid var(--accent)', background: 'rgb(var(--accent-rgb) / .06)' }}
              >
                <div className="text-sm font-bold" style={{ color: 'var(--accent)' }}>
                  Lembar Opname — Detail per Rak
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                  1 rak = 1 halaman penuh, tanda tangan tiap halaman. Cocok untuk audit formal
                  per-rak, lebih banyak kertas.
                </div>
              </button>
              <button
                onClick={() => {
                  exportManualExcel();
                  setShowPrintModal(false);
                }}
                className="w-full p-3 rounded-lg text-left transition-all"
                style={{ border: '2px solid var(--accent3)', background: 'rgba(0,255,157,.06)' }}
              >
                <div className="text-sm font-bold" style={{ color: 'var(--accent2)' }}>
                  Export Excel
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                  Unduh lembar kosong dalam format Excel, dikelompokkan per rak, untuk diisi manual.
                </div>
              </button>
            </div>
            <button
              onClick={() => setShowPrintModal(false)}
              className="w-full mt-3 py-2 rounded-md text-sm"
              style={{ border: '1px solid var(--br)', color: 'var(--dim)' }}
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* ── Modal pilih jenis laporan hasil opname ── */}
      {showReportModal && activeSession && (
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
              Laporan Hasil Opname
            </h2>
            <div className="text-[11px] mb-4" style={{ color: 'var(--dim)' }}>
              Pilih jenis laporan hasil perhitungan opname yang sudah berjalan.
            </div>
            <div className="space-y-2">
              <button
                onClick={() => {
                  printComprehensiveReport();
                  setShowReportModal(false);
                }}
                className="w-full p-3 rounded-lg text-left transition-all"
                style={{ border: '2px solid var(--accent)' }}
              >
                <div className="text-sm font-bold" style={{ color: 'var(--accent)' }}>
                  Laporan Komprehensif
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                  Ringkasan akurasi stok, analisa per rak, top 10 selisih terbesar, temuan, &
                  rekomendasi tindak lanjut.
                </div>
              </button>
              <button
                onClick={() => {
                  printDetailReport();
                  setShowReportModal(false);
                }}
                className="w-full p-3 rounded-lg text-left transition-all"
                style={{ border: '2px solid var(--accent)' }}
              >
                <div className="text-sm font-bold" style={{ color: 'var(--accent)' }}>
                  Laporan Detail
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                  Rincian LENGKAP seluruh item hasil perhitungan (qty sistem, qty aktual, selisih,
                  exp date aktual, status), dikelompokkan per rak — untuk arsip/audit.
                </div>
              </button>
              <button
                onClick={() => {
                  exportOpnameResultExcel();
                  setShowReportModal(false);
                }}
                className="w-full p-3 rounded-lg text-left transition-all"
                style={{ border: '2px solid var(--accent2)', background: 'rgba(0,255,157,.06)' }}
              >
                <div className="text-sm font-bold" style={{ color: 'var(--accent2)' }}>
                  Export Excel — Hasil Opname
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--dim)' }}>
                  Unduh seluruh hasil perhitungan ke Excel: Ringkasan akurasi, Akurasi per Rak, dan
                  rincian item (qty sistem/aktual, selisih, status, temuan).
                </div>
              </button>
            </div>
            <button
              onClick={() => setShowReportModal(false)}
              className="w-full mt-3 py-2 rounded-md text-sm"
              style={{ border: '1px solid var(--br)', color: 'var(--dim)' }}
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* ── Modal tambah item Temuan ── */}
      {showFoundingModal && activeSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,.7)' }}
        >
          <div
            className="rounded-xl p-6 w-full max-w-lg"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <h2
              className="font-bold text-base mb-1 tracking-widest uppercase"
              style={{ color: 'var(--accent2)' }}
            >
              Tambah Temuan
            </h2>
            <div className="text-[11px] mb-4" style={{ color: 'var(--dim)' }}>
              Untuk produk yang ditemukan fisik di rak/gudang tapi <strong>tidak ada</strong> di
              daftar item sesi ini (mis. belum tercatat di sistem).
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Pemilik Barang *
                </label>
                <select
                  value={founding.owner_id}
                  onChange={(e) => setFounding((f) => ({ ...f, owner_id: e.target.value }))}
                  className="form-input w-full"
                >
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.code} — {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label
                    className="block text-[11px] uppercase tracking-widest"
                    style={{ color: 'var(--dim)' }}
                  >
                    Alamat / Lokasi *
                  </label>
                  <button
                    type="button"
                    onClick={() => setFoundingAddressManual((v) => !v)}
                    className="text-[11px] font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    {foundingAddressManual
                      ? 'Pilih dari daftar slot'
                      : 'Alamat tidak ada di daftar?'}
                  </button>
                </div>
                {foundingAddressManual ? (
                  <input
                    value={founding.address}
                    onChange={(e) => setFounding((f) => ({ ...f, address: e.target.value }))}
                    placeholder="Misal: C3.1.01.A1"
                    className="form-input w-full font-sans"
                  />
                ) : (
                  <div className="relative">
                    <input
                      ref={addressInputRef}
                      value={foundingAddressQuery}
                      onChange={(e) => {
                        setFoundingAddressQuery(e.target.value);
                        setFounding((f) => ({ ...f, address: '' }));
                        setShowAddressSuggestions(true);
                        setFoundingAddressIdx(-1);
                      }}
                      onFocus={() => setShowAddressSuggestions(true)}
                      onBlur={() => setTimeout(() => setShowAddressSuggestions(false), 150)}
                      onKeyDown={handleAddressKeyDown}
                      placeholder={
                        slotAddresses.length === 0
                          ? 'Memuat daftar slot...'
                          : 'Ketik untuk mencari alamat slot...'
                      }
                      className="form-input w-full font-sans"
                      aria-label="Cari alamat slot"
                      aria-autocomplete="list"
                      aria-controls="founding-address-listbox"
                      aria-expanded={
                        showAddressSuggestions && addressMatches.length > 0 ? 'true' : 'false'
                      }
                      role="combobox"
                      disabled={slotAddresses.length === 0}
                    />
                    {showAddressSuggestions && addressMatches.length > 0 && (
                      <div
                        ref={addressListRef}
                        role="listbox"
                        id="founding-address-listbox"
                        className="absolute z-50 mt-1 w-full max-h-56 overflow-y-auto rounded-md shadow-xl"
                        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
                      >
                        {addressMatches.map((a, idx) => (
                          <button
                            key={a}
                            type="button"
                            role="option"
                            aria-selected={idx === foundingAddressIdx}
                            data-option-index={idx}
                            onMouseDown={() => selectFoundingAddress(a)}
                            onMouseEnter={() => setFoundingAddressIdx(idx)}
                            className="w-full text-left px-3 py-2 text-xs font-sans"
                            style={{
                              background:
                                idx === foundingAddressIdx ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
                              color: idx === foundingAddressIdx ? 'var(--accent)' : 'var(--text)',
                            }}
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    )}
                    {founding.address && (
                      <div className="text-[11px] mt-1" style={{ color: '#34d399' }}>
                        <Check size={11} className="inline -mt-0.5" aria-hidden /> Terpilih:{' '}
                        <strong>{founding.address}</strong>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="col-span-2 relative">
                <div className="flex items-center justify-between mb-1">
                  <label
                    className="block text-[11px] uppercase tracking-widest"
                    style={{ color: 'var(--dim)' }}
                  >
                    Produk (SKU / Nama) *
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setFoundingProductManual((v) => !v);
                      setShowProductSuggestions(false);
                    }}
                    className="text-[11px] font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    {foundingProductManual
                      ? 'Cari dari master produk'
                      : 'Produk tidak ada di master?'}
                  </button>
                </div>
                {foundingProductManual ? (
                  <input
                    value={founding.product_name}
                    onChange={(e) => setFounding((f) => ({ ...f, product_name: e.target.value }))}
                    placeholder="Ketik nama produk baru..."
                    className="form-input w-full"
                  />
                ) : (
                  <>
                    <input
                      value={foundingProductQuery}
                      onChange={(e) => {
                        setFoundingProductQuery(e.target.value);
                        setFounding((f) => ({ ...f, product_name: '', sku: '', category_id: '' }));
                        setShowProductSuggestions(true);
                      }}
                      onFocus={() => setShowProductSuggestions(true)}
                      placeholder="Ketik SKU atau nama produk untuk mencari..."
                      className="form-input w-full"
                    />
                    {showProductSuggestions && foundingProductQuery.trim() && (
                      <div
                        className="absolute z-10 left-0 right-0 mt-1 rounded-md overflow-hidden max-h-48 overflow-y-auto"
                        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
                      >
                        {productMaster
                          .filter((p) => {
                            const q = foundingProductQuery.toLowerCase();
                            return (
                              p.name?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q)
                            );
                          })
                          .slice(0, 20)
                          .map((p) => (
                            <div
                              key={p.id}
                              onClick={() => selectFoundingProduct(p)}
                              className="px-3 py-1.5 text-xs cursor-pointer hover:opacity-80"
                              style={{ borderBottom: '1px solid var(--border)' }}
                            >
                              <div className="font-semibold">{p.name}</div>
                              <div
                                className="text-[11px] font-sans"
                                style={{ color: 'var(--dim)' }}
                              >
                                {p.sku || '—'} {p.default_unit ? `· ${p.default_unit}` : ''}
                              </div>
                            </div>
                          ))}
                        {productMaster.filter((p) => {
                          const q = foundingProductQuery.toLowerCase();
                          return (
                            p.name?.toLowerCase().includes(q) || p.sku?.toLowerCase().includes(q)
                          );
                        }).length === 0 && (
                          <div className="px-3 py-2 text-[11px]" style={{ color: 'var(--dim)' }}>
                            Tidak ditemukan di master. Gunakan Produk tidak ada di master? di atas.
                          </div>
                        )}
                      </div>
                    )}
                    {founding.product_name && (
                      <div className="text-[11px] mt-1" style={{ color: 'var(--accent2)' }}>
                        <Check size={11} className="inline -mt-0.5" aria-hidden /> Terpilih:{' '}
                        {founding.product_name} {founding.sku ? `(${founding.sku})` : ''}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Satuan
                </label>
                <input
                  value={founding.unit}
                  onChange={(e) => setFounding((f) => ({ ...f, unit: e.target.value }))}
                  className="form-input w-full"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Qty Ditemukan *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={founding.qty}
                  onChange={(e) => setFounding((f) => ({ ...f, qty: e.target.value }))}
                  className="form-input w-full"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Exp Date Aktual
                </label>
                <input
                  type="date"
                  value={founding.exp_date_actual}
                  onChange={(e) => setFounding((f) => ({ ...f, exp_date_actual: e.target.value }))}
                  className="form-input w-full date-white"
                />
              </div>
              <div className="col-span-2">
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Keterangan / Kondisi (opsional)
                </label>
                <input
                  value={founding.condition}
                  onChange={(e) => setFounding((f) => ({ ...f, condition: e.target.value }))}
                  placeholder="Misal: kemasan penyok, hasil temuan audit rak sebelah, dll."
                  className="form-input w-full"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-4">
              <button
                onClick={submitFounding}
                disabled={foundingSaving}
                className="flex-1 py-2 rounded-md text-sm font-semibold"
                style={{
                  background: 'rgba(0,255,157,.08)',
                  border: '1px solid var(--accent2)',
                  color: 'var(--accent2)',
                }}
              >
                {foundingSaving ? 'Menyimpan...' : 'Simpan Temuan'}
              </button>
              <button
                onClick={() => {
                  setShowFoundingModal(false);
                  resetFoundingForm();
                }}
                className="px-4 py-2 rounded-md text-sm"
                style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Konten utama ── */}
      {activeSession ? (
        <div className="space-y-4">
          {/* Info sesi */}
          <div
            className="rounded-lg p-4 flex flex-wrap gap-4 items-start justify-between"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div>
              <div
                className="text-xs font-bold tracking-widest uppercase mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Sesi Aktif
              </div>
              <div className="font-sans font-black text-lg" style={{ color: 'var(--accent)' }}>
                {activeSession.session_code}
              </div>
              <div
                className="text-xs mt-1 flex flex-wrap items-center gap-2"
                style={{ color: 'var(--dim)' }}
              >
                <span>
                  Mode:{' '}
                  <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: 'var(--accent)' }}>
                    {activeSession.mode === 'scan' ? (
                      <>
                        <ScanLine size={12} aria-hidden /> Scan Serial
                      </>
                    ) : (
                      <>
                        <Hash size={12} aria-hidden /> Input Qty
                      </>
                    )}
                  </span>
                </span>
                {(() => {
                  const et = getExecutionType(activeSession.notes);
                  const style = EXEC_TYPE_STYLE[et] || EXEC_TYPE_STYLE['Mandiri'];
                  return (
                    <span
                      className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                      style={{
                        background: style.bg,
                        border: `1px solid ${style.border}`,
                        color: style.color,
                      }}
                    >
                      {et === 'Mandiri' ? (
                        <User size={11} />
                      ) : et === 'Audit Internal' ? (
                        <Building2 size={11} />
                      ) : (
                        <Search size={11} />
                      )}{' '}
                      {et}
                    </span>
                  );
                })()}
                {getCleanNotes(activeSession.notes) && (
                  <span>· {getCleanNotes(activeSession.notes)}</span>
                )}
              </div>
              <div className="text-xs mt-0.5" style={{ color: 'var(--dim)' }}>
                Dibuat:{' '}
                {format(new Date(activeSession.created_at), 'd MMM yyyy HH:mm', { locale: id })}
              </div>
              {/* Scope yang sudah dimuat */}
              {loadedScopes && (
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                    Rak tercakup:
                  </span>
                  {loadedScopes.split(', ').map((r) => (
                    <span
                      key={r}
                      className="px-1.5 py-0.5 rounded text-[11px] font-sans font-bold"
                      style={{
                        background: 'rgb(var(--accent-rgb) / .1)',
                        border: '1px solid rgb(var(--accent-rgb) / .25)',
                        color: 'var(--accent)',
                      }}
                    >
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2 text-[11px]">
              {[
                { label: 'Sesuai', val: summary.match, col: 'var(--accent3)' },
                { label: 'Lebih', val: summary.surplus, col: 'var(--accent)' },
                {
                  label: 'Kurang',
                  val: summary.shortage,
                  col: 'var(--accent2)',
                },
                { label: 'Tidak ditemukan', val: summary.ghost, col: '#aaa' },
                {
                  label: 'Belum dihitung',
                  val: summary.pending,
                  col: 'var(--accent2)',
                },
              ].map((c) => (
                <span
                  key={c.label}
                  className="px-2 py-1 rounded font-bold font-sans"
                  style={{
                    border: `1px solid ${c.col}66`,
                    background: c.col + '18',
                    color: c.col,
                  }}
                >
                  {c.val} {c.label}
                </span>
              ))}
            </div>
          </div>

          {/* ── Alur kerja (stepper) ── */}
          <div className="flex items-center gap-1 flex-wrap px-1">
            {(() => {
              const step =
                activeSession.status === 'closed'
                  ? 4
                  : items.length === 0
                    ? 1
                    : summary.pending > 0
                      ? 2
                      : 3;
              const steps = [
                { n: 1, label: activeSession.mode === 'scan' ? 'Scan Barcode' : 'Muat Inventory' },
                { n: 2, label: 'Hitung & Isi Qty/Exp Date' },
                { n: 3, label: 'Tutup Sesi' },
                { n: 4, label: 'Lihat Laporan' },
              ];
              return steps.map((s, idx) => (
                <div key={s.n} className="flex items-center gap-1">
                  <span
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap"
                    style={{
                      background:
                        s.n === step
                          ? 'rgb(var(--accent-rgb) / .14)'
                          : s.n < step
                            ? 'rgba(0,255,157,.08)'
                            : 'transparent',
                      border: `1px solid ${s.n === step ? 'var(--accent)' : s.n < step ? 'var(--accent2)' : 'var(--border)'}`,
                      color:
                        s.n === step
                          ? 'var(--accent)'
                          : s.n < step
                            ? 'var(--accent2)'
                            : 'var(--dim)',
                    }}
                  >
                    {s.n < step ? <Check size={10} className="inline -mt-0.5" aria-hidden /> : s.n}.{' '}
                    {s.label}
                  </span>
                  {idx < steps.length - 1 && (
                    <ChevronRight size={11} aria-hidden style={{ color: 'var(--dim)' }} />
                  )}
                </div>
              ));
            })()}
          </div>

          {/* Mode SCAN */}
          {!isOperator && activeSession.mode === 'scan' && activeSession.status === 'open' && (
            <div
              className="rounded-lg p-4"
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--border)',
              }}
            >
              <div
                className="text-xs font-bold uppercase tracking-widest mb-3"
                style={{ color: 'var(--accent)' }}
              >
                Scan
              </div>
              <input
                ref={scanRef}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                onKeyDown={processScan}
                placeholder="Scan atau ketik serial number, tekan Enter..."
                className="form-input w-full font-sans"
                autoFocus
              />
              <div className="text-[11px] mt-2" style={{ color: 'var(--dim)' }}>
                Setiap scan menambah 1 qty aktual. Serial yang belum ada di sistem akan dicatat
                sebagai surplus.
              </div>
            </div>
          )}

          {/* Mode QTY — panel "Muat Data" hanya muncul sekali di awal sesi */}
          {activeSession.mode === 'qty' &&
            activeSession.status === 'open' &&
            items.length === 0 && (
              <div
                className="rounded-lg mb-4 overflow-hidden"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--accent)',
                }}
              >
                <div
                  className="px-4 py-2.5 flex items-center gap-2"
                  style={{
                    background: 'var(--header)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <span
                    className="text-xs font-bold uppercase tracking-widest"
                    style={{ color: 'var(--text2)' }}
                  >
                    Muat Data
                  </span>
                  <span className="text-[11px] font-sans" style={{ color: 'var(--dim)' }}>
                    Pilih scope, lalu klik “Tarik Inventory” — sekali di awal sesi
                  </span>
                </div>

                {
                  <div className="p-4 space-y-4">
                    {/* Filter scope */}
                    <div
                      className="rounded-lg p-3"
                      style={{
                        background: 'rgb(var(--accent-rgb) / .04)',
                        border: '1px solid rgb(var(--accent-rgb) / .15)',
                      }}
                    >
                      <div
                        className="text-[11px] uppercase tracking-widest font-bold mb-3 flex items-center gap-2"
                        style={{ color: 'var(--accent)' }}
                      >
                        Scope Opname
                        {(fRack || fSecond || fThird) && (
                          <button
                            type="button"
                            onClick={() => {
                              setFRack('');
                              setFSecond('');
                              setFThird('');
                            }}
                            className="px-2 py-0.5 rounded text-[11px] font-normal"
                            style={{
                              border: '1px solid var(--border)',
                              color: 'var(--dim)',
                            }}
                          >
                            Reset Filter
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {/* Rak */}
                        <div>
                          <label
                            className="block text-[11px] uppercase tracking-widest mb-1"
                            style={{ color: 'var(--dim)' }}
                          >
                            {filterLabels.rack}
                          </label>
                          <select
                            value={fRack}
                            onChange={(e) => {
                              setFRack(e.target.value);
                              setFSecond('');
                              setFThird('');
                            }}
                            className="form-input w-full"
                          >
                            <option value="">Semua {filterLabels.rack}</option>
                            {allRackOptions.map((r) => (
                              <option key={r} value={r}>
                                {filterLabels.rack} {r}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Tingkat / Plong */}
                        <div>
                          <label
                            className="block text-[11px] uppercase tracking-widest mb-1"
                            style={{ color: 'var(--dim)' }}
                          >
                            {filterLabels.second}
                          </label>
                          <select
                            value={fSecond}
                            onChange={(e) => {
                              setFSecond(e.target.value);
                              setFThird('');
                            }}
                            className="form-input w-full"
                          >
                            <option value="">Semua {filterLabels.second}</option>
                            {allSecondOptions.map((o) => (
                              <option key={o} value={o}>
                                {filterLabels.second} {o}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Baris / Sub */}
                        <div>
                          <label
                            className="block text-[11px] uppercase tracking-widest mb-1"
                            style={{ color: 'var(--dim)' }}
                          >
                            {filterLabels.third}
                          </label>
                          <select
                            value={fThird}
                            onChange={(e) => setFThird(e.target.value)}
                            className="form-input w-full"
                          >
                            <option value="">Semua {filterLabels.third}</option>
                            {allThirdOptions.map((o) => (
                              <option key={o} value={o}>
                                {filterLabels.third} {o}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {/* Preview scope */}
                      <div
                        className="mt-3 flex items-center gap-2 flex-wrap p-2 rounded"
                        style={{
                          background:
                            fRack || fSecond || fThird
                              ? 'rgba(255,194,53,.08)'
                              : 'rgb(var(--accent-rgb) / .06)',
                          border: `1px solid ${fRack || fSecond || fThird ? 'rgba(255,194,53,.3)' : 'rgb(var(--accent-rgb) / .15)'}`,
                        }}
                      >
                        <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                          Scope:
                        </span>
                        {fRack && (
                          <span
                            className="px-2 py-0.5 rounded text-[11px] font-bold font-sans"
                            style={{
                              background: 'rgb(var(--accent-rgb) / .12)',
                              border: '1px solid rgb(var(--accent-rgb) / .3)',
                              color: 'var(--accent)',
                            }}
                          >
                            {filterLabels.rack} {fRack}
                          </span>
                        )}
                        {fSecond && (
                          <span
                            className="px-2 py-0.5 rounded text-[11px] font-bold font-sans"
                            style={{
                              background: 'rgba(255,194,53,.12)',
                              border: '1px solid rgba(255,194,53,.3)',
                              color: 'var(--warn)',
                            }}
                          >
                            {filterLabels.second} {fSecond}
                          </span>
                        )}
                        {fThird && (
                          <span
                            className="px-2 py-0.5 rounded text-[11px] font-bold font-sans"
                            style={{
                              background: 'rgba(0,255,157,.12)',
                              border: '1px solid rgba(0,255,157,.3)',
                              color: 'var(--accent2)',
                            }}
                          >
                            {filterLabels.third} {fThird}
                          </span>
                        )}
                        {!fRack && !fSecond && !fThird && (
                          <span
                            className="text-[11px] font-semibold"
                            style={{ color: 'var(--accent)' }}
                          >
                            Seluruh inventory chamber ini
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Tombol muat */}
                    <div className="flex gap-2 flex-wrap items-center">
                      <button
                        onClick={loadInventoryToSession}
                        disabled={saving}
                        className="px-4 py-2 rounded-md text-sm font-semibold"
                        style={{
                          background: 'rgb(var(--accent-rgb) / .1)',
                          border: '1px solid var(--accent)',
                          color: 'var(--accent)',
                          opacity: saving ? 0.6 : 1,
                        }}
                      >
                        {saving ? (
                          <LoadingState small />
                        ) : (
                          `+ Tarik Inventory${fRack || fSecond || fThird ? ` (${currentScopeLabel})` : ' Semua'}`
                        )}
                      </button>
                    </div>

                    <div className="text-[11px]" style={{ color: 'var(--dim)' }}>
                      Bisa muat beberapa scope secara bertahap (misal Rak A dulu, lalu Rak B).
                      Serial yang sudah ada di sesi tidak akan diduplikasi.
                    </div>
                  </div>
                }
              </div>
            )}

          {/* ── Adjustment (approve) — di atas tabel hasil supaya tidak terlalu ke bawah ── */}
          {!isOperator && showAdjPanel && activeSession.status === 'closed' && (
            <OpnameAdjustmentPanel
              sessionId={activeSession.id}
              sessionCode={activeSession.session_code}
              onAdjustmentApplied={() => {
                loadItems(activeSession.id);
              }}
            />
          )}

          {/* Tabel items */}
          <div
            className="rounded-lg overflow-hidden"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap"
              style={{
                background: 'var(--header)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <span
                className="text-xs font-bold tracking-widest uppercase"
                style={{ color: 'var(--text2)' }}
              >
                Item Opname
                {items.length > 0 && (
                  <span
                    className="ml-2 font-normal text-[11px] font-sans"
                    style={{ color: 'var(--text2)' }}
                  >
                    (
                    {isItemFilterActive
                      ? `${displayItems.length} dari ${items.length}`
                      : items.length}{' '}
                    item)
                  </span>
                )}
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeSession.status === 'open' && (
                  <button
                    onClick={() => {
                      resetFoundingForm();
                      setShowFoundingModal(true);
                    }}
                    title="Catat produk yang ditemukan di rak tapi belum ada di daftar item sesi ini"
                    className="px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap inline-flex items-center gap-1"
                    style={{
                      border: '1px solid var(--border)',
                      color: 'var(--text2)',
                      background: 'transparent',
                    }}
                  >
                    <Plus size={12} aria-hidden />
                    Tambah Temuan
                  </button>
                )}
                {activeSession.status === 'open' &&
                  items.some((i) => !i.exp_date_actual && i.exp_date) && (
                    <button
                      onClick={bulkCopyExpFromSystem}
                      disabled={saving}
                      title="Isi Exp Date Aktual yang masih kosong dengan Exp Date Sistem"
                      className="px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap inline-flex items-center gap-1"
                      style={{
                        border: '1px solid var(--border)',
                        color: 'var(--text2)',
                        background: 'transparent',
                      }}
                    >
                      <CalendarClock size={12} aria-hidden />
                      Samakan Exp Date
                    </button>
                  )}
              </div>
            </div>

            {/* ── Filter bar (sejajar inventory) ── */}
            <div
              className="px-3 py-2 flex items-center gap-1.5 flex-wrap"
              style={{
                borderBottom: '1px solid var(--border)',
                background: 'var(--panel2)',
              }}
            >
              <ListFilter size={13} style={{ color: 'var(--dim)' }} aria-hidden />
              <select
                value={itemStatusDraft}
                onChange={(e) => setItemStatusDraft(e.target.value)}
                title="Pilih filter status, lalu tekan Terapkan"
                className="form-input text-xs py-1"
                style={{ width: '150px' }}
              >
                <option value="all">Semua Status</option>
                {Object.entries(STATUS_LABEL).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label} ({items.filter((i) => i.status === key).length})
                  </option>
                ))}
                <option value="temuan">Temuan ({items.filter(isFoundingItem).length})</option>
              </select>
              <button
                type="button"
                onClick={() => setItemStatusFilter(itemStatusDraft)}
                disabled={itemStatusDraft === itemStatusFilter}
                title="Terapkan filter status — baris tidak hilang saat mengetik"
                className="px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap"
                style={{
                  border: `1px solid ${itemStatusDraft === itemStatusFilter ? 'var(--border)' : 'var(--accent)'}`,
                  color: itemStatusDraft === itemStatusFilter ? 'var(--dim)' : 'var(--accent)',
                  opacity: itemStatusDraft === itemStatusFilter ? 0.5 : 1,
                }}
              >
                Terapkan
              </button>
              {itemRackOptions.length > 0 && (
                <select
                  value={itemRackFilter}
                  onChange={(e) => setItemRackFilter(e.target.value)}
                  title={`Filter berdasarkan ${filterLabels.rack}`}
                  className="form-input text-xs py-1"
                  style={{ width: '120px' }}
                >
                  <option value="all">Semua {filterLabels.rack}</option>
                  {itemRackOptions.map((r) => (
                    <option key={r} value={r}>
                      {filterLabels.rack} {r}
                    </option>
                  ))}
                </select>
              )}
              {itemLevelOptions.length > 0 && (
                <select
                  value={itemLevelFilter}
                  onChange={(e) => setItemLevelFilter(e.target.value)}
                  title="Filter berdasarkan tingkat (level)"
                  className="form-input text-xs py-1"
                  style={{ width: '120px' }}
                >
                  <option value="all">Semua Tingkat</option>
                  {itemLevelOptions.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      Tingkat {lvl}
                    </option>
                  ))}
                </select>
              )}
              <input
                value={invSearch}
                onChange={(e) => setInvSearch(e.target.value)}
                placeholder="Cari serial / produk / alamat..."
                className="form-input text-xs py-1"
                style={{ width: '220px' }}
              />
              {isItemFilterActive && (
                <button
                  onClick={() => {
                    setItemStatusFilter('all');
                    setItemStatusDraft('all');
                    setItemRackFilter('all');
                    setItemLevelFilter('all');
                    setInvSearch('');
                  }}
                  className="px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap inline-flex items-center gap-1"
                  style={{ border: '1px solid var(--border)', color: 'var(--text2)' }}
                  title="Reset semua filter"
                >
                  <X size={12} aria-hidden />
                  Reset
                </button>
              )}
            </div>
            {loadingItems ? (
              <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
                <LoadingState small />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr
                      style={{
                        background: 'var(--header)',
                        borderBottom: '2px solid var(--border)',
                      }}
                    >
                      {[
                        'Serial No',
                        'SKU',
                        'Alamat',
                        'Produk',
                        'Qty Sistem',
                        'Exp Date Sistem',
                        'Qty Aktual',
                        'Exp Date Aktual',
                        'Selisih',
                        'Status',
                      ].map((h) => (
                        <th
                          key={h}
                          className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                          style={{ color: 'var(--text2)' }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={10}
                          className="px-3 py-8 text-center"
                          style={{ color: 'var(--dim)' }}
                        >
                          {items.length === 0
                            ? activeSession.mode === 'scan'
                              ? 'Belum ada scan. Mulai scan barcode di atas.'
                              : 'Pilih scope filter dan klik "Muat Inventory" untuk mulai opname.'
                            : 'Tidak ada item sesuai filter.'}
                        </td>
                      </tr>
                    ) : (
                      displayItems.map((item) => {
                        const [bg, br, tc] = (STATUS_STYLE[item.status] || '').split('|');
                        return (
                          <tr
                            key={item.id}
                            style={{
                              borderBottom: '1px solid rgba(13,48,85,.4)',
                            }}
                          >
                            <td
                              className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                              style={{ color: 'var(--text)' }}
                            >
                              {isFoundingItem(item) ? (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                                  style={{
                                    background: 'rgba(0,255,157,.12)',
                                    border: '1px solid rgba(0,255,157,.4)',
                                    color: 'var(--text)',
                                  }}
                                  title={
                                    getCleanItemNotes(item.notes) ||
                                    'Produk ditemukan, dicatat manual'
                                  }
                                >
                                  TEMUAN
                                </span>
                              ) : (
                                item.serial_no || '—'
                              )}
                            </td>
                            <td
                              className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                              style={{ color: 'var(--dim)' }}
                            >
                              {item.sku || '—'}
                            </td>
                            <td
                              className="px-3 py-2 font-sans font font-semibold text-[11px]"
                              style={{ color: 'var(--text)' }}
                              title={item.address ?? undefined}
                            >
                              {item.address || '—'}
                            </td>
                            <td
                              className="px-3 py-2  font-semibold whitespace-nowrap"
                              title={item.product_name ?? undefined}
                            >
                              {item.product_name || '—'}
                            </td>
                            <td className="px-3 py-2 text-center text-[11px] ">
                              {item.qty_system}
                            </td>
                            <td
                              className="px-3 py-2 text-center text-[11px] font-sans"
                              style={{ color: 'var(--dim)' }}
                            >
                              {item.exp_date ? format(new Date(item.exp_date), 'dd MMM yyyy') : '—'}
                            </td>
                            <td className="px-3 py-2">
                              {activeSession.status === 'open' ? (
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={item.qty_actual ?? ''}
                                  onChange={(e) =>
                                    updateQtyActual(item.id, item.qty_system, e.target.value)
                                  }
                                  className="form-input text-center py-0.5"
                                  style={{
                                    width: '64px',
                                    border: '1px solid var(--br)',
                                    fontSize: '11px',
                                  }}
                                />
                              ) : (
                                <span className="font-sans">{item.qty_actual ?? '—'}</span>
                              )}
                            </td>

                            <td className="px-3 py-2">
                              {activeSession.status === 'open' ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    type="date"
                                    value={item.exp_date_actual ?? ''}
                                    onChange={(e) => updateExpDateActual(item.id, e.target.value)}
                                    className="form-input py-0.5 date-white"
                                    style={{ width: '118px', fontSize: '11px' }}
                                  />
                                  {item.exp_date && (
                                    <button
                                      type="button"
                                      onClick={() => copyExpFromSystem(item)}
                                      title={`Samakan dengan Exp Date Sistem (${format(new Date(item.exp_date), 'dd/MM/yyyy')})`}
                                      className="px-1 py-0.5 rounded text-[11px] font-bold shrink-0"
                                      style={{
                                        border: '1px solid var(--accent)',
                                        color: 'var(--accent)',
                                      }}
                                    >
                                      =
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span
                                  className="font-sans text-[11px]"
                                  style={{ color: 'var(--dim)' }}
                                >
                                  {item.exp_date_actual
                                    ? format(new Date(item.exp_date_actual), 'd MMM yyyy', {
                                        locale: id,
                                      })
                                    : '—'}
                                </span>
                              )}
                            </td>
                            <td
                              className="px-3 py-2 text-center font-sans font-bold"
                              style={{
                                color: !item.diff
                                  ? 'var(--dim)'
                                  : item.diff > 0
                                    ? 'var(--accent3)'
                                    : 'var(--accent2)',
                              }}
                            >
                              {item.diff === null ? '—' : (item.diff > 0 ? '+' : '') + item.diff}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className="px-1.5 py-0.5 rounded text-[11px] font-bold font-sans whitespace-nowrap"
                                style={{
                                  background: bg,
                                  border: `1px solid ${br}`,
                                  color: tc,
                                }}
                              >
                                {STATUS_LABEL[item.status]}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ── Daftar sesi ── */
        <div
          className="rounded-lg overflow-hidden"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
            style={{
              background: 'var(--header)',
              borderBottom: '1px solid var(--border)',
              color: 'var(--text2)',
            }}
          >
            Riwayat Sesi Opname
          </div>
          {loadingSess ? (
            <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
              <LoadingState small />
            </div>
          ) : sessions.length === 0 ? (
            <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
              Belum ada sesi opname.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr
                    style={{
                      background: 'var(--header)',
                      borderBottom: '2px solid var(--border)',
                    }}
                  >
                    {[
                      'Kode Sesi',
                      'Mode',
                      'Tipe',
                      'Status',
                      'Approval',
                      'Akurasi Stok',
                      'Catatan',
                      'Dibuat Oleh',
                      'Dibuat',
                      'Ditutup',
                      'Aksi',
                    ].map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--text2)' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                      <td
                        className="px-3 py-2 font-sans font-semibold whitespace-nowrap"
                        style={{ color: 'var(--accent)' }}
                      >
                        {s.session_code}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          {s.mode === 'scan' ? (
                            <>
                              <ScanLine size={11} aria-hidden /> Scan Serial
                            </>
                          ) : (
                            <>
                              <Hash size={11} aria-hidden /> Input Qty
                            </>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {(() => {
                          const et = getExecutionType(s.notes);
                          const style = EXEC_TYPE_STYLE[et] || EXEC_TYPE_STYLE['Mandiri'];
                          return (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                              style={{
                                background: style.bg,
                                color: style.color,
                              }}
                            >
                              {et === 'Mandiri' ? (
                                <User size={10} />
                              ) : et === 'Audit Internal' ? (
                                <Building2 size={10} />
                              ) : (
                                <Search size={10} />
                              )}
                              <span>{et}</span>
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                          style={
                            s.status === 'open'
                              ? {
                                  background: 'rgba(0,255,157,.12)',
                                  border: '1px solid rgba(0,255,157,.4)',
                                  color: 'var(--accent3)',
                                }
                              : {
                                  background: 'rgba(180,180,180,.12)',
                                  border: '1px solid rgba(180,180,180,.4)',
                                  color: 'var(--dim)',
                                }
                          }
                        >
                          {s.status === 'open' ? 'Aktif' : 'Selesai'}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {(() => {
                          const pending = s.adj_pending ?? 0;
                          const approved = s.adj_approved ?? 0;
                          const rejected = s.adj_rejected ?? 0;
                          const skipped = s.adj_skipped ?? 0;
                          const total = pending + approved + rejected + skipped;
                          if (total === 0) {
                            return (
                              <span className="text-[10px]" style={{ color: 'var(--dim)' }}>
                                Tidak ada adjustment
                              </span>
                            );
                          }
                          if (pending > 0) {
                            return (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                                style={{
                                  background: 'rgba(255,194,53,.12)',
                                  border: '1px solid var(--warn)',
                                  color: 'var(--warn)',
                                }}
                                title={`${approved} disetujui · ${rejected} ditolak · ${skipped} dilewati`}
                              >
                                {pending} menunggu approval
                              </span>
                            );
                          }
                          if (rejected > 0) {
                            return (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                                style={{
                                  background: 'rgba(255,92,53,.12)',
                                  border: '1px solid var(--accent3)',
                                  color: 'var(--accent3)',
                                }}
                                title={`${approved} disetujui · ${rejected} ditolak · ${skipped} dilewati`}
                              >
                                {approved} disetujui · {rejected} ditolak
                              </span>
                            );
                          }
                          return (
                            <span
                              className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                              style={{
                                background: 'rgba(0,255,157,.12)',
                                border: '1px solid rgba(0,255,157,.4)',
                                color: 'var(--accent2)',
                              }}
                              title={`${skipped} dilewati`}
                            >
                              {approved} disetujui
                            </span>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {(() => {
                          const acc = s.accuracy_pct;
                          if (acc == null) {
                            return <span style={{ color: 'var(--dim)' }}>—</span>;
                          }
                          const color =
                            acc >= 98
                              ? 'var(--accent2)'
                              : acc >= 90
                                ? 'var(--text)'
                                : 'var(--text)';
                          const bg =
                            acc >= 98
                              ? 'rgba(0,255,157,.12)'
                              : acc >= 90
                                ? 'rgba(255,194,53,.12)'
                                : 'rgba(255,92,92,.12)';
                          const border =
                            acc >= 98
                              ? 'rgba(0,255,157,.4)'
                              : acc >= 90
                                ? 'var(--accent2)'
                                : 'rgba(255,92,92,.4)';
                          return (
                            <span
                              className="px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap"
                              title={`${s.item_match ?? 0} sesuai dari ${s.item_counted ?? 0} item dihitung (total ${s.item_total ?? 0} item)`}
                              style={{ background: bg, border: `1px solid ${border}`, color }}
                            >
                              {acc.toFixed(1)}%
                            </span>
                          );
                        })()}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] whitespace-nowrap uppercase"
                        style={{ color: 'var(--dim)' }}
                        title={s.notes ?? undefined}
                      >
                        {getCleanNotes(s.notes) || '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {s.created_by ? (
                          <span
                            className="text-[11px] font-semibold"
                            style={{ color: 'var(--text)' }}
                          >
                            {userProfiles[s.created_by] || s.created_by.slice(0, 8) + '...'}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--dim)' }}>—</span>
                        )}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {format(new Date(s.created_at), 'd MMM yyyy HH:mm', {
                          locale: id,
                        })}
                      </td>
                      <td
                        className="px-3 py-2 font-sans text-[11px] whitespace-nowrap"
                        style={{ color: 'var(--dim)' }}
                      >
                        {s.closed_at
                          ? format(new Date(s.closed_at), 'd MMM yyyy HH:mm', {
                              locale: id,
                            })
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <button
                          onClick={() => setActive(s)}
                          className="px-2 py-1 rounded text-[11px] transition-all"
                          style={{
                            border: '1px solid var(--accent2)',
                            color: 'var(--dim)',
                          }}
                        >
                          {s.status === 'open' ? 'Lanjut' : <Eye size={12} aria-hidden />}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
