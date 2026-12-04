'use client';
export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiGet, apiPatch } from '@/lib/api';
import type { Profile } from '@/types';
import LoadingState from '@/components/LoadingState';
import PosterPenempatan from '@/components/poster/PosterPenempatan';
import AccentPicker from '@/components/AccentPicker';
import GlassCard from '@/components/GlassCard';
import { motion } from 'framer-motion';
import { DEFAULT_FONT, FONT_OPTIONS, applyUserFont, type FontCategory } from '@/lib/fonts';
import { applyGlassTheme, getStoredGlassTheme } from '@/lib/glassTheme';
import {
  applyFontColor,
  DEFAULT_FONT_COLOR,
  FONT_COLOR_OPTIONS,
  getStoredFontColor,
} from '@/lib/fontColor';
import {
  BG_CHANGE_EVENT,
  DEFAULT_BACKGROUND,
  applyBackground,
  getStoredBackground,
  normalizeBackground,
  type UserBackground,
} from '@/lib/background';

type SettingsTab = 'profil' | 'security' | 'theme' | 'support';

// ── Gaya panel Setting ────────────────────────────────────────────────
const PANEL_BASE: React.CSSProperties = {
  background: 'var(--panel)',
  borderColor: 'var(--border)',
};

const PANEL_GLASS: React.CSSProperties = {
  background: 'color-mix(in srgb, var(--panel) 55%, transparent)',
  borderColor: 'rgb(255 255 255 / 0.4)',
  WebkitBackdropFilter: 'blur(16px) saturate(160%)',
  backdropFilter: 'blur(16px) saturate(160%)',
};

export default function SettingsPage() {
  const { data: session } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = (searchParams.get('tab') as SettingsTab) || 'profil';

  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [glassTheme, setGlassTheme] = useState(false);

  useEffect(() => {
    setGlassTheme(getStoredGlassTheme());
  }, []);

  useEffect(() => {
    applyGlassTheme(glassTheme);
  }, [glassTheme]);

  const toggleGlassTheme = useCallback(async () => {
    const next = !glassTheme;
    setGlassTheme(next); // optimistik
    try {
      await apiPatch('/api/profiles', { glass_theme: next });
    } catch (err) {
      setGlassTheme(!next); // rollback kalau gagal
      console.error('Gagal menyimpan preferensi tema kaca:', err);
    }
  }, [glassTheme]);

  useEffect(() => {
    async function loadProfile() {
      try {
        const data = await apiGet('/api/profiles');
        if (data) {
          setProfile(data);
          applyUserFont(data.font_family);
          if (data.font_color) applyFontColor(data.font_color);
          if (typeof data.glass_theme === 'boolean') setGlassTheme(data.glass_theme);
          const accountBg = normalizeBackground(data.background);
          if (accountBg) applyBackground(accountBg);
        }
      } catch (error) {
        console.error('Gagal memuat profil:', error);
      } finally {
        setLoading(false);
      }
    }

    // Hanya panggil jika session sudah ada/diketahui
    if (session) {
      loadProfile();
    } else if (session === null) {
      // Jika session null (tidak login), stop loading
      setLoading(false);
    }
  }, [session]);

  if (loading) return <LoadingState fullScreen />;

  const tabs: { key: SettingsTab; label: string }[] = [
    { key: 'profil', label: 'Profil' },
    { key: 'security', label: 'Security' },
    { key: 'theme', label: 'Tema' },
    { key: 'support', label: 'Support' },
  ];

  const ProfilContent = (
    <div className="rounded-lg p-6 border" style={glassTheme ? PANEL_GLASS : PANEL_BASE}>
      {profile ? (
        <>
          <h2 className="text-lg font-bold mb-4">Informasi Profil</h2>
          <div className="space-y-4">
            <div>
              <label
                className="text-xs font-semibold uppercase tracking-widest"
                style={{ color: 'var(--dim)' }}
              >
                Nama Lengkap
              </label>
              <p className="mt-1" style={{ color: 'var(--text)' }}>
                {profile?.full_name || '—'}
              </p>
            </div>
            <div>
              <label
                className="text-xs font-semibold uppercase tracking-widest"
                style={{ color: 'var(--dim)' }}
              >
                Email
              </label>
              <p className="mt-1 font-sans" style={{ color: 'var(--text)' }}>
                {profile?.email || '—'}
              </p>
            </div>
            <div>
              <label
                className="text-xs font-semibold uppercase tracking-widest"
                style={{ color: 'var(--dim)' }}
              >
                Role
              </label>
              <p className="mt-1" style={{ color: 'var(--text)' }}>
                {profile?.role === 'superadmin'
                  ? 'Super Admin'
                  : profile?.role === 'supervisor'
                    ? 'Supervisor'
                    : profile?.role === 'admin'
                      ? 'Admin'
                      : 'Operator'}
              </p>
              <p className="mt-1 text-xs font-semibold" style={{ color: 'var(--dim)' }}>
                Untuk mengubah nama, email, dan role, silahkan hubungi Syauqi. Role tersedia: Super
                Admin(Full Access), Supervisor (Admin + Approval Adjustment), Admin
                (Input,Output,View), Operator(View Only).
              </p>
            </div>
          </div>
        </>
      ) : (
        <p className="text-sm" style={{ color: 'var(--dim)' }}>
          Memuat informasi profil...
        </p>
      )}
    </div>
  );

  const SecurityContent = (
    <div className="rounded-lg p-6 border" style={glassTheme ? PANEL_GLASS : PANEL_BASE}>
      <ChangePasswordForm glass={glassTheme} />
    </div>
  );

  const ThemeContent = (
    <div className="space-y-6">
      <AccentPicker variant="settings" />
      <BackgroundPicker glass={glassTheme} />
      <div
        className="rounded-lg p-6 border"
        style={{ background: 'var(--panel)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-lg font-bold">Glass Card</h2>
          </div>
          <motion.button
            type="button"
            role="switch"
            aria-checked={glassTheme}
            aria-label={glassTheme ? 'Nonaktifkan tema kaca' : 'Aktifkan tema kaca'}
            onClick={toggleGlassTheme}
            className="relative inline-flex h-6 w-12 flex-shrink-0 cursor-pointer rounded-full border border-white/20 bg-white/10 p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1"
            style={{ boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.25)' }}
          >
            <motion.span
              animate={{ x: glassTheme ? 22 : 2 }}
              transition={{ type: 'spring', stiffness: 400, damping: 25 }}
              className="inline-block h-5 w-5 rounded-full bg-yellow-400 shadow-sm"
            />
          </motion.button>
        </div>
      </div>
      <FontSelector
        fontFamily={profile?.font_family ?? null}
        onFontChange={(font) => {
          setProfile((prev) => (prev ? { ...prev, font_family: font } : prev));
        }}
        glass={glassTheme}
      />
      <FontColorPicker
        fontColor={profile?.font_color ?? null}
        onColorChange={(color) => {
          setProfile((prev) => (prev ? { ...prev, font_color: color } : prev));
        }}
        glass={glassTheme}
      />
    </div>
  );

  const SupportContent = (
    <div
      className="rounded-lg p-6 border"
      style={{ background: 'var(--panel)', borderColor: 'var(--border)' }}
    >
      <h2 className="text-lg font-bold mb-4">Support</h2>
      <p className="text-sm mb-4" style={{ color: 'var(--dim)' }}>
        Panduan penggunaan sistem Coldia WMS.
      </p>
      <div
        className="rounded-lg overflow-hidden border"
        style={glassTheme ? PANEL_GLASS : PANEL_BASE}
      >
        <PosterPenempatan />
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Page Title */}
      <div className="mb-2">
        <h1 className="text-3xl font-black tracking-tight mb-1">Setting</h1>
        <p style={{ color: 'var(--text)' }}>Kelola akun dan preferensi Anda</p>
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
              onClick={() => router.push(`/settings?tab=${t.key}`)}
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

      {/* Tab content */}
      {activeTab === 'profil' && ProfilContent}
      {activeTab === 'security' && SecurityContent}
      {activeTab === 'theme' && ThemeContent}
      {activeTab === 'support' && SupportContent}
    </div>
  );
}

function ChangePasswordForm({ glass }: { glass: boolean }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');

    // Validation
    if (!currentPassword) {
      setError('Password saat ini harus diisi');
      return;
    }

    if (!newPassword) {
      setError('Password baru harus diisi');
      return;
    }

    if (newPassword.length < 8) {
      setError('Password baru minimal 8 karakter');
      return;
    }

    const strongPasswordPattern = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;
    if (!strongPasswordPattern.test(newPassword)) {
      setError('Password baru harus mengandung huruf besar, huruf kecil, angka, dan simbol unik');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Password tidak cocok');
      return;
    }

    if (newPassword === currentPassword) {
      setError('Password baru harus berbeda dengan password saat ini');
      return;
    }

    setLoading(true);

    try {
      const res = await fetch('/api/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      if (!res.ok) {
        const err = await res.json();
        setError(err.error || 'Gagal mengubah password');
        setLoading(false);
        return;
      }

      setSuccess('Password berhasil diubah!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');

      // Clear success message after 3 seconds
      setTimeout(() => setSuccess(''), 3000);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Terjadi kesalahan yang tidak diketahui');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-lg p-6 border" style={glass ? PANEL_GLASS : PANEL_BASE}>
      <h2 className="text-lg font-bold mb-4">Ganti Password</h2>

      <form onSubmit={handleChangePassword} className="space-y-4 max-w-sm">
        {/* Current Password */}
        <div>
          <label
            className="block text-xs font-semibold uppercase tracking-widest mb-1"
            style={{ color: 'var(--dim)' }}
          >
            Password Saat Ini
          </label>
          <div className="relative">
            <input
              type={showPasswords.current ? 'text' : 'password'}
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              disabled={loading}
              className="w-full rounded-md px-3 py-2 text-sm outline-none transition-all"
              style={{
                background: 'var(--white)',
                border: '1px solid var(--border)',
                color: 'var(--text)',
              }}
              onFocus={(e) => (e.currentTarget.style.borderColor = 'var(--accent)')}
              onBlur={(e) => (e.currentTarget.style.borderColor = 'var(--border)')}
            />
            <button
              type="button"
              onClick={() => setShowPasswords((p) => ({ ...p, current: !p.current }))}
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-sm hover:opacity-75 transition-opacity"
              style={{ color: 'var(--dim)' }}
            >
              {showPasswords.current ? '🙈' : '👁️'}
            </button>
          </div>
        </div>

        {/* New Password */}
        <div>
          <label
            className="block text-xs font-semibold uppercase tracking-widest mb-1"
            style={{ color: 'var(--dim)' }}
          >
            Password Baru
          </label>
          <div className="relative">
            <input
              type={showPasswords.new ? 'text' : 'password'}
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={loading}
              className="w-full rounded-md px-3 py-2 text-sm outline-none transition-all"
              style={{
                background: 'var(--white)',
                border: '1px solid var(--border)',
                color: 'var(--text)',
              }}
              onFocus={(e) => (e.currentTarget.style.borderColor = 'var(--accent)')}
              onBlur={(e) => (e.currentTarget.style.borderColor = 'var(--border)')}
            />
            <button
              type="button"
              onClick={() => setShowPasswords((p) => ({ ...p, new: !p.new }))}
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-sm hover:opacity-75 transition-opacity"
              style={{ color: 'var(--dim)' }}
            >
              {showPasswords.new ? '🙈' : '👁️'}
            </button>
          </div>
        </div>

        {/* Confirm Password */}
        <div>
          <label
            className="block text-xs font-semibold uppercase tracking-widest mb-1"
            style={{ color: 'var(--dim)' }}
          >
            Konfirmasi Password Baru
          </label>
          <div className="relative">
            <input
              type={showPasswords.confirm ? 'text' : 'password'}
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={loading}
              className="w-full rounded-md px-3 py-2 text-sm outline-none transition-all"
              style={{
                background: 'var(--white)',
                border: '1px solid var(--border)',
                color: 'var(--text)',
              }}
              onFocus={(e) => (e.currentTarget.style.borderColor = 'var(--accent)')}
              onBlur={(e) => (e.currentTarget.style.borderColor = 'var(--border)')}
            />
            <button
              type="button"
              onClick={() => setShowPasswords((p) => ({ ...p, confirm: !p.confirm }))}
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-sm hover:opacity-75 transition-opacity"
              style={{ color: 'var(--dim)' }}
            >
              {showPasswords.confirm ? '🙈' : '👁️'}
            </button>
          </div>
        </div>

        {/* Error Message */}
        {error && (
          <div
            className="p-3 rounded-md text-sm"
            style={{
              background: 'color-mix(in srgb, var(--error) 15%, transparent)',
              border: '1px solid var(--error)',
              color: 'var(--error)',
            }}
          >
            {error}
          </div>
        )}

        {/* Success Message */}
        {success && (
          <div
            className="p-3 rounded-md text-sm"
            style={{
              background: 'color-mix(in srgb, var(--accent) 15%, transparent)',
              border: '1px solid var(--accent)',
              color: 'var(--accent)',
            }}
          >
            {success}
          </div>
        )}

        {/* Submit Button */}
        <button
          type="submit"
          disabled={loading}
          className="w-full py-2 px-4 rounded-md font-semibold text-sm uppercase tracking-wide transition-all active:scale-[0.98]"
          style={{
            background: loading ? 'var(--dim)' : 'var(--slot-use)',
            color: 'var(--text2)',
            opacity: loading ? 0.5 : 1,
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          {loading ? 'Sedang Mengubah...' : 'Ubah Password'}
        </button>

        <p className="text-xs leading-relaxed mt-2" style={{ color: 'var(--dim)' }}>
          💡 Password minimal 8 karakter, terdiri dari huruf besar, huruf kecil, angka, dan simbol
          unik.
        </p>
      </form>
    </div>
  );
}

function FontSelector({
  fontFamily,
  onFontChange,
  glass,
}: {
  fontFamily: string | null | undefined;
  onFontChange: (font: string | null) => void;
  glass: boolean;
}) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const current = fontFamily ?? DEFAULT_FONT;

  const grouped = React.useMemo(() => {
    const map = new Map<FontCategory, typeof FONT_OPTIONS>();
    FONT_OPTIONS.forEach((f) => {
      const arr = map.get(f.category) ?? [];
      arr.push(f);
      map.set(f.category, arr);
    });
    return Array.from(map.entries());
  }, []);

  const choose = useCallback(
    async (id: string | null) => {
      const before = current;
      // Preview langsung
      applyUserFont(id);
      setSavingId(id ?? 'default');
      setMsg(null);
      try {
        await apiPatch('/api/profiles', { font_family: id ?? null });
        onFontChange(id);
        setMsg({ kind: 'ok', text: 'Font tersimpan' });
      } catch (e) {
        applyUserFont(before); // rollback preview
        setMsg({
          kind: 'err',
          text: e instanceof Error ? e.message : 'Gagal menyimpan',
        });
      } finally {
        setSavingId(null);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [current, onFontChange],
  );

  return (
    <div className="rounded-lg p-6 border" style={glass ? PANEL_GLASS : PANEL_BASE}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <h2 className="text-lg font-bold">Font</h2>
        {msg && (
          <span
            className="text-[11px] font-sans font-semibold"
            style={{ color: msg.kind === 'ok' ? '#34d399' : '#f87171' }}
          >
            {msg.text}
          </span>
        )}
      </div>
      <p className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
        Tentukan preferensi jenis huruf Anda. Pengaturan ini berlaku secara menyeluruh dan tersimpan
        pada akun untuk sinkronisasi antarperangkat.
      </p>

      {grouped.map(([category, items]) => (
        <div key={category} className="mb-4">
          <div
            className="text-[10px] uppercase tracking-widest font-sans font-bold mb-1.5"
            style={{ color: 'var(--dim)' }}
          >
            {category}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
            {items.map((f) => {
              const selected = current === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => choose(f.id)}
                  disabled={savingId === f.id}
                  aria-pressed={selected}
                  className="rounded-md px-3 py-2.5 text-left transition-all border"
                  style={{
                    background: selected ? 'rgb(var(--accent-rgb) / .1)' : 'transparent',
                    borderColor: selected ? 'var(--accent)' : 'var(--border)',
                    cursor: savingId === f.id ? 'wait' : 'pointer',
                  }}
                >
                  <div
                    className="text-base leading-none whitespace-nowrap"
                    style={{ fontFamily: f.stack, color: 'var(--text)' }}
                  >
                    Aa
                  </div>
                  <div
                    className="mt-1 text-[10px] font-sans font-semibold truncate"
                    style={{ color: selected ? 'var(--accent)' : 'var(--dim)' }}
                    title={f.label}
                  >
                    {f.label}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {/* Reset ke default */}
      <div className="flex items-center justify-between gap-2 mt-2">
        <div className="text-[10px]" style={{ color: 'var(--dim)' }}>
          Default: {DEFAULT_FONT}
        </div>
        <button
          type="button"
          onClick={() => choose(null)}
          className="px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors"
          style={{
            borderColor: 'var(--border)',
            color: 'var(--dim)',
            cursor: 'pointer',
          }}
        >
          Reset ke default
        </button>
      </div>
    </div>
  );
}

function FontColorPicker({
  fontColor,
  onColorChange,
  glass,
}: {
  fontColor: string | null | undefined;
  onColorChange: (color: string | null) => void;
  glass: boolean;
}) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const current = fontColor ?? DEFAULT_FONT_COLOR;

  const choose = useCallback(
    async (id: string | null) => {
      const before = current;
      applyFontColor(id ?? DEFAULT_FONT_COLOR);
      setSavingId(id ?? 'default');
      setMsg(null);
      try {
        await apiPatch('/api/profiles', { font_color: id ?? null });
        onColorChange(id);
        setMsg({ kind: 'ok', text: 'Warna font tersimpan' });
      } catch (e) {
        applyFontColor(before);
        setMsg({
          kind: 'err',
          text: e instanceof Error ? e.message : 'Gagal menyimpan',
        });
      } finally {
        setSavingId(null);
      }
    },
    [current, onColorChange],
  );

  return (
    <div className="rounded-lg p-6 border" style={glass ? PANEL_GLASS : PANEL_BASE}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <h2 className="text-lg font-bold">Warna Font</h2>
        {msg && (
          <span
            className="text-[11px] font-sans font-semibold"
            style={{ color: msg.kind === 'ok' ? '#34d399' : '#f87171' }}
          >
            {msg.text}
          </span>
        )}
      </div>
      <p className="text-xs mb-4" style={{ color: 'var(--dim)' }}>
        Atur warna teks utama. Pengaturan ini tersimpan pada akun dan berlaku di
        semua perangkat.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {FONT_COLOR_OPTIONS.map((opt) => {
          const selected = current === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => choose(opt.id)}
              disabled={savingId === opt.id}
              aria-pressed={selected}
              className="rounded-md px-3 py-3 text-left transition-all border"
              style={{
                background: selected ? 'rgb(var(--accent-rgb) / .1)' : 'transparent',
                borderColor: selected ? 'var(--accent)' : 'var(--border)',
                cursor: savingId === opt.id ? 'wait' : 'pointer',
              }}
            >
              <div
                className="text-base font-semibold leading-none"
                style={{ color: opt.dark }}
              >
                Aa
              </div>
              <div
                className="mt-1 text-[10px] font-sans font-semibold truncate"
                style={{ color: selected ? 'var(--accent)' : 'var(--dim)' }}
                title={opt.label}
              >
                {opt.label}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 mt-2">
        <div className="text-[10px]" style={{ color: 'var(--dim)' }}>
          Default: {FONT_COLOR_OPTIONS[0].label}
        </div>
        <button
          type="button"
          onClick={() => choose(null)}
          className="px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors"
          style={{
            borderColor: 'var(--border)',
            color: 'var(--dim)',
            cursor: 'pointer',
          }}
        >
          Reset ke default
        </button>
      </div>
    </div>
  );
}

const BG_COLORS = ['#1f1f23', '#0b1220', '#0f766e', '#7c2d12', '#faf8f6', '#2e1065'];
const BG_WALLPAPERS = [
  { label: 'Malam', value: 'linear-gradient(135deg, #0b1220, #1f2937)' },
  { label: 'Cold', value: 'linear-gradient(135deg, #0f766e, #0b1220)' },
  { label: 'Senja', value: 'linear-gradient(135deg, #fb923c, #7c2d12)' },
];

function BackgroundPicker({ glass }: { glass: boolean }) {
  const [bg, setBg] = useState<UserBackground>(DEFAULT_BACKGROUND);
  const [urlInput, setUrlInput] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const stored = getStoredBackground();
    setBg(stored);
    const match = /^url\("?([^"]+)"?\)$/.exec(stored.image);
    if (match) setUrlInput(match[1]);
    const onChange = (e: Event) => {
      const next = normalizeBackground((e as CustomEvent).detail);
      if (next) setBg(next);
    };
    window.addEventListener(BG_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(BG_CHANGE_EVENT, onChange);
  }, []);

  const save = async (next: UserBackground) => {
    const before = bg;
    applyBackground(next);
    setBg(next);
    setMsg('Tersimpan');
    try {
      await apiPatch('/api/profiles', { background: next });
    } catch {
      applyBackground(before);
      setBg(before);
      setMsg('Gagal menyimpan ke akun');
    }
  };

  const useUrl = () => {
    const raw = urlInput.trim();
    if (!raw) return;
    const value = raw.startsWith('url(') ? raw : `url("${raw.replace(/["\\()}]/g, '')}")`;
    save({ mode: 'wallpaper', color: bg.color, image: value });
  };

  return (
    <div className="rounded-lg p-6 border" style={glass ? PANEL_GLASS : PANEL_BASE}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <h2 className="text-lg font-bold">Background</h2>
        {msg && (
          <span className="text-[11px] font-sans font-semibold" style={{ color: '#34d399' }}>
            {msg}
          </span>
        )}
      </div>

      <div className="flex gap-2 mb-4">
        {(['color', 'wallpaper'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => save({ ...bg, mode })}
            aria-pressed={bg.mode === mode}
            className="px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors"
            style={{
              background: bg.mode === mode ? 'rgb(var(--accent-rgb) / .12)' : 'transparent',
              borderColor: bg.mode === mode ? 'var(--accent)' : 'var(--border)',
              color: bg.mode === mode ? 'var(--accent)' : 'var(--dim)',
            }}
          >
            {mode === 'color' ? 'Warna' : 'Wallpaper'}
          </button>
        ))}
      </div>

      {bg.mode === 'color' ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="color"
            aria-label="Pilih warna background"
            value={bg.color || '#1f1f23'}
            onChange={(e) => save({ ...bg, color: e.target.value })}
            className="w-9 h-9 rounded-md border cursor-pointer bg-transparent"
            style={{ borderColor: 'var(--border)' }}
          />
          {BG_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              title={color}
              aria-label={`Background ${color}`}
              onClick={() => save({ ...bg, color })}
              className="w-7 h-7 rounded-full border transition-transform hover:scale-110"
              style={{
                background: color,
                borderColor: bg.color === color ? 'var(--accent)' : 'var(--border)',
              }}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {BG_WALLPAPERS.map((w) => (
              <button
                key={w.label}
                type="button"
                onClick={() => save({ ...bg, image: w.value })}
                aria-pressed={bg.image === w.value}
                className="h-16 rounded-md border text-[11px] font-semibold transition-all hover:scale-[1.02]"
                style={{
                  backgroundImage: w.value,
                  borderColor: bg.image === w.value ? 'var(--accent)' : 'var(--border)',
                  color: '#fff',
                }}
              >
                {w.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="URL gambar (/wallpaper.jpg, data:, blob:)"
              className="flex-1 min-w-0 rounded-md px-3 py-2 text-xs outline-none"
              style={{
                background: 'var(--white)',
                border: '1px solid var(--border)',
                color: 'var(--AA3)',
              }}
            />
            <button
              type="button"
              onClick={useUrl}
              className="px-3 py-2 rounded-md text-xs font-semibold"
              style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
            >
              Terapkan
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          save(DEFAULT_BACKGROUND);
          setUrlInput('');
        }}
        className="mt-3 text-[11px] font-semibold border px-2.5 py-1 rounded transition-colors"
        style={{ borderColor: 'var(--border)', color: 'var(--dim)' }}
      >
        Reset ke default
      </button>
    </div>
  );
}
