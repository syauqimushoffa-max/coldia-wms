'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import type { Location, LocationOwner, Owner } from '@/types';
import { resolveOwnerColor } from '@/lib/ownerColor';

// Pengaturan Pemilik Barang PER LOKASI (khusus superadmin) — ada di
// Admin — Setup Chamber. Master pemilik tetap satu (kode unik), tapi tiap
// lokasi punya daftar pemilik sendiri + satu pemilik default. Form inbound,
// DO, opname, dan pindah gudang hanya menawarkan pemilik milik lokasi aktif.
export default function OwnersPanel({ locations }: { locations: Location[] }) {
  const [selLocId, setSelLocId] = useState('');
  const [links, setLinks] = useState<LocationOwner[]>([]);
  const [allOwners, setAllOwners] = useState<Owner[]>([]);
  const [pickOwnerId, setPickOwnerId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [newColor, setNewColor] = useState(''); // '' = warna otomatis
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Warna yang sedang dipilih (belum disimpan), per owner id.
  const [colorDraft, setColorDraft] = useState<Record<string, string>>({});

  // Pilih lokasi pertama otomatis begitu daftar lokasi tersedia.
  useEffect(() => {
    if (!selLocId && locations.length > 0) setSelLocId(locations[0].id);
  }, [locations, selLocId]);

  const load = useCallback(async () => {
    try {
      const [ownerRows, linkRows] = await Promise.all([
        apiGet<Owner[]>('/api/owners'),
        apiGet<LocationOwner[]>('/api/location-owners'),
      ]);
      setAllOwners(ownerRows || []);
      setLinks(linkRows || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat pemilik');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const locLinks = useMemo(
    () => links.filter((l) => l.location_id === selLocId),
    [links, selLocId],
  );
  const linkedIds = useMemo(() => new Set(locLinks.map((l) => l.owner_id)), [locLinks]);
  const available = useMemo(
    () => allOwners.filter((o) => o.is_active && !linkedIds.has(o.id)),
    [allOwners, linkedIds],
  );
  const locCodesByOwner = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const l of links) {
      const code = locations.find((x) => x.id === l.location_id)?.code;
      if (!code) continue;
      m.set(l.owner_id, [...(m.get(l.owner_id) || []), code]);
    }
    return m;
  }, [links, locations]);

  async function run(fn: () => Promise<unknown>, fallbackMsg: string) {
    setError('');
    setSaving(true);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallbackMsg);
    } finally {
      setSaving(false);
    }
  }

  const attach = () =>
    run(async () => {
      if (!pickOwnerId) throw new Error('Pilih pemilik yang akan dipasang');
      await apiPost('/api/location-owners', { location_id: selLocId, owner_id: pickOwnerId });
      setPickOwnerId('');
    }, 'Gagal memasang pemilik');

  const detach = (l: LocationOwner) =>
    run(
      () => apiDelete('/api/location-owners', { location_id: l.location_id, owner_id: l.owner_id }),
      'Gagal melepas pemilik',
    );

  const makeDefault = (l: LocationOwner) =>
    run(
      () =>
        apiPatch('/api/location-owners', {
          location_id: l.location_id,
          owner_id: l.owner_id,
          is_default: true,
        }),
      'Gagal mengubah default',
    );

  const addNew = (e: React.FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await apiPost('/api/owners', {
        code,
        name,
        location_id: selLocId,
        ...(newColor ? { color: newColor } : {}),
      });
      setCode('');
      setName('');
      setNewColor('');
    }, 'Gagal menyimpan pemilik');
  };

  const toggleActive = (o: Owner) =>
    run(
      () => apiPatch('/api/owners', { id: o.id, is_active: !o.is_active }),
      'Gagal mengubah status pemilik',
    );

  const saveColor = (o: Owner, color: string | null) =>
    run(async () => {
      await apiPatch('/api/owners', { id: o.id, color });
      setColorDraft((d) => {
        const { [o.id]: _drop, ...rest } = d;
        return rest;
      });
    }, 'Gagal menyimpan warna');

  // Pemilih warna pemilik (dipakai di tabel lokasi dan master). Warna berlaku global.
  const renderColorCell = (ownerId: string, ownerCode: string, savedColor?: string | null) => {
    const owner = allOwners.find((x) => x.id === ownerId);
    const saved = resolveOwnerColor(ownerCode, savedColor);
    const draft = colorDraft[ownerId] ?? saved;
    const dirty = draft.toLowerCase() !== saved;
    return (
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          value={draft}
          disabled={saving || !owner}
          onChange={(e) => setColorDraft((d) => ({ ...d, [ownerId]: e.target.value }))}
          title="Pilih warna pemilik"
          style={{ width: 28, height: 22, padding: 0, background: 'none' }}
        />
        {dirty && owner && (
          <button
            type="button"
            disabled={saving}
            onClick={() => saveColor(owner, draft)}
            className="px-2 py-0.5 rounded text-[11px]"
            style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
          >
            Simpan
          </button>
        )}
        {!dirty && savedColor && owner && (
          <button
            type="button"
            disabled={saving}
            onClick={() => saveColor(owner, null)}
            className="px-2 py-0.5 rounded text-[11px]"
            style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
            title="Kembali ke warna otomatis"
          >
            Otomatis
          </button>
        )}
      </div>
    );
  };

  const selLoc = locations.find((l) => l.id === selLocId);

  return (
    <div
      className="rounded-lg overflow-hidden mb-4"
      style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
    >
      <div
        className="px-4 py-2.5 text-xs font-bold tracking-widest uppercase"
        style={{
          background: 'var(--header)',
          borderBottom: '1px solid var(--border)',
          color: 'var(--text2)',
        }}
      >
        Pemilik Barang per Lokasi
      </div>
      <div className="p-4 space-y-3">
        <p className="text-xs" style={{ color: 'var(--dim)' }}>
          Tiap lokasi punya daftar pemilik sendiri. Hanya pemilik yang terpasang di lokasi yang
          muncul di form barang masuk, DO, opname, dan pindah gudang lokasi itu. Pemilik yang masih
          punya stok/DO aktif di sebuah lokasi tidak bisa dilepas dari lokasi tersebut. Warna
          pemilik (untuk membedakan stok di Inventory) bisa diatur di kolom Warna dan berlaku di
          semua lokasi.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="text-[11px] uppercase tracking-widest font-semibold"
            style={{ color: 'var(--dim)' }}
          >
            Lokasi
          </label>
          <select
            value={selLocId}
            onChange={(e) => {
              setSelLocId(e.target.value);
              setPickOwnerId('');
              setError('');
            }}
            className="form-input text-xs"
            style={{ minWidth: '220px' }}
          >
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code} — {l.name}
              </option>
            ))}
          </select>
        </div>

        <table className="w-full text-xs">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text2)' }}>
              <th className="text-left px-2 py-1.5">Kode</th>
              <th className="text-left px-2 py-1.5">Nama</th>
              <th className="text-left px-2 py-1.5">Warna</th>
              <th className="text-left px-2 py-1.5">Default lokasi</th>
              <th className="px-2 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {locLinks.length === 0 && (
              <tr>
                <td colSpan={5} className="px-2 py-3" style={{ color: 'var(--dim)' }}>
                  Belum ada pemilik di {selLoc?.name || 'lokasi ini'}. Barang masuk di lokasi ini
                  akan ditolak sampai ada pemilik yang dipasang.
                </td>
              </tr>
            )}
            {locLinks.map((l) => (
              <tr key={l.owner_id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                <td className="px-2 py-1.5 font-bold" style={{ color: 'var(--accent)' }}>
                  <span
                    aria-hidden
                    className="inline-block rounded-full mr-1.5 align-middle"
                    style={{
                      width: 9,
                      height: 9,
                      background: resolveOwnerColor(l.owner_code, l.owner_color),
                    }}
                  />
                  {l.owner_code}
                </td>
                <td
                  className="px-2 py-1.5"
                  style={{ color: l.owner_is_active ? 'var(--text)' : 'var(--dim)' }}
                >
                  {l.owner_name}
                  {!l.owner_is_active ? ' (nonaktif)' : ''}
                </td>
                <td className="px-2 py-1.5">
                  {renderColorCell(l.owner_id, l.owner_code, l.owner_color)}
                </td>
                <td className="px-2 py-1.5">
                  {l.is_default ? (
                    <span style={{ color: 'var(--accent2)' }}>● Default</span>
                  ) : (
                    <button
                      type="button"
                      disabled={saving || !l.owner_is_active}
                      onClick={() => makeDefault(l)}
                      className="px-2 py-0.5 rounded text-[11px]"
                      style={{ border: '1px solid var(--border)', color: 'var(--text2)' }}
                    >
                      Jadikan default
                    </button>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => detach(l)}
                    className="px-2 py-0.5 rounded text-[11px]"
                    style={{ border: '1px solid var(--border)', color: '#ef4444' }}
                  >
                    Lepas dari lokasi
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Pasang pemilik yang sudah ada di master */}
        <div className="flex flex-wrap gap-2 items-end">
          <select
            value={pickOwnerId}
            onChange={(e) => setPickOwnerId(e.target.value)}
            className="form-input text-xs"
            style={{ minWidth: '260px' }}
          >
            <option value="">Pilih pemilik yang sudah ada…</option>
            {available.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} — {o.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={saving || !pickOwnerId || !selLocId}
            onClick={attach}
            className="px-3 py-1.5 rounded text-xs font-semibold"
            style={{ border: '1px solid var(--accent)', color: 'var(--accent)' }}
          >
            + Pasang ke {selLoc?.code || 'lokasi'}
          </button>
        </div>

        {/* Buat pemilik baru sekaligus pasang di lokasi terpilih */}
        <form onSubmit={addNew} className="flex flex-wrap gap-2 items-end">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Kode baru (mis. ABC)"
            required
            maxLength={12}
            className="form-input text-xs"
            style={{ width: '150px' }}
          />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nama perusahaan"
            required
            className="form-input text-xs"
            style={{ width: '260px' }}
          />
          <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--dim)' }}>
            Warna
            <input
              type="color"
              value={newColor || resolveOwnerColor(code, null)}
              onChange={(e) => setNewColor(e.target.value)}
              title="Warna pemilik (kosongkan = otomatis)"
              style={{ width: 28, height: 22, padding: 0, background: 'none' }}
            />
            {newColor && (
              <button
                type="button"
                onClick={() => setNewColor('')}
                className="px-2 py-0.5 rounded text-[11px]"
                style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
              >
                Otomatis
              </button>
            )}
          </label>
          <button
            type="submit"
            disabled={saving || !selLocId}
            className="px-3 py-1.5 rounded text-xs font-semibold"
            style={{ border: '1px solid var(--accent2)', color: 'var(--accent2)' }}
          >
            {saving ? 'Menyimpan…' : `+ Pemilik Baru di ${selLoc?.code || 'lokasi'}`}
          </button>
        </form>

        {error && (
          <p className="text-xs" style={{ color: '#ef4444' }}>
            {error}
          </p>
        )}

        {/* Master semua pemilik — status aktif berlaku untuk semua lokasi */}
        <details className="pt-2">
          <summary className="text-xs cursor-pointer" style={{ color: 'var(--text2)' }}>
            Master semua pemilik ({allOwners.length})
          </summary>
          <table className="w-full text-xs mt-2">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text2)' }}>
                <th className="text-left px-2 py-1.5">Kode</th>
                <th className="text-left px-2 py-1.5">Nama</th>
                <th className="text-left px-2 py-1.5">Warna</th>
                <th className="text-left px-2 py-1.5">Terpasang di</th>
                <th className="text-left px-2 py-1.5">Status</th>
                <th className="px-2 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {allOwners.map((o) => (
                <tr key={o.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                  <td className="px-2 py-1.5 font-bold" style={{ color: 'var(--accent)' }}>
                    {o.code}
                  </td>
                  <td className="px-2 py-1.5" style={{ color: 'var(--text)' }}>
                    {o.name}
                    {o.is_default ? ' (default global)' : ''}
                  </td>
                  <td className="px-2 py-1.5">{renderColorCell(o.id, o.code, o.color)}</td>
                  <td className="px-2 py-1.5" style={{ color: 'var(--dim)' }}>
                    {(locCodesByOwner.get(o.id) || []).join(', ') || '—'}
                  </td>
                  <td
                    className="px-2 py-1.5"
                    style={{ color: o.is_active ? 'inherit' : 'var(--dim)' }}
                  >
                    {o.is_active ? 'Aktif' : 'Nonaktif'}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    {!o.is_default && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => toggleActive(o)}
                        className="px-2 py-0.5 rounded text-[11px]"
                        style={{ border: '1px solid var(--border)', color: 'var(--text2)' }}
                      >
                        {o.is_active ? 'Nonaktifkan (semua lokasi)' : 'Aktifkan'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </div>
  );
}
