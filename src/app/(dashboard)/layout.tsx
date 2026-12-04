'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import framer from 'framer-motion';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession, signOut } from 'next-auth/react';
import type { Profile } from '@/types';
import { ChamberProvider, useChamber } from '@/context/ChamberContext';
import { ChamberSwitcher } from '@/components/ChamberSwitcher';
import ThemeToggle from '@/components/ThemeToggle';
import AccentPicker from '@/components/AccentPicker';
import PwaInstallButton from '@/components/PwaInstallButton';
import type { LucideIcon } from 'lucide-react';
import { applyUserFont } from '@/lib/fonts';
import { applyGlassTheme, getStoredGlassTheme } from '@/lib/glassTheme';
import { applyBackground, normalizeBackground } from '@/lib/background';
import {
  CalendarDays,
  BarChart3,
  ClipboardList,
  FileBarChart,
  FileText,
  LayoutDashboard,
  Layers,
  LogOut,
  Map,
  Menu,
  Package,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  PackageCheck,
  PackageOpen,
  RefreshCw,
  Scale,
  Settings,
  ShieldCheck,
  Snowflake,
  Shuffle,
  Tags,
  Truck,
  UserRound,
  X,
  ChevronRight,
  ScanLine,
} from 'lucide-react';
import { motion } from 'framer-motion/remix';

// ── Nav items grouped ────────────────────────────────────────────────
const NAV_ITEMS: { href: string; icon: LucideIcon; label: string }[] = [
  // Operasional
  { href: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { href: '/map', icon: Map, label: 'Peta Gudang' },
  { href: '/inbound', icon: PackageOpen, label: 'Barang Masuk' },
  { href: '/do', icon: FileText, label: 'Surat Pengambilan' },
  { href: '/outbound', icon: PackageCheck, label: 'Barang Keluar' },
  { href: '/putaway', icon: Shuffle, label: 'Putaway' },
  { href: '/transfer', icon: RefreshCw, label: 'Transfer Chamber' },
  { href: '/adjustment', icon: Scale, label: 'Adjustment' },
  // Advanced
  { href: '/stock-product-all', icon: Package, label: 'Centralized Stock' },
  { href: '/inventory', icon: Package, label: 'Inventory' },
  { href: '/opname', icon: ClipboardList, label: 'Opname' },
  { href: '/mps', icon: CalendarDays, label: 'MPS' },
  // Pindah Gudang
  { href: '/pindahgudang', label: 'Kirim', icon: Truck },
  { href: '/pindahgudang/receive', label: 'Terima', icon: PackageCheck },
  { href: '/pindahgudang/history', label: 'Daftar Pindah Gudang', icon: ClipboardList },
  // Riwayat
  { href: '/inboundreport', icon: BarChart3, label: 'Riwayat Barang Masuk' },
  { href: '/outboundreport', icon: FileBarChart, label: 'Riwayat Barang Keluar' },
  { href: '/riwayat-putaway', icon: Shuffle, label: 'Riwayat Putaway' },
  { href: '/riwayat-adjustment', icon: Scale, label: 'Riwayat Adjustment' },
  // Approval Adjustment (khusus supervisor & superadmin)
  { href: '/adjustment-approval', icon: ShieldCheck, label: 'Approval Adjustment' },
  // Ajuan Adjustment (admin & supervisor)
  { href: '/ajuan-adjustment', icon: FileText, label: 'Daftar Adjustment' },
  // Laporan
  { href: '/report', icon: FileBarChart, label: 'Semua Riwayat' },
  // Master & Admin
  { href: '/products', icon: Tags, label: 'Product Master' },
  { href: '/pallet-standards', icon: Layers, label: 'Standar Palet' },
  { href: '/settings', icon: Settings, label: 'Setting' },
  { href: '/admin', icon: ShieldCheck, label: 'Setup Chamber' },
  { href: '/users', icon: UserRound, label: 'User Management' },
];

const NAV_GROUPS: { label: string; hrefs: string[] }[] = [
  {
    label: 'Operasional',
    hrefs: ['/dashboard', '/map', '/inbound', '/do', '/outbound', '/putaway', '/transfer'],
  },
  {
    label: 'Adjustment',
    hrefs: ['/adjustment', '/adjustment-approval', '/ajuan-adjustment'],
  },
  {
    label: 'Advanced',
    hrefs: ['/inventory', '/stock-product-all', '/mps', '/opname'],
  },
  {
    label: 'Pindah Gudang',
    hrefs: ['/pindahgudang', '/pindahgudang/receive', '/pindahgudang/history'],
  },

  {
    label: 'Riwayat',
    hrefs: [
      '/report',
      '/inboundreport',
      '/outboundreport',
      '/riwayat-putaway',
      '/riwayat-adjustment',
    ],
  },
  {
    label: 'Options',
    hrefs: ['/products', '/pallet-standards', '/admin', '/users', '/settings'],
  },
];

function ProfileBadge({
  profile,
  collapsed,
  menuOpen,
  onToggleMenu,
  onLogout,
}: {
  profile: Profile;
  collapsed: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onLogout: () => void;
}) {
  const displayName = profile.full_name || profile.email;
  const initials = displayName
    .split(/[\s@]+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  const roleLabel = (profile.role || 'OPERATOR').toUpperCase();

  return (
    <div data-profile-menu className="relative flex items-center w-full">
      <button
        onClick={onToggleMenu}
        className="group flex items-center gap-2.5 w-full p-2 rounded-xl transition-colors duration-150 hover:bg-white/5"
        title="Menu profil"
        aria-label="Buka menu profil"
        aria-expanded={menuOpen}
      >
        <div
          className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center font-bold text-[11px] text-[color:var(--on-accent)]"
          style={{
            background:
              'linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #000))',
          }}
        >
          {initials}
        </div>

        {!collapsed && (
          <div className="min-w-0 flex-1 text-left">
            <div
              className="text-[12px] font-semibold truncate text-white/90 leading-tight"
              title={displayName}
            >
              {displayName}
            </div>
            <div
              className="text-[11px] truncate text-white/35 mt-0.5 font-sans"
              title={profile.email}
            >
              {profile.email}
            </div>
          </div>
        )}
      </button>

      {/* Popover Profile Menu */}
      {menuOpen && (
        <div
          className="absolute z-50 bottom-full left-0 mb-2 w-60 rounded-2xl p-2 animate-in fade-in slide-in-from-bottom-2 duration-100"
          style={{
            background: '#2c2c31',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
          }}
        >
          <div className="px-3 py-2 mb-1.5 border-b border-white/5">
            <div className="text-xs font-semibold truncate text-white/90">{displayName}</div>
            <div className="text-[11px] truncate text-white/35 font-sans mt-0.5">
              {profile.email}
            </div>
            <div className="mt-1.5">
              <span
                className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wider text-[color:var(--on-accent)]"
                style={{ background: 'var(--accent)' }}
              >
                {roleLabel}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <ThemeToggle />
            <AccentPicker />
            <PwaInstallButton visible={menuOpen} />
            <button
              onClick={onLogout}
              className="flex items-center gap-2.5 w-full py-2 px-3 rounded-xl text-xs font-medium transition-colors hover:bg-red-500/10 text-red-400 group"
            >
              <LogOut
                size={15}
                strokeWidth={1.8}
                className="transition-transform group-hover:-translate-x-0.5"
              />
              Keluar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

type NavItemType = (typeof NAV_ITEMS)[0];

function NavItemLink({
  item,
  activeHref,
  collapsed,
}: {
  item: NavItemType;
  activeHref: string | null;
  collapsed: boolean;
}) {
  const active = item.href === activeHref;
  return (
    <div className="relative group/item">
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        className={`nav-item relative flex items-center gap-3 h-9 rounded-xl text-[12px] ${
          collapsed ? 'justify-center px-0 h-10' : 'px-3'
        } ${active ? 'nav-item-active' : ''}`}
      >
        {active && !collapsed && (
          <span
            aria-hidden
            className="nav-bar-in absolute left-0 top-1/2 -translate-y-1/2 h-5 w-[3px] rounded-full bg-[var(--accent)]"
          />
        )}
        <item.icon size={17} strokeWidth={active ? 2.2 : 1.8} className="nav-icon shrink-0" />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </Link>

      {/* Floating Tooltip saat collapsed */}
      {collapsed && (
        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-2.5 py-1 bg-[#2c2c31] text-white/85 text-xs rounded-lg opacity-0 pointer-events-none group-hover/item:opacity-100 transition-opacity duration-100 z-50 whitespace-nowrap border border-white/10 shadow-lg">
          {item.label}
        </div>
      )}
    </div>
  );
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { canAccess, userRole, loading: chamberLoading } = useChamber();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [currentTitle, setTitle] = useState('Dashboard');

  // PERBAIKAN 1: Hanya menyimpan 1 label grup yang terbuka (accordion mode)
  const [query, setQuery] = useState('');
  const [recentHrefs, setRecentHrefs] = useState<string[]>([]);

  useEffect(() => {
    const saved = localStorage.getItem('sidebar-collapsed');
    if (saved !== null) setCollapsed(saved === 'true');
  }, []);

  function toggleCollapse() {
    setCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('sidebar-collapsed', String(next));
      return next;
    });
  }

  useEffect(() => {
    let isMounted = true;

    async function loadProfile() {
      if (!session?.user) return;
      try {
        const res = await fetch('/api/profiles');
        if (!res.ok) return;
        const data = await res.json();
        if (isMounted && data) {
          applyUserFont((data as any)?.font_family);
          applyGlassTheme(
            typeof data?.glass_theme === 'boolean' ? data.glass_theme : getStoredGlassTheme(),
          );
          const accountBg = normalizeBackground(data?.background);
          if (accountBg) applyBackground(accountBg);
          setProfile(data as Profile);
        }
      } catch (error) {
        console.error('Failed to load profile:', error);
      }
    }

    loadProfile();

    return () => {
      isMounted = false;
    };
  }, [session]);

  useEffect(() => {
    const matches = NAV_ITEMS.filter((n) =>
      n.href === '/dashboard'
        ? pathname === n.href
        : pathname === n.href || pathname.startsWith(n.href + '/'),
    );
    const item = matches.reduce<(typeof NAV_ITEMS)[0] | null>((best, cur) => {
      if (!best || cur.href.length > best.href.length) return cur;
      return best;
    }, null);
    if (item) setTitle(item.label);
    setNavOpen(false);
    setProfileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!profileMenuOpen) return;

    const closeOnOutsideInteraction = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-profile-menu]')) return;
      setProfileMenuOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutsideInteraction);
    window.addEventListener('scroll', closeOnOutsideInteraction, true);

    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideInteraction);
      window.removeEventListener('scroll', closeOnOutsideInteraction, true);
    };
  }, [profileMenuOpen]);

  async function handleLogout() {
    setProfileMenuOpen(false);
    await signOut({ callbackUrl: '/login' });
  }

  const visibleNavItems = useMemo(() => {
    return NAV_ITEMS.filter((item) => {
      if (
        item.href === '/stock-product-all' &&
        userRole !== 'superadmin' &&
        userRole !== 'supervisor'
      )
        return false;

      if (
        userRole === 'operator' &&
        (item.href === '/pindahgudang' || item.href === '/pindahgudang/receive')
      )
        return false;
      if (item.href === '/products' && !canAccess('products')) return false;
      if (item.href === '/pallet-standards' && !canAccess('admin')) return false;
      if (item.href === '/admin' && !canAccess('admin')) return false;
      if (item.href === '/users' && !canAccess('admin')) return false;
      if (
        item.href === '/adjustment-approval' &&
        userRole !== 'supervisor' &&
        userRole !== 'superadmin'
      )
        return false;
      if (
        item.href === '/ajuan-adjustment' &&
        userRole !== 'admin' &&
        userRole !== 'supervisor' &&
        userRole !== 'superadmin'
      )
        return false;
      return true;
    });
  }, [userRole, chamberLoading, canAccess]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return visibleNavItems.filter(
      (i) => i.label.toLowerCase().includes(q) || i.href.toLowerCase().includes(q),
    );
  }, [query, visibleNavItems]);

  const activeHref = useMemo(() => {
    const matches = NAV_ITEMS.filter((n) =>
      n.href === '/dashboard'
        ? pathname === n.href
        : pathname === n.href || pathname.startsWith(n.href + '/'),
    );
    if (matches.length === 0) return null;
    return matches.reduce((a, b) => (b.href.length > a.href.length ? b : a)).href;
  }, [pathname]);

  const recentItems = useMemo(() => {
    return recentHrefs
      .map((href) => visibleNavItems.find((n) => n.href === href))
      .filter((n): n is (typeof NAV_ITEMS)[0] => !!n);
  }, [recentHrefs, visibleNavItems]);

  // Muat riwayat kunjungan saat pertama muncul dan tiap halaman berpindah
  useEffect(() => {
    try {
      const raw = localStorage.getItem('sidebar-recent');
      const parsed = JSON.parse(raw ?? '[]');
      setRecentHrefs(Array.isArray(parsed) ? parsed.filter((h) => typeof h === 'string') : []);
    } catch {
      setRecentHrefs([]);
    }
  }, []);

  useEffect(() => {
    if (!activeHref) return;
    setRecentHrefs((prev) => {
      const next = [activeHref, ...prev.filter((h) => h !== activeHref)].slice(0, 2);
      try {
        localStorage.setItem('sidebar-recent', JSON.stringify(next));
      } catch {
        /* localStorage tidak tersedia */
      }
      return next;
    });
  }, [activeHref]);

  const sidebarW = collapsed ? 'w-[72px]' : 'w-64';
  const mainMargin = collapsed ? 'md:ml-[72px]' : 'md:ml-64';

  // Sidebar gaya "Bureau / Nurse Star": panel charcoal solid, aksen ikut tema
  const sidebarSoftGradasiStyle: React.CSSProperties = {
    background: 'var(--panel)',
    borderRight: '1px solid rgba(255, 255, 255, 0.06)',
  };

  return (
    <div
      className="dashboard-shell flex min-h-screen relative overflow-hidden font-sans antialiased"
      style={{ backgroundColor: 'var(--bg)' }}
    >
      {/* Background glow effects */}
      <div
        className="dashboard-glow fixed inset-0 pointer-events-none z-0 opacity-40"
        style={{
          background: `
            radial-gradient(circle at 10% 10%, rgb(var(--accent-rgb) / 0.12), transparent 40%),
            radial-gradient(circle at 90% 90%, rgba(0, 255, 170, 0.08), transparent 40%)
          `,
        }}
      />

      {/* Mobile overlay */}
      {navOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs md:hidden transition-opacity duration-150"
          onClick={() => setNavOpen(false)}
        />
      )}

      {/* ── SIDEBAR ── */}
      <aside
        className={`fixed top-0 left-0 h-full z-50 flex flex-col transition-all duration-200 ease-out
          ${sidebarW}
          ${navOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0`}
        style={sidebarSoftGradasiStyle}
      >
        {/* Header / Logo */}
        <div
          className={`flex items-center shrink-0 h-16 ${collapsed ? 'px-2 justify-between' : 'px-4 justify-between'}`}
          style={{ borderBottom: '1px solid rgba(255,255,255,.06)' }}
        >
          {collapsed ? (
            <Snowflake
              size={20}
              strokeWidth={2.2}
              className="text-[color:var(--accent)] animate-spin-slow"
              aria-hidden
            />
          ) : (
            <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
              <Snowflake
                size={22}
                strokeWidth={2.2}
                className="text-[color:var(--accent)] shrink-0 animate-spin-slow"
                aria-hidden
              />
              <div className="min-w-0">
                <div className="text-[15px] font-extrabold tracking-tight leading-none coldia-brand-text">
                  Coldia WMS
                </div>
                <div className="text-[11px] uppercase tracking-widest mt-1 text-white/35">
                  Cold Storage
                </div>
              </div>
            </div>
          )}

          <button
            onClick={toggleCollapse}
            className="shrink-0 flex items-center justify-center w-8 h-8 rounded-lg text-white/45 hover:text-white hover:bg-white/5 active:scale-95 transition-colors"
            title={collapsed ? 'Tampilkan sidebar' : 'Sembunyikan sidebar'}
            aria-label={collapsed ? 'Tampilkan sidebar' : 'Sembunyikan sidebar'}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>

        {/* Search */}
        {!collapsed && (
          <div className="px-3 pt-3 shrink-0">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/30"
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari menu..."
                className="w-full h-9 pl-9 pr-3 rounded-xl text-[12px] text-white/85 placeholder-white/30 bg-white/5 border border-transparent outline-none transition focus:bg-white/10 focus:ring-1 focus:ring-[rgb(var(--accent-rgb)_/_0.4)]"
                aria-label="Cari menu"
              />
            </div>
          </div>
        )}

        {/* Aksi utama */}
        {!collapsed ? (
          <div className="px-3 pt-3 shrink-0">
            <Link
              href="/inbound"
              className="flex items-center justify-center gap-1.5 h-9 rounded-xl bg-[var(--accent)] text-[12px] font-bold text-[color:var(--on-accent)] transition-colors"
            >
              <Plus size={15} strokeWidth={2.5} />
              Barang Masuk
            </Link>
          </div>
        ) : (
          <div className="px-3 pt-3 shrink-0 flex justify-center">
            <Link
              href="/inbound"
              title="Barang Masuk"
              aria-label="Barang Masuk"
              className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--accent)] text-[color:var(--on-accent)] transition-colors"
            >
              <Plus size={16} strokeWidth={2.5} />
            </Link>
          </div>
        )}

        {/* Chamber Switcher */}
        {!collapsed && (
          <div
            className="px-3 pt-3 pb-2 shrink-0"
            style={{ borderBottom: '1px solid rgba(255,255,255,.06)' }}
          >
            <div className="text-[11px] uppercase tracking-widest font-sans font-semibold mb-1.5 px-1 text-white/35">
              Lokasi Aktif
            </div>
            <ChamberSwitcher />
          </div>
        )}

        {/* Nav items — flat, gaya Bureau / Nurse Star */}
        <nav className="flex-1 px-2.5 py-3 overflow-y-auto overflow-x-hidden scrollbar-thin scrollbar-thumb-white/10">
          {chamberLoading ? (
            <div className="px-1 py-3 space-y-2">
              {[...Array(8)].map((_, i) => (
                <div key={i} className="h-9 rounded-xl animate-pulse bg-white/5" />
              ))}
            </div>
          ) : query.trim() ? (
            <>
              <div className="px-3 pt-1 pb-1.5 text-[11px] uppercase tracking-widest font-semibold text-white/30">
                Hasil
              </div>
              {filteredItems.length === 0 ? (
                <div className="px-3 py-6 text-center text-[11px] text-white/35">
                  Tidak ada menu yang cocok dengan &ldquo;{query.trim()}&rdquo;
                </div>
              ) : (
                filteredItems.map((item) => (
                  <NavItemLink
                    key={item.href}
                    item={item}
                    activeHref={activeHref}
                    collapsed={false}
                  />
                ))
              )}
            </>
          ) : collapsed ? (
            NAV_GROUPS.map((group) => {
              const groupItems = group.hrefs
                .map((href) => NAV_ITEMS.find((n) => n.href === href))
                .filter(
                  (item): item is (typeof NAV_ITEMS)[0] =>
                    !!item && visibleNavItems.some((v) => v.href === item.href),
                );
              if (groupItems.length === 0) return null;
              return (
                <div key={group.label}>
                  <div className="my-2 mx-2 h-px bg-white/5" />
                  {groupItems.map((item) => (
                    <NavItemLink key={item.href} item={item} activeHref={activeHref} collapsed />
                  ))}
                </div>
              );
            })
          ) : (
            NAV_GROUPS.map((group) => {
              const groupItems = group.hrefs
                .map((href) => NAV_ITEMS.find((n) => n.href === href))
                .filter(
                  (item): item is (typeof NAV_ITEMS)[0] =>
                    !!item && visibleNavItems.some((v) => v.href === item.href),
                );

              if (groupItems.length === 0) return null;

              return (
                <div key={group.label} className="mb-1">
                  <div className="px-3 pt-4 pb-1 text-[11px] uppercase tracking-widest font-semibold text-white/30">
                    {group.label}
                  </div>
                  <div className="space-y-0.5">
                    {groupItems.map((item) => (
                      <NavItemLink
                        key={item.href}
                        item={item}
                        activeHref={activeHref}
                        collapsed={false}
                      />
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </nav>

        {/* Terakhir Dibuka */}
        {!collapsed && recentItems.length > 0 && (
          <div
            className="px-2.5 pb-2 shrink-0"
            style={{ borderTop: '1px solid rgba(255,255,255,.06)' }}
          >
            <div className="px-3 pt-3 pb-1.5 text-[11px] uppercase tracking-widest font-semibold text-white/30">
              Terakhir Dibuka
            </div>
            <div className="space-y-0.5">
              {recentItems.map((item) => (
                <NavItemLink
                  key={item.href}
                  item={item}
                  activeHref={activeHref}
                  collapsed={false}
                />
              ))}
            </div>
          </div>
        )}

        {/* Footer User Profile */}
        <div className="p-2 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,.06)' }}>
          {profile ? (
            <ProfileBadge
              profile={profile}
              collapsed={collapsed}
              menuOpen={profileMenuOpen}
              onToggleMenu={() => setProfileMenuOpen((open) => !open)}
              onLogout={handleLogout}
            />
          ) : (
            <div className="flex items-center gap-3 p-2">
              <div className="shrink-0 w-8 h-8 rounded-xl animate-pulse bg-white/5" />
              {!collapsed && (
                <div className="space-y-1 flex-1">
                  <div className="h-3 rounded animate-pulse bg-white/5 w-2/3" />
                  <div className="h-2 rounded animate-pulse bg-white/5 w-1/2" />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Close button (Mobile overlay footer) */}
        <button
          className="md:hidden flex items-center justify-center gap-2 p-3 text-xs text-white/40 border-t border-white/5"
          onClick={() => setNavOpen(false)}
        >
          <X size={16} /> Tutup Menu
        </button>
      </aside>

      {/* ── MAIN CONTENT AREA ── */}
      <div
        className={`dashboard-content flex-1 flex flex-col min-w-0 transition-all duration-200 ${mainMargin}`}
      >
        {/* Mobile Top App Bar */}
        <header
          className="md:hidden flex items-center gap-3 px-4 sticky top-0 z-30 border-b border-[var(--border)]"
          style={{
            background: 'var(--panel)',
            minHeight: '56px',
          }}
        >
          <button
            onClick={() => setNavOpen(true)}
            className="p-1.5 -ml-1.5 rounded-lg active:bg-[var(--activepanel)]"
            style={{ color: 'var(--text)' }}
            aria-label="Buka menu"
          >
            <Menu size={20} />
          </button>

          <span
            className="font-bold text-sm tracking-wider uppercase flex-1 truncate"
            style={{ color: 'var(--accent3)' }}
          >
            {currentTitle}
          </span>

          <ChamberSwitcher compact />
        </header>

        {/* Main Content Body */}
        <main className="dashboard-main flex-1 min-w-0 relative z-10 p-4 md:p-6 pb-6">
          <div className="relative z-10">{children}</div>
        </main>
      </div>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <ChamberProvider>
      <DashboardShell>{children}</DashboardShell>
    </ChamberProvider>
  );
}
