'use client';
import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import type { Location, Chamber } from '@/types';

interface ChamberContextValue {
  locations: Location[];
  chambers: Chamber[];
  activeLocation: Location | null;
  activeChamber: Chamber | null;
  setActiveLocation: (loc: Location) => void;
  setActiveChamber: (ch: Chamber) => void;
  loading: boolean;
  chamberLabel: string;
  warehouseCode: string;
  userRole: string;
  userLocationId: string | null;
  userLocationIds: string[];
  canAccess: (feature: 'products' | 'admin' | 'any') => boolean;
}

const ChamberContext = createContext<ChamberContextValue | null>(null);

const LS_LOC = 'wms_active_location';
const LS_CH = 'wms_active_chamber';

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  const body = await response.text();
  let data: unknown;

  try {
    data = JSON.parse(body);
  } catch {
    throw new Error(`Gagal memuat ${url}: server mengirim respons tidak valid`);
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${response.status}`;
    throw new Error(`Gagal memuat ${url}: ${message}`);
  }

  return data as T;
}

export function ChamberProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();

  const [locations, setLocations] = useState<Location[]>([]);
  const [chambers, setChambers] = useState<Chamber[]>([]);
  const [activeLocation, setActiveLocation] = useState<Location | null>(null);
  const [activeChamber, setActiveChamber] = useState<Chamber | null>(null);
  const [loading, setLoading] = useState(true);
  const [userRole, setUserRole] = useState('');
  const [userLocationId, setUserLocationId] = useState<string | null>(null);
  const [userLocationIds, setUserLocationIds] = useState<string[]>([]);

  useEffect(() => {
    if (status === 'loading') return;

    async function init() {
      const sessionUser = session?.user as any;
      const profileRole = sessionUser?.role || 'operator';
      const profileLocationId = sessionUser?.locationId || null;
      const rawIds: unknown = sessionUser?.locationIds;
      const allowedIds = Array.isArray(rawIds)
        ? rawIds.filter((v): v is string => typeof v === 'string')
        : profileLocationId
          ? [profileLocationId]
          : [];
      setUserRole(profileRole);
      setUserLocationId(profileLocationId);
      setUserLocationIds(allowedIds);

      try {
        const [locsData, chsData] = await Promise.all([
          fetchJson<Location[]>('/api/locations'),
          fetchJson<Chamber[]>('/api/chambers'),
        ]);

        const allLocs: Location[] = locsData || [];
        const allChs: Chamber[] = chsData || [];

        const isRestricted = profileRole !== 'superadmin' && allowedIds.length > 0;

        const allowedLocs = isRestricted
          ? allLocs.filter((l) => allowedIds.includes(l.id))
          : allLocs;

        const allowedChs = (isRestricted
          ? allChs.filter((c) => allowedIds.includes(c.location_id))
          : allChs
        ).filter((c) => c.is_active !== false);

        setLocations(allowedLocs);
        setChambers(allowedChs);

        const savedLocId = localStorage.getItem(LS_LOC);
        const savedChId = localStorage.getItem(LS_CH);

        const loc = allowedLocs.find((l) => l.id === savedLocId) || allowedLocs[0] || null;
        const ch =
          allowedChs.find((c) => c.id === savedChId && c.location_id === loc?.id) ||
          allowedChs.find((c) => c.location_id === loc?.id) ||
          null;

        setActiveLocation(loc);
        setActiveChamber(ch);
      } finally {
        setLoading(false);
      }
    }
    init().catch((error) => {
      console.error('Gagal menginisialisasi lokasi dan chamber:', error);
    });
  }, [session, status]);

  function handleSetLocation(loc: Location) {
    if (userRole !== 'superadmin' && userLocationIds.length > 0 && !userLocationIds.includes(loc.id))
      return;
    setActiveLocation(loc);
    localStorage.setItem(LS_LOC, loc.id);
    const firstCh = chambers.find((c) => c.location_id === loc.id && c.is_active !== false) || null;
    setActiveChamber(firstCh);
    if (firstCh) localStorage.setItem(LS_CH, firstCh.id);
  }

  function handleSetChamber(ch: Chamber) {
    if (
      userRole !== 'superadmin' &&
      userLocationIds.length > 0 &&
      !userLocationIds.includes(ch.location_id)
    )
      return;
    setActiveChamber(ch);
    localStorage.setItem(LS_CH, ch.id);
  }

  const canAccess = useCallback(
    (feature: 'products' | 'admin' | 'any'): boolean => {
      if (loading) return false;
      switch (userRole) {
        case 'superadmin':
          return true;
        case 'supervisor':
        case 'admin':
          return feature === 'any';
        case 'operator':
          return feature === 'any';
        default:
          return false;
      }
    },
    [loading, userRole],
  );

  const chamberLabel =
    activeLocation && activeChamber ? `${activeLocation.name} — ${activeChamber.code}` : '—';

  const warehouseCode =
    activeLocation && activeChamber ? `${activeLocation.code}-${activeChamber.code}` : '';

  return (
    <ChamberContext.Provider
      value={{
        locations,
        chambers,
        activeLocation,
        activeChamber,
        setActiveLocation: handleSetLocation,
        setActiveChamber: handleSetChamber,
        loading,
        chamberLabel,
        warehouseCode,
        userRole,
        userLocationId,
        userLocationIds,
        canAccess,
      }}
    >
      {children}
    </ChamberContext.Provider>
  );
}

export function useChamber() {
  const ctx = useContext(ChamberContext);
  if (!ctx) throw new Error('useChamber harus dipakai di dalam ChamberProvider');
  return ctx;
}

export function useLocation() {
  const { locations, activeLocation, setActiveLocation } = useChamber();
  return { locations, activeLocation, setActiveLocation };
}
