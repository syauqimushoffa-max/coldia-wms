'use client';
export const dynamic = 'force-dynamic';
import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import { useChamber } from '@/context/ChamberContext';
import type { Location } from '@/types';
import LoadingState from '@/components/LoadingState';

interface UserRow {
  id: string;
  email: string;
  full_name: string | null;
  role: 'superadmin' | 'admin' | 'supervisor' | 'operator';
  location_id: string | null;
  location_ids: string[];
  location_name: string | null;
  status: 'active' | 'suspended';
  created_at: string;
}

const ROLE_LABEL: Record<string, string> = {
  superadmin: 'Superadmin',
  admin: 'Admin',
  supervisor: 'Supervisor',
  operator: 'Operator',
};

const ROLE_BADGE_STYLE: Record<string, { background: string; color: string }> = {
  superadmin: { background: 'rgba(0,255,157,.12)', color: 'var(--accent)' },
  admin: { background: 'rgba(255,194,53,.12)', color: 'var(--accent2)' },
  supervisor: { background: 'rgba(168,85,247,.12)', color: 'var(--accent3)' },
  operator: { background: 'rgb(var(--accent-rgb) / .12)', color: 'var(--accent3)' },
};

const emptyForm = {
  full_name: '',
  email: '',
  role: 'operator' as UserRow['role'],
  location_ids: [] as string[],
  status: 'active' as UserRow['status'],
  password: '',
};

function parseErr(err: unknown): string {
  const msg = (err as any)?.message ?? String(err);
  try {
    const parsed = JSON.parse(msg);
    return parsed?.error || msg;
  } catch {
    return msg;
  }
}

export default function UsersPage() {
  const { data: session } = useSession();
  const { canAccess, loading: chamberLoading } = useChamber();
  const myId = (session?.user as any)?.id;

  const [users, setUsers] = useState<UserRow[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');

  const [modal, setModal] = useState<{ mode: 'add' | 'edit'; user: UserRow | null } | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [usersData, locData] = await Promise.all([
        apiGet<UserRow[]>('/api/users'),
        apiGet<Location[]>('/api/locations'),
      ]);
      setUsers(usersData || []);
      setLocations(locData || []);
    } catch (err) {
      alert('❌ Gagal memuat data user: ' + parseErr(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filtered = users.filter((u) => {
    const q = search.toLowerCase();
    return (
      u.email.toLowerCase().includes(q) ||
      (u.full_name || '').toLowerCase().includes(q) ||
      ROLE_LABEL[u.role].toLowerCase().includes(q)
    );
  });

  function openAdd() {
    setForm(emptyForm);
    setModal({ mode: 'add', user: null });
  }

  function openEdit(u: UserRow) {
    setForm({
      full_name: u.full_name || '',
      email: u.email,
      role: u.role,
      location_ids: u.location_ids || (u.location_id ? [u.location_id] : []),
      status: u.status,
      password: '',
    });
    setModal({ mode: 'edit', user: u });
  }

  async function handleSave() {
    if (!modal) return;
    if (!form.full_name.trim()) return alert('Nama wajib diisi');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return alert('Email tidak valid');
    if (modal.mode === 'add' && form.password.length < 6)
      return alert('Password minimal 6 karakter');
    if (modal.mode === 'edit' && form.password && form.password.length < 6)
      return alert('Password baru minimal 6 karakter (kosongkan jika tidak ingin mengubah)');

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        full_name: form.full_name.trim(),
        email: form.email.trim().toLowerCase(),
        role: form.role,
        location_ids: form.location_ids,
      };
      if (form.password) payload.password = form.password;

      if (modal.mode === 'add') {
        await apiPost('/api/users', payload);
        alert('✅ User berhasil dibuat');
      } else {
        payload.id = modal.user!.id;
        payload.status = form.status;
        await apiPatch('/api/users', payload);
        alert('✅ User berhasil diperbarui');
      }
      setModal(null);
      await loadData();
    } catch (err) {
      alert('❌ Gagal menyimpan user: ' + parseErr(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(u: UserRow) {
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    if (
      !confirm(
        nextStatus === 'suspended'
          ? `Nonaktifkan akun ${u.email}? User tidak akan bisa login, tapi seluruh riwayat data tetap aman.`
          : `Aktifkan kembali akun ${u.email}?`,
      )
    )
      return;
    try {
      await apiPatch('/api/users', { id: u.id, status: nextStatus });
      await loadData();
    } catch (err) {
      alert('❌ Gagal mengubah status: ' + parseErr(err));
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiDelete('/api/users', { id: deleteTarget.id });
      alert('✅ User berhasil dihapus permanen');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      alert('❌ Gagal menghapus user: ' + parseErr(err));
    } finally {
      setSaving(false);
    }
  }

  if (chamberLoading) return <LoadingState />;

  if (!canAccess('admin'))
    return (
      <div className="p-8 text-center" style={{ color: 'var(--dim)' }}>
        <div className="text-2xl mb-2">🚫</div>
        <div className="font-semibold">Akses ditolak</div>
        <div className="text-xs mt-1">Halaman ini hanya untuk superadmin.</div>
      </div>
    );

  return (
    <div>
      <div className="mb-4 flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1
            className="font-cond font-black text-xl tracking-widest uppercase"
            style={{ color: 'var(--accent)' }}
          >
            Manajemen User
          </h1>
        </div>
        <button
          onClick={openAdd}
          className="px-4 py-2 rounded-md text-sm font-semibold"
          style={{
            background: 'rgb(var(--accent-rgb) / .08)',
            border: '1px solid var(--accent)',
            color: 'var(--accent)',
          }}
        >
          + Tambah User
        </button>
      </div>

      <div className="mb-4">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari email, nama, atau role..."
          className="form-input w-full sm:w-80"
        />
      </div>

      <div
        className="rounded-lg overflow-hidden mb-4"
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
          Daftar User {loading ? '· memuat...' : `· ${filtered.length}`}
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
                {['Email', 'Nama', 'Role', 'Lokasi', 'Status', 'created at', 'Aksi'].map((h) => (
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
              {filtered.map((u) => (
                <tr key={u.id} style={{ borderBottom: '1px solid rgba(13,48,85,.4)' }}>
                  <td className="px-3 py-2 font-semibold text-[12px]">{u.email}</td>
                  <td className="px-3 py-2 font-semibold">{u.full_name || '—'}</td>
                  <td className="px-3 py-2">
                    <span
                      className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                      style={ROLE_BADGE_STYLE[u.role]}
                    >
                      {ROLE_LABEL[u.role]}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    {(u.location_ids?.length
                      ? u.location_ids.map(
                          (id) => locations.find((l) => l.id === id)?.name || id,
                        )
                      : [u.location_name || 'Semua Lokasi']
                    ).join(', ')}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className="px-1.5 py-0.5 rounded text-[11px] font-bold"
                      style={{
                        background:
                          u.status === 'active' ? 'rgba(0,255,157,.12)' : 'rgba(255,92,53,.12)',
                        color: u.status === 'active' ? 'var(--accent2)' : 'var(--accent3)',
                      }}
                    >
                      {u.status === 'active' ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td
                    className="px-3 py-2 whitespace-nowrap text-[11px]"
                    style={{ color: 'var(--dim)' }}
                  >
                    created at: {u.created_at ? new Date(u.created_at).toLocaleString() : '—'}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <div className="flex gap-2 flex-wrap">
                      <button
                        onClick={() => openEdit(u)}
                        className="px-2 py-1 rounded text-[11px] font-semibold"
                        style={{ border: '1px solid var(--border)', color: 'var(--accent)' }}
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => toggleStatus(u)}
                        disabled={u.id === myId}
                        className="px-2 py-1 rounded text-[11px] font-semibold"
                        style={{
                          border: '1px solid var(--border)',
                          color: 'var(--accent2)',
                          opacity: u.id === myId ? 0.4 : 1,
                        }}
                      >
                        {u.status === 'active' ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                      <button
                        onClick={() => setDeleteTarget(u)}
                        disabled={u.id === myId}
                        className="px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap"
                        style={{
                          border: '1px solid var(--accent7)',
                          color: 'var(--accent7)',
                          opacity: u.id === myId ? 0.4 : 1,
                        }}
                      >
                        Delete Account
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && !loading && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center" style={{ color: 'var(--dim)' }}>
                    Tidak ada user
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Tambah/Edit */}
      {modal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,.7)' }}
        >
          <div
            className="rounded-xl p-6 w-full max-w-md"
            style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
          >
            <h2
              className="font-bold text-base mb-4 tracking-widest uppercase"
              style={{ color: 'var(--accent)' }}
            >
              {modal.mode === 'add' ? 'Tambah User Baru' : 'Edit User'}
            </h2>
            <div className="space-y-3">
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Nama Lengkap *
                </label>
                <input
                  value={form.full_name}
                  onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
                  className="form-input w-full"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Email *
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  className="form-input w-full"
                />
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Role *
                </label>
                <select
                  value={form.role}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, role: e.target.value as UserRow['role'] }))
                  }
                  className="form-input w-full"
                >
                  <option value="operator">Operator</option>
                  <option value="supervisor">Supervisor</option>
                  <option value="admin">Admin</option>
                  <option value="superadmin">Superadmin</option>
                </select>
              </div>
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  Lokasi
                </label>
                <div
                  className="rounded-md p-2 max-h-32 overflow-y-auto flex flex-wrap gap-2"
                  style={{ border: '1px solid var(--border)' }}
                >
                  {locations.length === 0 && (
                    <span className="text-xs" style={{ color: 'var(--dim)' }}>
                      Belum ada lokasi
                    </span>
                  )}
                  {locations.map((l) => {
                    const checked = form.location_ids.includes(l.id);
                    return (
                      <label
                        key={l.id}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-xs cursor-pointer"
                        style={{
                          background: checked ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
                          border: `1px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                          color: checked ? 'var(--accent)' : 'var(--dim)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              location_ids: e.target.checked
                                ? [...f.location_ids, l.id]
                                : f.location_ids.filter((id) => id !== l.id),
                            }))
                          }
                        />
                        {l.name}
                      </label>
                    );
                  })}
                </div>
                {form.location_ids.length === 0 && (
                  <p className="text-[11px] mt-1" style={{ color: 'var(--dim)' }}>
                    Kosongkan = akses semua lokasi
                  </p>
                )}
              </div>
              {modal.mode === 'edit' && (
                <div>
                  <label
                    className="block text-[11px] uppercase tracking-widest mb-1"
                    style={{ color: 'var(--dim)' }}
                  >
                    Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as UserRow['status'] }))
                    }
                    className="form-input w-full"
                  >
                    <option value="active">Aktif</option>
                    <option value="suspended">Nonaktif</option>
                  </select>
                </div>
              )}
              <div>
                <label
                  className="block text-[11px] uppercase tracking-widest mb-1"
                  style={{ color: 'var(--dim)' }}
                >
                  {modal.mode === 'add'
                    ? 'Password *'
                    : 'Password Baru (kosongkan jika tidak diubah)'}
                </label>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="Minimal 6 karakter"
                  className="form-input w-full"
                />
              </div>
            </div>
            <div className="flex gap-2 pt-4 flex-wrap">
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-4 py-2 rounded-md text-sm font-semibold"
                style={{
                  background: 'rgba(0,255,157,.08)',
                  border: '1px solid var(--accent2)',
                  color: 'var(--accent2)',
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? 'Menyimpan...' : '✓ Simpan'}
              </button>
              <button
                onClick={() => setModal(null)}
                disabled={saving}
                className="px-4 py-2 rounded-md text-sm"
                style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal konfirmasi hapus permanen */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,.7)' }}
        >
          <div
            className="rounded-xl p-6 w-full max-w-md"
            style={{ background: 'var(--panel)', border: '1px solid var(--accent3)' }}
          >
            <h2 className="font-bold text-base mb-3" style={{ color: 'var(--accent3)' }}>
              ⚠️ Hapus Permanen: {deleteTarget.email}
            </h2>
            <div className="text-xs space-y-2 mb-4" style={{ color: 'var(--dim)' }}>
              <p>Tindakan ini tidak dapat dibatalkan. Yang akan terjadi:</p>
              <ul className="list-disc pl-4 space-y-1">
                <li>Akun login user ini akan dihapus permanen.</li>
                <li>
                  Riwayat transaksi, DO, opname, dan transfer yang pernah dibuat/divalidasi user ini{' '}
                  <b>tidak akan terhapus</b> — hanya kolom &quot;dibuat/divalidasi oleh&quot; pada
                  riwayat tersebut akan menjadi kosong.
                </li>
              </ul>
              <p>
                Jika hanya ingin memblokir akses login tanpa efek ini, gunakan tombol{' '}
                <b>Nonaktifkan</b> saja (bisa diaktifkan kembali kapan pun).
              </p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={handleDelete}
                disabled={saving}
                className="px-4 py-2 rounded-md text-sm font-semibold"
                style={{
                  background: 'rgba(255,92,53,.08)',
                  border: '1px solid var(--accent3)',
                  color: 'var(--accent3)',
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={saving}
                className="px-4 py-2 rounded-md text-sm"
                style={{ border: '1px solid var(--border)', color: 'var(--dim)' }}
              >
                Batal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
