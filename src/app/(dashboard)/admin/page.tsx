'use client';
export const dynamic = 'force-dynamic';

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import type { Location, Chamber, ChamberLayoutConfig } from '@/types';
import { generateAllAddresses } from '@/lib/addressUtils';
import { useChamber } from '@/context/ChamberContext';
import LoadingState from '@/components/LoadingState';
import OwnersPanel from '@/components/OwnersPanel';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Power,
  Settings,
  Trash,
  Trash2,
  Zap,
} from 'lucide-react';

type AdminTab = 'chamber' | 'lokasi' | 'pemilik' | 'log';

export default function AdminPage() {
  const { data: session } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = (searchParams.get('tab') as AdminTab) || 'chamber';
  const { canAccess, loading: chamberLoading } = useChamber();

  const [locations, setLocations] = useState<Location[]>([]);
  const [chambers, setChambers] = useState<Chamber[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [selLocId, setSelLocId] = useState('');
  const [selChamId, setSelChamId] = useState('');
  const [slotCounts, setSlotCounts] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  // State untuk config layout
  const [editingChamId, setEditingChamId] = useState<string | null>(null);
  const [cfgType, setCfgType] = useState<ChamberLayoutConfig['type']>('legacy');
  const [cfgJson, setCfgJson] = useState('');
  const [cfgError, setCfgError] = useState('');
  const [locPrefix, setLocPrefix] = useState('');
  const [corridorEditingChamId, setCorridorEditingChamId] = useState<string | null>(null);
  const [corridorError, setCorridorError] = useState('');
  // ── Quick Setup: layout cepat (format + jumlah rak/tingkat/baris) ──
  const [quickRackCount, setQuickRackCount] = useState('4');
  const [quickLevels, setQuickLevels] = useState('6');
  const [quickRows, setQuickRows] = useState('10');
  const [quickSetupBusy, setQuickSetupBusy] = useState(false);
  // ── Koridor list editor ──
  const [corridorFrom, setCorridorFrom] = useState('');
  const [corridorTo, setCorridorTo] = useState('');
  const [corridorSaving, setCorridorSaving] = useState(false);
  // rack_number unik yang benar-benar ada di slot chamber ini — sumber yang
  // sama dengan yang digambar peta gudang. Dimuat saat editor koridor dibuka.
  const [corridorRacks, setCorridorRacks] = useState<number[]>([]);
  const [corridorRacksLoading, setCorridorRacksLoading] = useState(false);
  // Palet lantai koridor: jumlah slot zone='corridor:<a>-<b>' per koridor.
  const [corridorFloorCounts, setCorridorFloorCounts] = useState<Record<string, number>>({});
  const [corridorFloorDrafts, setCorridorFloorDrafts] = useState<Record<string, string>>({});
  const [corridorFloorBusy, setCorridorFloorBusy] = useState<Record<string, boolean>>({});

  // State untuk form Tambah Lokasi
  const [showAddLoc, setShowAddLoc] = useState(false);
  const [newLocForm, setNewLocForm] = useState({ code: '', name: '' });

  // State untuk form Tambah Chamber
  const [showAddCham, setShowAddCham] = useState(false);
  const [newChamForm, setNewChamForm] = useState({
    location_id: '',
    code: '',
    name: '',
    temp_range: '',
  });

  const loadData = useCallback(async () => {
    const [locData, chamData] = await Promise.all([
      apiGet('/api/locations'),
      apiGet('/api/chambers', { with_location: true }),
    ]);
    setLocations(locData || []);
    setChambers(chamData || []);

    const usersData = await apiGet('/api/profiles', { with_location: true });
    setUsers(usersData || []);

    const countsData = await apiGet('/api/pallet-slots/counts');
    setSlotCounts(countsData || {});
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredChambers = selLocId ? chambers.filter((c) => c.location_id === selLocId) : chambers;
  const visibleChambers = selChamId
    ? filteredChambers.filter((c) => c.id === selChamId)
    : filteredChambers;

  function addLog(msg: string) {
    setLog((prev) => [`[${new Date().toLocaleTimeString('id-ID')}] ${msg}`, ...prev]);
  }

  // === Fungsi Tambah Lokasi & Chamber ===
  async function handleAddLocation(e: React.FormEvent) {
    e.preventDefault();
    const code = newLocForm.code.trim();
    const name = newLocForm.name.trim();
    if (!code || !name) {
      addLog('❌ Kode dan nama lokasi wajib diisi');
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/locations', { code, name });
      addLog(`✅ Lokasi baru berhasil ditambahkan: ${name}`);
      setShowAddLoc(false);
      setNewLocForm({ code: '', name: '' });
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal tambah lokasi: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddChamber(e: React.FormEvent) {
    e.preventDefault();
    const code = newChamForm.code.trim();
    if (!newChamForm.location_id || !code) {
      addLog('❌ Lokasi dan kode chamber wajib diisi');
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/chambers', { ...newChamForm, code });
      addLog(`✅ Chamber baru berhasil ditambahkan: ${code}`);
      setShowAddCham(false);
      setNewChamForm({ location_id: '', code: '', name: '', temp_range: '' });
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal tambah chamber: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleChamberActive(cham: Chamber) {
    setSaving(true);
    try {
      await apiPatch('/api/chambers', { id: cham.id, is_active: !cham.is_active });
      addLog(
        cham.is_active
          ? `⛔ Chamber ${cham.code} dinonaktifkan`
          : `✅ Chamber ${cham.code} diaktifkan`,
      );
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal mengubah status chamber: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteChamber(cham: Chamber) {
    const count = slotCounts[cham.id] || 0;
    const warn =
      count > 0
        ? `Chamber ${cham.code} punya ${count} slot. Jika ada yang masih terisi barang, penghapusan akan ditolak otomatis oleh sistem.`
        : `Hapus chamber ${cham.code}? Aksi ini tidak bisa dibatalkan.`;
    if (!confirm(warn)) return;

    setSaving(true);
    try {
      await apiDelete('/api/chambers', { id: cham.id });
      addLog(`🗑️ Chamber ${cham.code} berhasil dihapus`);
      if (editingChamId === cham.id) setEditingChamId(null);
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal hapus chamber: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteLocation(loc: Location) {
    const chamberCount = chambers.filter((c) => c.location_id === loc.id).length;
    if (chamberCount > 0) {
      addLog(
        `❌ Tidak bisa hapus lokasi ${loc.name}: masih punya ${chamberCount} chamber. Hapus chamber-nya dulu.`,
      );
      return;
    }
    if (!confirm(`Hapus lokasi ${loc.name}? Aksi ini tidak bisa dibatalkan.`)) return;

    setSaving(true);
    try {
      await apiDelete('/api/locations', { id: loc.id });
      addLog(`🗑️ Lokasi ${loc.name} berhasil dihapus`);
      if (selLocId === loc.id) setSelLocId('');
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal hapus lokasi: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  // === Fungsi Config & Generator ===
  function getDefaultConfig(type: ChamberLayoutConfig['type']): ChamberLayoutConfig {
    switch (type) {
      case 'legacy':
        return {
          type,
          levels: 6,
          subs: ['A', 'B', 'C', 'D'],
          racks: [
            { id: 1, plongs: 10 },
            { id: 2, plongs: 10 },
            { id: 3, plongs: 10 },
            { id: 4, plongs: 11 },
          ],
        };
      case 'jombang':
        return {
          type,
          levels: 2,
          racks: [
            { id: 'A', rows: 4 },
            { id: 'B', rows: 4 },
            { id: 'C', rows: 4 },
            { id: 'D', rows: 3 },
          ],
        };
      case 'bali':
        return {
          type,
          levels: 3,
          racks: [
            { id: 'A', rows: 15 },
            { id: 'B', rows: 15 },
            { id: 'C', rows: 10 },
          ],
        };
      case 'bandung':
        return {
          type,
          levels: 2,
          racks: [
            { id: 'A', rows: 4 },
            { id: 'B', rows: 4 },
            { id: 'C', rows: 4 },
            { id: 'D', rows: 3 },
          ],
        };
      default:
        return { type: 'legacy', racks: [], levels: 1 };
    }
  }

  function startEdit(cham: Chamber) {
    setEditingChamId(cham.id);
    const cfg = cham.layout_config as ChamberLayoutConfig | null;
    const cfgType = cfg?.type || 'legacy';
    setCfgType(cfgType);
    setLocPrefix(cham.location_prefix || '');
    setCfgJson(JSON.stringify(cfg ?? getDefaultConfig(cfgType), null, 2));
    setCfgError('');
    const rackCount = cfg?.racks?.length ?? (cfgType === 'legacy' ? 4 : 4);
    const levels = cfg?.levels ?? (cfgType === 'legacy' ? 6 : 2);
    const rows =
      cfg?.racks?.[0] && (cfg.racks[0] as any).plongs
        ? (cfg.racks[0] as any).plongs
        : cfg?.racks?.[0] && (cfg.racks[0] as any).rows
          ? (cfg.racks[0] as any).rows
          : 10;
    setQuickRackCount(String(rackCount));
    setQuickLevels(String(levels));
    setQuickRows(String(rows));
  }

  function onCfgTypeChange(t: ChamberLayoutConfig['type']) {
    setCfgType(t);
    const def = getDefaultConfig(t);
    setCfgJson(JSON.stringify(def, null, 2));
    setCfgError('');
    setQuickRackCount(String((def as any).racks?.length ?? 4));
    setQuickLevels(String((def as any).levels ?? 2));
    setQuickRows(
      String(
        (def as any).racks?.[0]?.plongs ??
          (def as any).racks?.[0]?.rows ??
          10,
      ),
    );
  }

  function buildQuickConfig(): ChamberLayoutConfig {
    const nRacks = Math.max(1, Math.min(26, parseInt(quickRackCount) || 1));
    const levels = Math.max(1, Math.min(12, parseInt(quickLevels) || 1));
    const rows = Math.max(1, Math.min(999, parseInt(quickRows) || 10));
    if (cfgType === 'legacy') {
      return {
        type: 'legacy',
        levels,
        subs: ['A', 'B', 'C', 'D'],
        racks: Array.from({ length: nRacks }, (_, i) => ({ id: i + 1, plongs: rows })),
      };
    }
    return {
      type: cfgType,
      levels,
      racks: Array.from({ length: nRacks }, (_, i) => ({
        id: String.fromCharCode(65 + i),
        rows,
      })),
    };
  }

  async function applyQuickSetup() {
    if (!editingChamId) return;
    const cham = chambers.find((c) => c.id === editingChamId);
    if (!cham) return;
    const nRacks = Math.max(1, Math.min(26, parseInt(quickRackCount) || 1));
    const levels = Math.max(1, Math.min(12, parseInt(quickLevels) || 1));
    const rows = Math.max(1, Math.min(999, parseInt(quickRows) || 10));
    if (!confirm(
      `Terapkan layout cepat untuk ${cham.code}?\n\n` +
      `Format: ${cfgType === 'legacy' ? 'Legacy (CODE.rak.plong.subLevel)' : 'Umum/Bertingkat (PREFIX.CODE.rak+tingkat.Bbaris)'}\n` +
      `Rak: ${nRacks} · Tingkat: ${levels} · Baris/Plong: ${rows}\n\n` +
      `Ini akan menulis ulang layout_config dan generate slot yang belum ada. Slot yang sudah ada TIDAK akan dihapus.`,
    )) return;
    setQuickSetupBusy(true);
    try {
      const cfg = buildQuickConfig();
      await apiPatch('/api/chambers', {
        id: editingChamId,
        layout_config: cfg,
        address_format: cfg.type,
        location_prefix: locPrefix?.trim() || null,
      });
      setCfgJson(JSON.stringify(cfg, null, 2));
      setCfgError('');
      addLog(
        `✅ Layout cepat diterapkan: ${cfg.type} — ${nRacks} rak × ${levels} tingkat × ${rows} baris`,
      );
      await loadData();
      await generateSlots(editingChamId, cfg, { skipExistingPrompt: true });
    } catch (e: any) {
      addLog(`❌ Gagal menerapkan layout cepat: ${e?.message || e}`);
    } finally {
      setQuickSetupBusy(false);
    }
  }

  function normalizePairs(raw: any): Array<[string, string]> {
    if (!Array.isArray(raw)) return [];
    const out: Array<[string, string]> = [];
    for (const p of raw) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const a = String(p[0]).trim();
      const b = String(p[1]).trim();
      if (a && b && a !== b) out.push([a, b]);
    }
    return out;
  }

  function pairKey(a: string, b: string) {
    return `${a}-${b}`;
  }

  async function loadCorridorFloorCounts(chamberId: string) {
    try {
      const counts = await apiGet('/api/chambers/corridor-slots', { chamber_id: chamberId });
      setCorridorFloorCounts(counts && typeof counts === 'object' ? counts : {});
    } catch {
      setCorridorFloorCounts({});
    }
  }

  async function generateCorridorFloorSlots(from: string, to: string) {
    const key = pairKey(from, to);
    const cham = chambers.find((c) => c.id === corridorEditingChamId);
    const draft = parseInt(corridorFloorDrafts[key] ?? '', 10);
    const existing = corridorFloorCounts[key] ?? 0;
    const count = Number.isInteger(draft) && draft > 0 ? draft : existing > 0 ? existing : 10;
    if (count > 500) return;
    setCorridorFloorBusy((b) => ({ ...b, [key]: true }));
    try {
      const res = await apiPost('/api/chambers/corridor-slots', {
        chamber_id: corridorEditingChamId,
        pair: key,
        count,
      });
      addLog(
        `✅ Slot lantai koridor ${rackLabel(cham, from)} – ${rackLabel(cham, to)}: ` +
          `${res?.created ?? 0} dibuat (${res?.existing ?? 0} sudah ada)`,
      );
      await loadCorridorFloorCounts(corridorEditingChamId!);
      await loadData();
    } catch (err: any) {
      setCorridorError('Gagal membuat slot lantai: ' + (err?.message || String(err)));
    } finally {
      setCorridorFloorBusy((b) => ({ ...b, [key]: false }));
    }
  }

  async function startCorridorEdit(cham: Chamber) {
    setCorridorEditingChamId(cham.id);
    setCorridorFrom('');
    setCorridorTo('');
    setCorridorError('');
    setCorridorFloorDrafts({});
    setCorridorFloorCounts({});
    // Muat rack_number unik untuk dropdown (sumber sama dengan peta gudang)
    setCorridorRacks([]);
    setCorridorRacksLoading(true);
    try {
      const rows = await apiGet('/api/pallet-slots', {
        chamber_id: cham.id,
        distinct: 'rack_number',
      });
      const nums = (Array.isArray(rows) ? rows : [])
        .map((r: any) => Number(r?.rack_number))
        .filter((n: number) => !isNaN(n));
      setCorridorRacks(nums);
    } catch {
      setCorridorRacks([]);
    } finally {
      setCorridorRacksLoading(false);
    }
    await loadCorridorFloorCounts(cham.id);
  }

  // Format alamat menentukan cara label rak ditampilkan (legacy angka,
  // format lain huruf — sama seperti getRackLabel di peta gudang).
  function isLegacyChamber(cham: Chamber | undefined): boolean {
    const t =
      (cham?.layout_config as ChamberLayoutConfig | null | undefined)?.type ??
      cham?.address_format ??
      'legacy';
    return t === 'legacy';
  }

  function rackNumberLabel(cham: Chamber | undefined, n: number): string {
    if (n === 0) return 'Rak FL (Floor)';
    if (isLegacyChamber(cham)) return `Rak ${n}`;
    const ch = String.fromCharCode(64 + n);
    return /^[A-Za-z]$/.test(ch) && n >= 1 && n <= 26 ? `Rak ${ch}` : `Rak ${n}`;
  }

  function getRackOptions(cham: Chamber | undefined): Array<{ value: string; label: string }> {
    return corridorRacks.map((n) => ({
      value: String(n),
      label: rackNumberLabel(cham, n),
    }));
  }

  function rackLabel(cham: Chamber | undefined, value: string | number): string {
    const n = Number(value);
    if (!isNaN(n)) return rackNumberLabel(cham, n);
    return `Rak ${value}`;
  }

  async function addCorridorPair() {
    const from = corridorFrom.trim();
    const to = corridorTo.trim();
    if (!from || !to) {
      setCorridorError('Pilih 2 rak yang berbeda.');
      return;
    }
    const cham = chambers.find((c) => c.id === corridorEditingChamId);
    const existing = normalizePairs(cham?.corridor_config);
    const key = (a: string, b: string) => `${[a, b].sort().join('|')}`;
    if (existing.some(([a, b]) => key(a, b) === key(from, to))) {
      setCorridorError(`Koridor ${from}–${to} sudah ada.`);
      return;
    }
    setCorridorSaving(true);
    try {
      await apiPatch('/api/chambers', {
        id: corridorEditingChamId,
        corridor_config: [...existing, [from, to]],
      });
      addLog(`✅ Koridor ${rackLabel(cham, from)} – ${rackLabel(cham, to)} ditambahkan di ${cham?.code || ''}`);
      setCorridorFrom('');
      setCorridorTo('');
      await loadData();
    } catch (err: any) {
      setCorridorError('Gagal simpan: ' + (err?.message || String(err)));
    } finally {
      setCorridorSaving(false);
    }
  }

  async function removeCorridorPair(pair: [string, string]) {
    const cham = chambers.find((c) => c.id === corridorEditingChamId);
    const existing = normalizePairs(cham?.corridor_config);
    const next = existing.filter(([a, b]) => !(a === pair[0] && b === pair[1]));
    setCorridorSaving(true);
    try {
      await apiPatch('/api/chambers', {
        id: corridorEditingChamId,
        corridor_config: next,
      });
      addLog(
        `🗑️ Koridor ${rackLabel(cham, pair[0])} – ${rackLabel(cham, pair[1])} dihapus dari ${cham?.code || ''}`,
      );
      await loadData();
    } catch (err: any) {
      setCorridorError('Gagal hapus: ' + (err?.message || String(err)));
    } finally {
      setCorridorSaving(false);
    }
  }

  async function saveConfig() {
    if (!editingChamId) return;
    let parsed: ChamberLayoutConfig;
    try {
      parsed = JSON.parse(cfgJson);
    } catch {
      setCfgError('JSON tidak valid');
      return;
    }
    delete (parsed as ChamberLayoutConfig & { corridors?: unknown }).corridors;
    setSaving(true);
    try {
      await apiPatch('/api/chambers', {
        id: editingChamId,
        layout_config: parsed,
        address_format: parsed.type,
        location_prefix: locPrefix || null,
      });
      addLog('✅ Config chamber berhasil disimpan');
      setEditingChamId(null);
      await loadData();
    } catch (err: any) {
      setCfgError('Gagal simpan: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  function parseSlotComponents(address: string, type: string): Record<string, any> {
    switch (type) {
      case 'legacy': {
        const parts = address.split('.');
        const rackPart = parts[1];
        const isFloor = rackPart?.toUpperCase() === 'FL';
        const sub = parts[3]?.[0] || 'A';
        const levelStr = parts[3]?.slice(1) || '1';
        const levelRaw = parseInt(levelStr);
        const level = isNaN(levelRaw) ? 1 : Math.max(1, levelRaw);
        return {
          rack_id: null,
          rack_number: isFloor ? 0 : parseInt(rackPart || '1'),
          plong: parseInt(parts[2] || '1'),
          level,
          sub,
        };
      }
      case 'jombang': {
        const parts = address.split('.');
        const rackLevelPart = parts[2];
        const match = rackLevelPart?.match(/^([A-Za-z]+)(\d*)$/);
        const rackLetters = match?.[1] || 'A';
        const levelStr = match?.[2] || '0';
        const levelRaw = parseInt(levelStr);
        const level = isNaN(levelRaw) ? 1 : Math.max(1, levelRaw);

        const isFloor = rackLetters.toUpperCase().startsWith('FL');
        const rowPart = parts[3];
        const row = parseInt(rowPart?.replace(/\D/g, '') || '1');

        return {
          rack_id: null,
          rack_number: isFloor ? 0 : rackLetters.toUpperCase().charCodeAt(0) - 64,
          plong: row,
          level,
          sub: 'A',
        };
      }
      case 'bali': {
        const parts = address.split('.');
        const rackLevelPart = parts[1];
        const match = rackLevelPart?.match(/^([A-Za-z]+)(\d*)$/);
        const rackLetters = match?.[1] || 'A';
        const levelStr = match?.[2] || '0';
        const levelRaw = parseInt(levelStr);
        const level = isNaN(levelRaw) ? 1 : Math.max(1, levelRaw);

        const isFloor = rackLetters.toUpperCase().startsWith('FL');
        const rowPart = parts[2];
        const row = parseInt(rowPart?.replace(/\D/g, '') || '1');

        return {
          rack_id: null,
          rack_number: isFloor ? 0 : rackLetters.toUpperCase().charCodeAt(0) - 64,
          plong: row,
          level,
          sub: 'A',
        };
      }
      case 'bandung': {
        const parts = address.split('.');
        // CODE.<rak><sisi>.<level 2-digit>.B<baris> — mis. BDG.CA.01.B9
        const rackMatch = (parts[1] || '').match(/^([A-Za-z]+)/);
        const rackLetters = rackMatch?.[1] || 'A';
        const levelRaw = parseInt((parts[2] || '').replace(/\D/g, ''), 10);

        const isFloor = rackLetters.toUpperCase().startsWith('FL');
        const rowPart = parts[3];
        const row = parseInt(rowPart?.replace(/\D/g, '') || '1');

        return {
          rack_id: null,
          rack_number: isFloor ? 0 : rackLetters.toUpperCase().charCodeAt(0) - 64,
          plong: row,
          level: isNaN(levelRaw) ? 1 : Math.max(1, levelRaw),
          sub: 'A',
        };
      }
      default:
        return { rack_id: null, rack_number: 1, plong: 1, level: 1, sub: 'A' };
    }
  }

  async function generateSlots(
    chamberId: string,
    cfgOverride?: ChamberLayoutConfig,
    opts?: { skipExistingPrompt?: boolean },
  ) {
    const cham = chambers.find((c) => c.id === chamberId);
    if (!cham) return;
    const effectiveCfg = cfgOverride ?? cham.layout_config;
    if (!effectiveCfg) {
      alert('Setup layout_config dulu sebelum generate slot.');
      return;
    }

    const existing = slotCounts[chamberId] || 0;
    if (existing > 0 && !opts?.skipExistingPrompt) {
      if (!confirm(`Chamber ini sudah punya ${existing} slot. Duplikat akan dilewati. Lanjutkan?`))
        return;
    }

    setSaving(true);
    addLog(`⏳ Generating alamat untuk ${cham.name || cham.code}...`);

    try {
      const addresses = generateAllAddresses({ ...cham, layout_config: effectiveCfg });
      addLog(`📋 Total alamat: ${addresses.length}`);

      if (addresses.length === 0) {
        addLog('❌ Tidak ada alamat yang di-generate. Periksa layout_config.');
        setSaving(false);
        return;
      }

      const existingSlots = await apiGet('/api/pallet-slots', {
        chamber_id: chamberId,
      });
      const existingAddresses = new Set((existingSlots || []).map((s: any) => s.address));
      const toInsert = addresses.filter((addr) => !existingAddresses.has(addr));

      addLog(`🔍 ${toInsert.length} slot baru (${addresses.length - toInsert.length} sudah ada)`);

      if (toInsert.length === 0) {
        addLog('✅ Semua slot sudah ada, tidak ada yang perlu ditambah.');
        setSaving(false);
        return;
      }

      const BATCH = 100;
      let inserted = 0;
      const userId = (session?.user as any)?.id;

      for (let i = 0; i < toInsert.length; i += BATCH) {
        const batch = toInsert.slice(i, i + BATCH).map((address) => ({
          chamber_id: chamberId,
          address,
          is_occupied: false,
          item_count: 0,
          total_qty: 0,
          ...parseSlotComponents(address, effectiveCfg.type),
        }));

        await apiPost('/api/pallet-slots', batch);
        inserted += batch.length;
        addLog(`✅ Inserted ${inserted}/${toInsert.length}...`);
      }

      await apiPost('/api/chamber-setup-logs', {
        chamber_id: chamberId,
        action: 'generate_slots',
        slots_count: inserted,
        created_by: userId,
      });

      addLog(`🎉 Selesai! ${inserted} slot berhasil di-generate.`);
      await loadData();
    } catch (err: any) {
      addLog(`❌ Error: ${err?.message || String(err)}`);
    } finally {
      setSaving(false);
    }
  }

  async function deleteEmptySlots(chamberId: string) {
    const cham = chambers.find((c) => c.id === chamberId);
    if (
      !confirm(
        `Hapus semua slot KOSONG di ${cham?.name || cham?.code}? Slot terisi tidak akan terhapus.`,
      )
    )
      return;
    setSaving(true);
    try {
      await apiDelete('/api/pallet-slots/empty', { chamber_id: chamberId });
      addLog(`🗑️ Slot kosong dihapus dari ${cham?.name || cham?.code}`);
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal hapus: ' + (err?.message || String(err)));
    } finally {
      setSaving(false);
    }
  }

  async function updateUserAccess(userId: string, role: string, locationId: string | null) {
    try {
      await apiPatch('/api/profiles', {
        id: userId,
        role,
        location_id: locationId || null,
      });
      addLog('✅ Akses user berhasil diupdate');
      await loadData();
    } catch (err: any) {
      addLog('❌ Gagal update user: ' + (err?.message || String(err)));
    }
  }

  function previewAddresses(): string[] {
    if (!editingChamId) return [];
    try {
      const cfg = JSON.parse(cfgJson) as ChamberLayoutConfig;
      const cham = chambers.find((c) => c.id === editingChamId);
      const fakeChamber: Chamber = {
        id: editingChamId,
        location_id: '',
        code: cham?.code || 'C1',
        name: null,
        temp_range: null,
        address_format: cfg.type,
        location_prefix: locPrefix,
        layout_config: cfg,
        corridor_config: null,
        created_at: '',
        is_active: true,
      };
      return generateAllAddresses(fakeChamber).slice(0, 20);
    } catch {
      return [];
    }
  }

  const previewList = editingChamId ? previewAddresses() : [];

  if (chamberLoading) return <LoadingState />;

  if (!canAccess('admin'))
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">🚫</div>
        <div className="font-semibold">Akses ditolak</div>
        <div className="text-xs mt-1">Halaman ini hanya untuk superadmin.</div>
      </div>
    );

  const tabs: { key: AdminTab; label: string }[] = [
    { key: 'chamber', label: 'Chamber' },
    { key: 'lokasi', label: 'Lokasi' },
    { key: 'pemilik', label: 'Pemilik Barang' },
    { key: 'log', label: `Log (${log.length})` },
  ];

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div className="mb-2">
        <h1 className="text-3xl font-black tracking-tight mb-1">Setup Chamber</h1>
        <p style={{ color: 'var(--dim)' }}>
          Kelola lokasi, chamber, layout alamat, koridor, dan pemilik barang
        </p>
      </div>

      {/* Tab bar */}
      <div
        className="flex gap-1 flex-wrap p-1 rounded-lg w-fit"
        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
      >
        {tabs.map((t) => {
          const active = activeTab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => router.push(`/admin?tab=${t.key}`)}
              aria-pressed={active}
              className="px-3 py-1.5 rounded-md text-xs font-semibold transition-all"
              style={{
                background: active ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
                color: active ? 'var(--accent)' : 'var(--dim)',
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ── TAB: CHAMBER ─────────────────────────────────────────────── */}
      {activeTab === 'chamber' && (
        <>
      {/* Panel Form Tambah Chamber */}
      {showAddCham && (
        <div
          className="p-4 mb-4 rounded-lg"
          style={{
            background: 'var(--panel)',
            border: '1px dashed var(--accent2)',
          }}
        >
          <h3 className="text-xs font-bold uppercase mb-3" style={{ color: 'var(--accent2)' }}>
            Tambah Chamber Baru
          </h3>
          <form
            onSubmit={handleAddChamber}
            className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 items-end"
          >
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Lokasi *
              </label>
              <select
                required
                value={newChamForm.location_id}
                onChange={(e) => setNewChamForm({ ...newChamForm, location_id: e.target.value })}
                className="form-input w-full"
              >
                <option value="">Pilih Lokasi</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Kode Chamber *
              </label>
              <input
                required
                value={newChamForm.code}
                onChange={(e) =>
                  setNewChamForm({ ...newChamForm, code: e.target.value.toUpperCase() })
                }
                placeholder="Misal: C1"
                className="form-input w-full font-sans"
              />
              {newChamForm.location_id &&
                newChamForm.code.trim() &&
                chambers.some(
                  (c) =>
                    c.location_id === newChamForm.location_id &&
                    c.code.toUpperCase() === newChamForm.code.trim().toUpperCase(),
                ) && (
                  <div className="mt-1 text-[11px]" style={{ color: 'var(--accent3)' }}>
                    <AlertTriangle size={12} /> Kode ini sudah dipakai di lokasi tersebut
                  </div>
                )}
            </div>
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Nama Chamber
              </label>
              <input
                value={newChamForm.name}
                onChange={(e) => setNewChamForm({ ...newChamForm, name: e.target.value })}
                placeholder="Opsional"
                className="form-input w-full"
              />
            </div>
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Range Suhu
              </label>
              <input
                value={newChamForm.temp_range}
                onChange={(e) => setNewChamForm({ ...newChamForm, temp_range: e.target.value })}
                placeholder="Misal: -18 s/d -22 C"
                className="form-input w-full"
              />
            </div>
            <div>
              <button
                type="submit"
                disabled={saving}
                className="w-full px-3 py-2 rounded font-semibold text-xs"
                style={{
                  background: 'var(--accent2)',
                  color: 'var(--panel)',
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? 'Menyimpan...' : 'Simpan Chamber'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Tabel chamber (header + filter + isi) */}
      <div
        className="rounded-lg overflow-hidden mb-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-2"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Daftar Chamber
          </span>
          <button
            onClick={() => setShowAddCham((v) => !v)}
            className="px-3 py-1.5 rounded-md text-xs font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .08)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            + Tambah Chamber
          </button>
        </div>
        <div className="px-4 py-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Filter Lokasi
            </label>
            <select
              value={selLocId}
              onChange={(e) => {
                setSelLocId(e.target.value);
                setSelChamId('');
              }}
              className="form-input w-full"
            >
              <option value="">Semua Lokasi</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
              style={{ color: 'var(--dim)' }}
            >
              Filter Chamber
            </label>
            <select
              value={selChamId}
              onChange={(e) => setSelChamId(e.target.value)}
              className="form-input w-full"
            >
              <option value="">Semua Chamber</option>
              {filteredChambers.map((c) => (
                <option key={c.id} value={c.id}>
                  {(c as any).location_name} — {c.code} {c.name ? `(${c.name})` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr
                style={{
                  background: 'var(--header)',
                  borderBottom: '2px solid var(--border)',
                }}
              >
                {['Lokasi', 'Chamber', 'Format', 'Prefix', 'Slot', 'Status', 'Aksi'].map((h) => (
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
              {visibleChambers.map((cham) => {
                const count = slotCounts[cham.id] || 0;
                const hasConfig = !!cham.layout_config;
                return (
                  <tr key={cham.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                    <td className="px-3 py-2 font-semibold">
                      {(cham as any).location_name || '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-sans font-bold" style={{ color: 'var(--accent)' }}>
                        {cham.code}
                      </span>
                      {cham.name && (
                        <span className="ml-1 text-[11px]" style={{ color: 'var(--dim)' }}>
                          {cham.name}
                        </span>
                      )}
                      {!cham.is_active && (
                        <span className="ml-1 text-[11px]" style={{ color: 'var(--accent3)' }}>
                          (nonaktif)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {hasConfig ? (
                        <span
                          className="px-1.5 py-0.5 rounded font-sans text-[11px] font-bold"
                          style={{
                            background: 'rgb(var(--accent-rgb) / .1)',
                            border: '1px solid rgb(var(--accent-rgb) / .3)',
                            color: 'var(--accent)',
                          }}
                        >
                          {cham.layout_config?.type}
                        </span>
                      ) : (
                        <span className="text-[11px]" style={{ color: 'var(--accent3)' }}>
                          <AlertTriangle size={12} /> Belum dikonfigurasi
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-sans text-[11px]" style={{ color: 'var(--dim)' }}>
                      {cham.location_prefix || '—'}
                    </td>
                    <td
                      className="px-3 py-2 font-sans font-bold"
                      style={{
                        color: count > 0 ? 'var(--accent2)' : 'var(--dim)',
                      }}
                    >
                      {count}
                    </td>
                    <td className="px-3 py-2">
                      {count === 0 && hasConfig ? (
                        <span className="text-[11px]" style={{ color: 'var(--warn)' }}>
                          <AlertTriangle size={12} /> Slot belum di-generate
                        </span>
                      ) : count > 0 ? (
                        <span className="text-[11px]" style={{ color: 'var(--accent2)' }}>
                          <CheckCircle2 size={12} /> Siap
                        </span>
                      ) : (
                        <span className="text-[11px]" style={{ color: 'var(--dim)' }}>
                          —
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1.5 flex-wrap">
                        <button
                          onClick={() => startEdit(cham)}
                          className="px-2 py-1 rounded text-[11px] font-semibold"
                          style={{
                            background: 'rgb(var(--accent-rgb) / .08)',
                            border: '1px solid rgb(var(--accent-rgb) / .3)',
                            color: 'var(--accent)',
                          }}
                        >
                          <Settings size={13} /> Config
                        </button>
                        <button
                          onClick={() => startCorridorEdit(cham)}
                          className="px-2 py-1 rounded text-[11px] font-semibold"
                          style={{
                            background: 'rgba(255,194,53,.08)',
                            border: '1px solid var(--warn)',
                            color: 'var(--warn)',
                          }}
                        >
                          <ArrowLeftRight size={13} /> Koridor
                        </button>
                        {hasConfig && (
                          <button
                            onClick={() => generateSlots(cham.id)}
                            disabled={saving}
                            className="px-2 py-1 rounded text-[11px] font-semibold"
                            style={{
                              background: 'rgba(0,255,157,.08)',
                              border: '1px solid var(--accent2)',
                              color: 'var(--accent2)',
                              opacity: saving ? 0.6 : 1,
                            }}
                          >
                            <Zap size={13} /> Generate
                          </button>
                        )}
                        {count > 0 && (
                          <button
                            onClick={() => deleteEmptySlots(cham.id)}
                            disabled={saving}
                            className="px-2 py-1 rounded text-[11px] font-semibold"
                            style={{
                              background: 'rgba(255,92,53,.08)',
                              border: '1px solid var(--accent3)',
                              color: 'var(--accent3)',
                              opacity: saving ? 0.6 : 1,
                            }}
                          >
                            <Trash2 size={13} /> Bersih
                          </button>
                        )}
                        <button
                          onClick={() => handleToggleChamberActive(cham)}
                          disabled={saving}
                          title={cham.is_active ? 'Nonaktifkan chamber ini' : 'Aktifkan chamber ini'}
                          className="px-2 py-1 rounded text-[11px] font-semibold"
                          style={{
                            background: cham.is_active ? 'rgba(255,194,53,.08)' : 'rgba(0,255,157,.08)',
                            border: `1px solid ${cham.is_active ? 'var(--warn)' : 'var(--accent2)'}`,
                            color: cham.is_active ? 'var(--warn)' : 'var(--accent2)',
                            opacity: saving ? 0.6 : 1,
                          }}
                        >
                          {cham.is_active ? (
                            <>
                              <Power size={13} /> Nonaktifkan
                            </>
                          ) : (
                            <>
                              <CheckCircle2 size={13} /> Aktifkan
                            </>
                          )}
                        </button>
                        <button
                          onClick={() => handleDeleteChamber(cham)}
                          disabled={saving}
                          title="Hapus chamber ini"
                          className="px-2 py-1 rounded text-[11px] font-semibold"
                          style={{
                            background: 'rgba(255,92,53,.14)',
                            border: '1px solid var(--accent3)',
                            color: 'var(--accent3)',
                            opacity: saving ? 0.6 : 1,
                          }}
                        >
                          <Trash size={13} /> Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {corridorEditingChamId &&
        (() => {
          const cham = chambers.find((c) => c.id === corridorEditingChamId);
          return (
            <div
              className="rounded-lg overflow-hidden mb-4"
              style={{ background: 'var(--panel)', border: '1px solid var(--warn)' }}
            >
              <div
                className="px-4 py-2.5 flex items-center justify-between"
                style={{ background: 'var(--header)', borderBottom: '1px solid var(--border)' }}
              >
                <span
                  className="text-xs font-bold tracking-widest uppercase"
                  style={{ color: 'var(--warn)' }}
                >
                  <ArrowLeftRight size={13} /> Pengaturan Koridor — {(cham as any)?.location_name} {cham?.code}
                </span>
                <button
                  onClick={() => setCorridorEditingChamId(null)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--dim)',
                    cursor: 'pointer',
                  }}
                >
                  ✕
                </button>
              </div>
              <div className="p-4 space-y-4">
                {/* Daftar koridor saat ini */}
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-2"
                    style={{ color: 'var(--dim)' }}
                  >
                    Koridor Terpasang
                    {normalizePairs(cham?.corridor_config).length > 0 && (
                      <span className="ml-2 font-mono normal-case" style={{ color: 'var(--accent)' }}>
                        {normalizePairs(cham?.corridor_config).length} koridor
                      </span>
                    )}
                  </label>
                  {normalizePairs(cham?.corridor_config).length === 0 ? (
                    <div
                      className="text-[12px] px-3 py-3 rounded-md"
                      style={{
                        background: 'rgba(255,194,53,.05)',
                        border: '1px dashed rgba(255,194,53,.3)',
                        color: 'var(--dim)',
                      }}
                    >
                      Belum ada koridor untuk chamber ini. Tambah lewat form di bawah.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {normalizePairs(cham?.corridor_config).map(([from, to]) => (
                        <span
                          key={`${from}|${to}`}
                          className="inline-flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-full text-xs font-bold"
                          style={{
                            background: 'rgba(255,194,53,.12)',
                            border: '1px solid rgba(255,194,53,.4)',
                            color: 'var(--warn)',
                          }}
                        >
                          {rackLabel(cham, from)} <ArrowLeftRight size={12} className="inline" /> {rackLabel(cham, to)}
                          <button
                            onClick={() => removeCorridorPair([from, to])}
                            disabled={corridorSaving}
                            aria-label={`Hapus koridor ${from}-${to}`}
                            className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] transition-all hover:bg-red-500/20"
                            style={{ background: 'rgba(0,0,0,.15)', color: 'var(--accent3)' }}
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Palet lantai per koridor */}
                {normalizePairs(cham?.corridor_config).length > 0 && (
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-2"
                      style={{ color: 'var(--dim)' }}
                    >
                      Palet Lantai per Koridor
                    </label>
                    <div className="space-y-2">
                      {normalizePairs(cham?.corridor_config).map(([from, to]) => {
                        const key = pairKey(from, to);
                        const current = corridorFloorCounts[key] ?? 0;
                        const busy = !!corridorFloorBusy[key];
                        return (
                          <div
                            key={key}
                            className="flex items-center gap-2 flex-wrap rounded-md px-3 py-2"
                            style={{
                              background: 'rgb(var(--accent-rgb) / .05)',
                              border: '1px solid var(--border)',
                            }}
                          >
                            <span className="text-xs font-semibold min-w-[120px]">
                              Koridor {rackLabel(cham, from)} – {rackLabel(cham, to)}
                            </span>
                            <span
                              className="text-[11px] font-mono"
                              style={{ color: current > 0 ? 'var(--accent)' : 'var(--dim)' }}
                            >
                              {current} posisi
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              aria-label={`Posisi lantai koridor ${from}-${to}`}
                              className="form-input w-16 text-center"
                              value={corridorFloorDrafts[key] ?? String(current || 10)}
                              onChange={(e) =>
                                setCorridorFloorDrafts((d) => ({ ...d, [key]: e.target.value }))
                              }
                            />
                            <button
                              onClick={() => generateCorridorFloorSlots(from, to)}
                              disabled={busy}
                              className="px-3 py-1.5 rounded-md text-[11px] font-bold transition-all"
                              style={{
                                background: busy ? 'transparent' : 'rgb(var(--accent-rgb) / .15)',
                                border: '1px solid var(--accent2)',
                                color: 'var(--accent2)',
                                opacity: busy ? 0.5 : 1,
                              }}
                            >
                              {busy ? 'Membuat…' : current > 0 ? 'Refill Slot' : 'Buat Slot Lantai'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-[10px]" style={{ color: 'var(--dim)' }}>
                      Palet lantai digambar di strip KORIDOR pada peta gudang dan dihitung sebagai
                      lantai. Generate hanya mengisi posisi yang kurang — tidak membuat ulang yang
                      ada, tidak pernah menghapus.
                    </p>
                  </div>
                )}

                {/* Form tambah koridor */}
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: 'rgba(255,194,53,.05)',
                    border: '1px solid rgba(255,194,53,.25)',
                  }}
                >
                  <div
                    className="text-[11px] uppercase tracking-widest font-bold mb-2"
                    style={{ color: 'var(--warn)' }}
                  >
                    + Tambah Koridor
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2 items-end">
                    <div>
                      <label
                        className="block text-[10px] uppercase tracking-widest mb-1 font-semibold"
                        style={{ color: 'var(--dim)' }}
                      >
                        Rak Dari
                      </label>
                      <select
                        value={corridorFrom}
                        onChange={(e) => {
                          setCorridorFrom(e.target.value);
                          setCorridorError('');
                        }}
                        className="form-input w-full"
                        disabled={corridorSaving || corridorRacksLoading || getRackOptions(cham).length === 0}
                      >
                        <option value="">Pilih rak…</option>
                        {getRackOptions(cham).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="text-lg font-black text-center" style={{ color: 'var(--dim)' }}><ArrowLeftRight size={16} /></div>
                    <div>
                      <label
                        className="block text-[10px] uppercase tracking-widest mb-1 font-semibold"
                        style={{ color: 'var(--dim)' }}
                      >
                        Rak Sampai
                      </label>
                      <select
                        value={corridorTo}
                        onChange={(e) => {
                          setCorridorTo(e.target.value);
                          setCorridorError('');
                        }}
                        className="form-input w-full"
                        disabled={corridorSaving || corridorRacksLoading || getRackOptions(cham).length === 0}
                      >
                        <option value="">Pilih rak…</option>
                        {getRackOptions(cham).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      onClick={addCorridorPair}
                      disabled={corridorSaving || !corridorFrom || !corridorTo || corridorFrom === corridorTo}
                      className="px-4 py-2 rounded-md text-xs font-bold transition-all"
                      style={{
                        background:
                          corridorSaving || !corridorFrom || !corridorTo || corridorFrom === corridorTo
                            ? 'transparent'
                            : 'rgba(255,194,53,.2)',
                        border: '1px solid var(--warn)',
                        color: 'var(--warn)',
                        opacity:
                          corridorSaving || !corridorFrom || !corridorTo || corridorFrom === corridorTo
                            ? 0.4
                            : 1,
                      }}
                    >
                      {corridorSaving ? 'Menyimpan…' : 'Tambah'}
                    </button>
                  </div>
                  {corridorRacksLoading && (
                    <div className="mt-2 text-[11px]" style={{ color: 'var(--dim)' }}>
                      Memuat daftar rak…
                    </div>
                  )}
                  {!corridorRacksLoading && getRackOptions(cham).length === 0 && (
                    <div
                      className="mt-2 text-[11px]"
                      style={{ color: 'var(--warn)' }}
                    >
                      <AlertTriangle size={12} /> Belum ada slot di chamber ini. Terapkan <Zap size={12} /> Setup Cepat di panel Config
                      (atau tombol generate di tabel chamber) supaya daftar rak muncul.
                    </div>
                  )}
                  {corridorError && (
                    <div className="mt-2 text-[11px]" style={{ color: 'var(--accent3)' }}>
                      <AlertTriangle size={12} /> {corridorError}
                    </div>
                  )}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--dim)' }}>
                  Koridor digambar di peta gudang sebagai strip pemisah antar rak. Perubahan
                  langsung tersimpan — tidak perlu tombol simpan.
                </div>
              </div>
            </div>
          );
        })()}
      {/* Editor config */}
      {editingChamId &&
        (() => {
          const cham = chambers.find((c) => c.id === editingChamId);
          return (
            <div
              className="rounded-lg overflow-hidden mb-4"
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--border)',
              }}
            >
              <div
                className="px-4 py-2.5 flex items-center justify-between"
                style={{
                  background: 'var(--header)',
                  borderBottom: '1px solid var(--border)',
                }}
              >
                <span
                  className="text-xs font-bold tracking-widest uppercase"
                  style={{ color: 'var(--accent)' }}
                >
                  <Settings size={13} /> Config — {(cham as any)?.location_name} {cham?.code}
                </span>
                <button
                  onClick={() => setEditingChamId(null)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--dim)',
                    cursor: 'pointer',
                  }}
                >
                  ✕
                </button>
              </div>
              <div className="p-4 space-y-4">
                {/* Setup Cepat — layout otomatis dari format + jumlah rak/tingkat/baris */}
                <div
                  className="rounded-lg p-3"
                  style={{
                    background: 'rgb(var(--accent-rgb) / .06)',
                    border: '1px solid rgb(var(--accent-rgb) / .35)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                    <div
                      className="text-[11px] uppercase tracking-widest font-bold"
                      style={{ color: 'var(--accent2)' }}
                    >
                      <Zap size={13} /> Setup Cepat — Layout Otomatis
                    </div>
                    <button
                      type="button"
                      onClick={applyQuickSetup}
                      disabled={quickSetupBusy}
                      className="px-4 py-1.5 rounded-md text-[11px] font-bold uppercase tracking-wider transition-all"
                      style={{
                        background: quickSetupBusy ? 'transparent' : 'var(--accent2)',
                        color: quickSetupBusy ? 'var(--dim)' : 'var(--panel)',
                        border: '1px solid var(--accent2)',
                        opacity: quickSetupBusy ? 0.6 : 1,
                      }}
                    >
                      {quickSetupBusy ? 'Menerapkan…' : 'Terapkan & Generate Slot'}
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label
                        className="block text-[10px] uppercase tracking-widest mb-1 font-semibold"
                        style={{ color: 'var(--dim)' }}
                        htmlFor="quick-racks"
                      >
                        Jumlah Rak
                      </label>
                      <input
                        id="quick-racks"
                        type="number"
                        min={1}
                        max={26}
                        value={quickRackCount}
                        onChange={(e) => setQuickRackCount(e.target.value)}
                        className="form-input w-full"
                      />
                    </div>
                    <div>
                      <label
                        className="block text-[10px] uppercase tracking-widest mb-1 font-semibold"
                        style={{ color: 'var(--dim)' }}
                        htmlFor="quick-levels"
                      >
                        Jumlah Tingkat
                      </label>
                      <input
                        id="quick-levels"
                        type="number"
                        min={1}
                        max={12}
                        value={quickLevels}
                        onChange={(e) => setQuickLevels(e.target.value)}
                        className="form-input w-full"
                      />
                    </div>
                    <div>
                      <label
                        className="block text-[10px] uppercase tracking-widest mb-1 font-semibold"
                        style={{ color: 'var(--dim)' }}
                        htmlFor="quick-rows"
                      >
                        Baris / Plong per Rak
                      </label>
                      <input
                        id="quick-rows"
                        type="number"
                        min={1}
                        max={999}
                        value={quickRows}
                        onChange={(e) => setQuickRows(e.target.value)}
                        className="form-input w-full"
                      />
                    </div>
                  </div>
                  <p className="mt-2 text-[10px]" style={{ color: 'var(--dim)' }}>
                    Mengisi layout_config otomatis sesuai format yang dipilih di bawah (Legacy =
                    rak angka · plong · level · sub; lainnya = rak huruf · Bbaris). Slot yang
                    sudah ada tidak dihapus — duplikat dilewati.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                      style={{ color: 'var(--dim)' }}
                    >
                      Tipe Format Alamat
                    </label>
                    <select
                      value={cfgType}
                      onChange={(e) => onCfgTypeChange(e.target.value as any)}
                      className="form-input w-full"
                    >
                      <option value="legacy">Legacy (Boyolali) — C3.1.01.A1</option>
                      <option value="jombang">Jombang — FG.CS2.C3.B13</option>
                      <option value="bali">Bali — BL-CS1.C2.B5</option>
                      <option value="bandung">Bandung — BDG.C1.01.B9</option>
                    </select>
                  </div>
                  <div>
                    <label
                      className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                      style={{ color: 'var(--dim)' }}
                    >
                      Prefix Lokasi
                    </label>
                    <input
                      value={locPrefix}
                      onChange={(e) => setLocPrefix(e.target.value)}
                      placeholder="Contoh: FG, BL, BDG"
                      className="form-input w-full font-sans"
                    />
                  </div>
                </div>

                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Layout Config (JSON)
                  </label>
                  <textarea
                    value={cfgJson}
                    onChange={(e) => {
                      setCfgJson(e.target.value);
                      setCfgError('');
                    }}
                    className="form-input w-full font-sans text-xs"
                    rows={12}
                    style={{ resize: 'vertical', background: 'var(--cform)' }}
                  />
                  {cfgError && (
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--accent3)' }}>
                      <AlertTriangle size={12} /> {cfgError}
                    </div>
                  )}
                </div>

                {previewList.length > 0 && (
                  <div>
                    <div
                      className="text-[11px] uppercase tracking-widest font-semibold mb-2"
                      style={{ color: 'var(--dim)' }}
                    >
                      Preview 20 Alamat Pertama
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {previewList.map((addr) => (
                        <span
                          key={addr}
                          className="px-2 py-0.5 rounded font-sans text-[11px]"
                          style={{
                            background: 'rgb(var(--accent-rgb) / .06)',
                            border: '1px solid rgb(var(--accent-rgb) / .15)',
                            color: 'var(--accent)',
                          }}
                        >
                          {addr}
                        </span>
                      ))}
                      {(() => {
                        try {
                          const cfg = JSON.parse(cfgJson) as ChamberLayoutConfig;
                          const fakeChamber: Chamber = {
                            id: editingChamId,
                            location_id: '',
                            code: cham?.code || 'C1',
                            name: null,
                            temp_range: null,
                            address_format: cfg.type,
                            location_prefix: locPrefix,
                            layout_config: cfg,
                            corridor_config: null,
                            created_at: '',
                            is_active: true,
                          };
                          const total = generateAllAddresses(fakeChamber).length;
                          if (total > 20)
                            return (
                              <span
                                className="px-2 py-0.5 rounded text-[11px]"
                                style={{
                                  color: 'var(--dim)',
                                  border: '1px solid var(--border)',
                                }}
                              >
                                +{total - 20} lagi · total {total} slot
                              </span>
                            );
                        } catch {
                          return null;
                        }
                      })()}
                    </div>
                  </div>
                )}

                <div className="flex gap-2 pt-2 flex-wrap">
                  <button
                    onClick={saveConfig}
                    disabled={saving}
                    className="px-4 py-2 rounded-md text-sm font-semibold"
                    style={{
                      background: 'rgba(0,255,157,.08)',
                      border: '1px solid var(--accent2)',
                      color: 'var(--accent2)',
                      opacity: saving ? 0.6 : 1,
                    }}
                  >
                    {saving ? 'Menyimpan...' : '✓ Simpan Config'}
                  </button>
                  <button
                    onClick={async () => {
                      await saveConfig();
                      if (editingChamId) await generateSlots(editingChamId);
                    }}
                    disabled={saving}
                    className="px-4 py-2 rounded-md text-sm font-semibold"
                    style={{
                      background: 'rgb(var(--accent-rgb) / .08)',
                      border: '1px solid var(--accent)',
                      color: 'var(--accent)',
                      opacity: saving ? 0.6 : 1,
                    }}
                  >
                    ✓ Simpan & Generate Slot
                  </button>
                  <button
                    onClick={() => setEditingChamId(null)}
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
          );
        })()}
        </>
      )}

      {/* ── TAB: LOKASI ──────────────────────────────────────────────── */}
      {activeTab === 'lokasi' && (
        <>
      {/* Panel Form Tambah Lokasi */}
      {showAddLoc && (
        <div
          className="p-4 mb-4 rounded-lg"
          style={{
            background: 'var(--panel)',
            border: '1px dashed var(--accent)',
          }}
        >
          <h3 className="text-xs font-bold uppercase mb-3" style={{ color: 'var(--accent)' }}>
            Tambah Lokasi Baru
          </h3>
          <form
            onSubmit={handleAddLocation}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Kode Lokasi
              </label>
              <input
                required
                value={newLocForm.code}
                onChange={(e) =>
                  setNewLocForm({ ...newLocForm, code: e.target.value.toUpperCase() })
                }
                placeholder="Misal: SBY01"
                className="form-input w-full font-sans"
              />
            </div>
            <div>
              <label
                className="block text-[11px] uppercase tracking-widest font-semibold mb-1"
                style={{ color: 'var(--dim)' }}
              >
                Nama Lokasi
              </label>
              <input
                required
                value={newLocForm.name}
                onChange={(e) => setNewLocForm({ ...newLocForm, name: e.target.value })}
                placeholder="Misal: Surabaya Rungkut"
                className="form-input w-full"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving}
                className="w-full px-3 py-2 rounded font-semibold text-xs"
                style={{
                  background: 'var(--accent2)',
                  color: 'var(--panel)',
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? 'Menyimpan...' : 'Simpan Lokasi'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Daftar Lokasi (kelola + hapus) */}
      <div
        className="rounded-lg overflow-hidden mb-4"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-2"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Daftar Lokasi
          </span>
          <button
            onClick={() => setShowAddLoc((v) => !v)}
            className="px-3 py-1.5 rounded-md text-xs font-semibold"
            style={{
              background: 'rgb(var(--accent-rgb) / .08)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            + Tambah Lokasi
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr
                style={{
                  background: 'var(--header)',
                  borderBottom: '2px solid var(--border)',
                }}
              >
                {['Kode', 'Nama Lokasi', 'Jumlah Chamber', 'Aksi'].map((h) => (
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
              {locations.map((loc) => {
                const chamberCount = chambers.filter((c) => c.location_id === loc.id).length;
                return (
                  <tr key={loc.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                    <td
                      className="px-3 py-2 font-sans font-bold"
                      style={{ color: 'var(--accent)' }}
                    >
                      {loc.code}
                    </td>
                    <td className="px-3 py-2 font-semibold">{loc.name}</td>
                    <td
                      className="px-3 py-2 font-sans"
                      style={{ color: chamberCount > 0 ? 'var(--dim)' : 'var(--dim)' }}
                    >
                      {chamberCount}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => handleDeleteLocation(loc)}
                        disabled={saving || chamberCount > 0}
                        title={
                          chamberCount > 0
                            ? 'Hapus semua chamber di lokasi ini dulu'
                            : 'Hapus lokasi'
                        }
                        className="px-2 py-1 rounded text-[11px] font-semibold"
                        style={{
                          background: 'rgba(255,92,53,.08)',
                          border: '1px solid var(--accent3)',
                          color: 'var(--accent3)',
                          opacity: saving || chamberCount > 0 ? 0.4 : 1,
                        }}
                      >
                        <Trash2 size={13} /> Hapus
                      </button>
                    </td>
                  </tr>
                );
              })}
              {locations.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="p-4 text-center"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Belum ada lokasi.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* ── TAB: PEMILIK ─────────────────────────────────────────────── */}
      {activeTab === 'pemilik' && (
        <>
      {/* Pemilik Barang per Lokasi */}
      <OwnersPanel locations={locations} />
        </>
      )}

      {/* ── TAB: LOG ─────────────────────────────────────────────────── */}
      {activeTab === 'log' && (
        <>
      {/* Activity log */}
      <div
        className="rounded-lg overflow-hidden"
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
        }}
      >
        <div
          className="px-4 py-2.5 flex items-center justify-between"
          style={{
            background: 'var(--header)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span
            className="text-xs font-bold tracking-widest uppercase"
            style={{ color: 'var(--text2)' }}
          >
            Activity Log
          </span>
          {log.length > 0 && (
            <button
              onClick={() => setLog([])}
              className="text-[11px] px-2 py-1 rounded"
              style={{
                border: '1px solid var(--border)',
                color: 'var(--text2)',
              }}
            >
              Bersihkan
            </button>
          )}
        </div>
        {log.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--dim)' }}>
            Belum ada aktivitas pada sesi ini.
          </div>
        ) : (
          <div className="p-3 space-y-1 max-h-96 overflow-y-auto font-sans text-[11px]">
            {log.map((l, i) => (
              <div
                key={i}
                style={{
                  color: l.includes('❌')
                    ? 'var(--accent3)'
                    : l.includes('✅') || l.includes('🎉')
                      ? 'var(--accent2)'
                      : 'var(--dim)',
                }}
              >
                {l}
              </div>
            ))}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
