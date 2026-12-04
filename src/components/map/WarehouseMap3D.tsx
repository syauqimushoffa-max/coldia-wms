'use client';

import { useMemo, useRef, useState, useEffect } from 'react';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, Html } from '@react-three/drei';
import * as THREE from 'three';
import { DEFAULT_MAP_COLORS, type MapColors } from '@/lib/mapColors';

// ─── Tipe data slot — sengaja dideklarasikan ulang persis sama bentuknya
// dengan SlotMapEx/SlotItem di map/page.tsx (bukan di-import), supaya tidak
// terjadi circular import (page.tsx akan meng-import komponen ini). Karena
// TypeScript pakai structural typing, kedua tipe ini tetap saling kompatibel
// selama bentuknya identik. ───────────────────────────────────────────────
export type Slot3DItem = {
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
};

export type Slot3D = {
  id: string;
  rack_id: string;
  rack_number: number;
  plong: number;
  level: number;
  sub: string;
  address: string;
  is_occupied: boolean;
  serial_no: string | null;
  product_name: string | null;
  qty: number | null;
  unit: string | null;
  exp_date: string | null;
  category_name: string | null;
  category_color: string | null;
  sku?: string | null;
  created_by_name?: string | null;
  inventories: Slot3DItem[];
  total_qty: number;
  item_count: number;
};

interface WarehouseMap3DProps {
  slots: Slot3D[];
  racks: { id: number | string; plongs: number }[];
  filter: number | string | 'all';
  chamberLabel: string;
  layoutType?: string;
  filterProd: string;
  highlightedSlotIds: Set<string>;
  selectedId: string | number | null;
  onSelectSlot: (slot: Slot3D) => void;
  onHoverSlot: (payload: { slot: Slot3D; x: number; y: number } | null) => void;
  getRackLabel: (rackId: number | string) => string | number;
  corridorPairs?: Array<[number | string, number | string]>;
  mapColors?: MapColors;
}

// ── Spacing konstan tata letak 3D ───────────────────────────────────────────
const PLONG_SPACING = 1.1;
const LEVEL_HEIGHT = 1.1;
const SUB_DEPTH = 1.1;
const CORRIDOR_EXTRA_GAP = 4;

// Ukuran kotak slot tetap (tidak ikut membesar saat jarak dilebarkan).
const BOX_WIDTH = PLONG_SPACING * 0.82;
const BOX_HEIGHT = LEVEL_HEIGHT * 0.72;
const BOX_DEPTH = SUB_DEPTH * 0.8;

// Format legacy: 1 plong dibagi 4 sub-slot (A–D), jadi jarak antar plong (sumbu X)
// dan antar slot (sumbu Z) dilebarkan supaya kotaknya tidak menempel.
const LEGACY_PLONG_SPACING = 1.7;
const LEGACY_SUB_DEPTH = 1.5;

// Pasangan rak yang diapit koridor per chamber — sama dengan logika di page.tsx
const KORIDOR_PAIRS: Record<string, Array<[number | string, number | string]>> = {
  bekasi: [
    [1, 2],
    [4, 5],
    [8, 9],
  ],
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
  jombang: [
    [1, 2],
    [5, 6],
  ],
};

function readCssColor(varName: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return val || fallback;
}

type BoxSpec = {
  key: string;
  slot: Slot3D;
  x: number;
  y: number;
  z: number;
  isFloor: boolean;
};

function CameraRig({ target, distance }: { target: THREE.Vector3; distance: number }) {
  const { camera } = useThree();
  useEffect(() => {
    camera.position.set(
      target.x + distance * 0.7,
      target.y + distance * 0.55,
      target.z + distance * 0.9,
    );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function SlotBox({
  spec,
  colors,
  isSelected,
  isHighlight,
  onSelectSlot,
  onHoverSlot,
}: {
  spec: BoxSpec;
  colors: {
    empty: string;
    occ: string;
    accent: string;
    highlight: string;
    selected: string;
    floorOcc: string;
    floorEmpty: string;
  };
  isSelected: boolean;
  isHighlight: boolean;
  onSelectSlot: (slot: Slot3D) => void;
  onHoverSlot: (payload: { slot: Slot3D; x: number; y: number } | null) => void;
}) {
  const { slot, x, y, z, isFloor } = spec;
  const occ = slot.is_occupied;

  let color = colors.empty;
  let opacity = 0.5;
  let emissive = '#d7b056';
  let emissiveIntensity = 0;

  if (isSelected) {
    color = colors.selected;
    opacity = 0.9;
    emissive = colors.selected;
    emissiveIntensity = 0.5;
  } else if (isHighlight) {
    color = colors.highlight;
    opacity = 0.95;
    emissive = colors.highlight;
    emissiveIntensity = 0.4;
  } else if (isFloor && occ) {
    color = colors.floorOcc;
    opacity = 0.85;
  } else if (isFloor && !occ) {
    color = colors.floorEmpty;
    opacity = 0.12;
  } else if (occ) {
    color = colors.occ;
    opacity = 0.9;
  }

  const width = BOX_WIDTH;
  const height = BOX_HEIGHT;
  const depth = BOX_DEPTH;

  return (
    <mesh
      position={[x, y, z]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelectSlot(slot);
      }}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
        onHoverSlot({ slot, x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e: ThreeEvent<PointerEvent>) => {
        onHoverSlot({ slot, x: e.clientX, y: e.clientY });
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
        onHoverSlot(null);
      }}
    >
      <boxGeometry args={[width, height, depth]} />
      <meshStandardMaterial
        color={color}
        transparent
        opacity={opacity}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
        roughness={0.5}
        metalness={0.1}
      />
      <lineSegments>
        <edgesGeometry args={[new THREE.BoxGeometry(width, height, depth)]} />
        <lineBasicMaterial
          color={isSelected || isHighlight ? color : colors.accent}
          transparent
          opacity={0.5}
        />
      </lineSegments>
    </mesh>
  );
}

function RackLabel({ x, z, label }: { x: number; z: number; label: string | number }) {
  return (
    <Html position={[x, 8, z]} center distanceFactor={18} occlude={false}>
      <div
        style={{
          background: 'rgba(15,23,42,.85)',
          border: '1px solid rgb(var(--accent-rgb) / .4)',
          color: '#cde8ff',
          fontSize: '50px',
          fontWeight: 800,
          letterSpacing: '0.05em',
          padding: '2px 8px',
          borderRadius: '4px',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        }}
      >
        {label}
      </div>
    </Html>
  );
}

export default function WarehouseMap3D({
  slots,
  racks,
  filter,
  chamberLabel,
  layoutType,
  filterProd,
  highlightedSlotIds,
  selectedId,
  onSelectSlot,
  onHoverSlot,
  getRackLabel,
  corridorPairs,
  mapColors,
}: WarehouseMap3DProps) {
  const colors = useMemo(
    () => {
      const p = mapColors ?? DEFAULT_MAP_COLORS;
      return {
        empty: readCssColor('--AA3', '#040c14'),
        occ: p.occupied,
        accent: p.occupiedBorder,
        highlight: p.highlight,
        selected: p.selected,
        floorOcc: p.floorOcc,
        floorEmpty: p.floorEmpty,
      };
    },
    [mapColors],
  );

  const visibleRacks = filter === 'all' ? racks : racks.filter((r) => r.id === filter);
  const isLegacy = layoutType === 'legacy';
  const rackGap = isLegacy ? 3.9 : 1.1;
  const plongSpacing = isLegacy ? LEGACY_PLONG_SPACING : PLONG_SPACING;
  const subDepth = isLegacy ? LEGACY_SUB_DEPTH : SUB_DEPTH;

  const { boxes, center, radius, rackLabels } = useMemo(() => {
    const label = chamberLabel.toLowerCase();
    let pairs: Array<[number | string, number | string]>;
    if (corridorPairs !== undefined) {
      pairs = corridorPairs;
    } else if (label.includes('bekasi')) pairs = KORIDOR_PAIRS.bekasi;
    else if (label.includes('boyolali')) pairs = KORIDOR_PAIRS.boyolali;
    else if (label.includes('bandung')) pairs = KORIDOR_PAIRS.bandung;
    else if (label.includes('jombang')) pairs = KORIDOR_PAIRS.jombang;
    else pairs = [];

    let zCursor = 0;
    const specs: BoxSpec[] = [];
    const labels: { x: number; z: number; label: string | number }[] = [];

    visibleRacks.forEach((rack, ri) => {
      if (ri > 0) {
        const prevId = visibleRacks[ri - 1].id;
        const isCorridor = pairs.some(
          ([p, c]) => String(prevId) === String(p) && String(rack.id) === String(c),
        );
        zCursor += rackGap + (isCorridor ? CORRIDOR_EXTRA_GAP : 0);
      }

      const rackSlots = slots.filter((s) => s.rack_number === rack.id);
      const plongs = Array.from(new Set(rackSlots.map((s) => s.plong))).sort((a, b) => a - b);

      let maxPlongX = 0;
      plongs.forEach((plong, pi) => {
        const x = pi * plongSpacing;
        maxPlongX = Math.max(maxPlongX, x);
        const plongSlots = rackSlots.filter((s) => s.plong === plong);
        const levels = Array.from(new Set(plongSlots.map((s) => s.level))).sort((a, b) => a - b);
        levels.forEach((level, li) => {
          const y = li * LEVEL_HEIGHT;
          const subs = plongSlots
            .filter((s) => s.level === level)
            .sort((a, b) => a.sub.localeCompare(b.sub));
          subs.forEach((slot, si) => {
            const z = zCursor + si * subDepth;
            const isFloor = slot.address
              ? slot.address.split('.')[1]?.toUpperCase() === 'FL'
              : false;
            specs.push({ key: String(slot.id), slot, x, y, z, isFloor });
          });
        });
      });

      labels.push({ x: maxPlongX / 2, z: zCursor, label: getRackLabel(rack.id) });
      zCursor += subDepth; // ruang minimal depth rak ini sebelum rak berikutnya
    });

    if (specs.length === 0) {
      return { boxes: specs, center: new THREE.Vector3(0, 0, 0), radius: 6, rackLabels: labels };
    }

    const box = new THREE.Box3();
    specs.forEach((s) => box.expandByPoint(new THREE.Vector3(s.x, s.y, s.z)));
    const c = new THREE.Vector3();
    box.getCenter(c);
    const size = new THREE.Vector3();
    box.getSize(size);
    const r = Math.max(size.x, size.y, size.z, 4) * 1.2;

    return { boxes: specs, center: c, radius: r, rackLabels: labels };
  }, [slots, visibleRacks, chamberLabel, getRackLabel, corridorPairs, rackGap, plongSpacing, subDepth]);

  if (boxes.length === 0) {
    return (
      <div className="p-8 text-center" style={{ color: 'var(--text)' }}>
        Tidak ada data slot untuk chamber ini.
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '600px', background: 'var(--header)' }}>
      <Canvas gl={{ antialias: true }} dpr={[1, 1.5]}>
        <CameraRig target={center} distance={radius} />
        <OrbitControls target={center} makeDefault enableDamping dampingFactor={0.08} />
        <ambientLight intensity={0.65} />
        <directionalLight
          position={[center.x + radius, center.y + radius, center.z + radius]}
          intensity={0.8}
        />
        <directionalLight
          position={[center.x - radius, center.y + radius * 0.5, center.z - radius]}
          intensity={0.3}
        />

        {/* Lantai */}
        <gridHelper
          args={[radius * 3, 24, colors.accent, colors.floorOcc]}
          position={[center.x, -0.6, center.z]}
        />

        {rackLabels.map((l, i) => (
          <RackLabel key={i} x={l.x} z={l.z} label={l.label} />
        ))}

        {boxes.map((spec) => (
          <SlotBox
            key={spec.key}
            spec={spec}
            colors={colors}
            isSelected={selectedId != null && String(selectedId) === String(spec.slot.id)}
            isHighlight={!!filterProd && highlightedSlotIds.has(spec.slot.id)}
            onSelectSlot={onSelectSlot}
            onHoverSlot={onHoverSlot}
          />
        ))}
      </Canvas>
    </div>
  );
}
