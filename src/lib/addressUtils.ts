import type { Chamber, ChamberLayoutConfig } from "@/types";

export function buildAddress(
  chamber: Chamber,
  components: Record<string, string | number>,
): string {
  const cfg = chamber.layout_config;
  const pre = chamber.location_prefix || "";
  const code = chamber.code;

  switch (cfg?.type) {
    case "legacy":
      return `${code}.${components.rack}.${String(components.plong).padStart(2, "0")}.${components.sub}${components.level}`;

    case "jombang":
      return `${pre}.${code}.${components.rack}${components.level}.B${components.row}`;

    case "bali":
      return `${pre}-${code}.${components.rack}${components.level}.B${components.row}`;

    case "bekasi":
      return `${pre}-${code}.${components.rack}${components.level}.B${components.row}`;

    case "bandung":
      return `${code}.${components.rack}${components.side}.${String(components.level).padStart(2, "0")}.B${components.row}`;

    default:
      return Object.values(components).join(".");
  }
}

export function generateAllAddresses(chamber: Chamber): string[] {
  const cfg = chamber.layout_config;
  if (!cfg) return [];

  const addresses: string[] = [];

  switch (cfg.type) {
    case "legacy": {
      const rawRacks = (cfg.racks || []) as Array<any>;
      const subs = cfg.subs || ["A", "B", "C", "D"];

      for (const rack of rawRacks) {
        if (!rack) continue;
        // Normalisasi: jika rack adalah string, jadikan object dengan id=rack, plongs=cfg.rows||10
        const r = typeof rack === "string"
          ? { id: rack, plongs: (cfg as any).rows || 10 }
          : rack;
        const rackId = r.id != null ? r.id : r.rack ?? r.name ?? "?";
        const plongs = Number(r.plongs) || 0;
        if (!plongs) continue;

        const isFloor = String(rackId).toUpperCase() === "FL";

        if (isFloor) {
          for (let plong = 1; plong <= plongs; plong++) {
            for (const sub of subs) {
              addresses.push(buildAddress(chamber, { rack: rackId, plong, level: 1, sub }));
            }
          }
        } else {
          for (let plong = 1; plong <= plongs; plong++) {
            for (let level = 1; level <= (cfg.levels || 6); level++) {
              for (const sub of subs) {
                addresses.push(buildAddress(chamber, { rack: rackId, plong, level, sub }));
              }
            }
          }
        }
      }
      break;
    }

    case "jombang":
    case "bali":
    case "bekasi": {
      const rawRacks = (cfg.racks || []) as Array<any>;
      const defaultRows = Number((cfg as any).rows) || 10;

      for (const rack of rawRacks) {
        if (!rack) continue;
        // Normalisasi: jika string → {id, rows}; jika object tanpa rows → pakai defaultRows
        const r = typeof rack === "string"
          ? { id: rack, rows: defaultRows }
          : { id: rack.id ?? rack.rack ?? String(rack), rows: Number(rack.rows) || defaultRows };

        if (!r.id) continue;
        const rackIdStr = String(r.id);
        const isFloor = rackIdStr.toUpperCase() === "FL" || rackIdStr.toUpperCase() === "F0";
        const maxLevel = isFloor ? 1 : cfg.levels || 4;

        for (let level = 1; level <= maxLevel; level++) {
          for (let row = 1; row <= r.rows; row++) {
            addresses.push(buildAddress(chamber, { rack: rackIdStr, level, row }));
          }
        }
      }
      break;
    }

    case "bandung": {
      const rawRacks = (cfg.racks || []) as Array<any>;
      const sides = (cfg as any).sides || ["A", "B"];
      const defaultRows = Number((cfg as any).rows) || 10;

      for (const rack of rawRacks) {
        if (!rack) continue;
        const r = typeof rack === "string"
          ? { id: rack, rows: defaultRows }
          : { id: rack.id ?? rack.rack ?? String(rack), rows: Number(rack.rows) || defaultRows };

        if (!r.id) continue;
        const rackIdStr = String(r.id);
        const isFloor = rackIdStr.toUpperCase() === "FL" || rackIdStr.toUpperCase() === "F0";
        const maxLevel = isFloor ? 1 : cfg.levels || 4;

        for (let level = 1; level <= maxLevel; level++) {
          for (const side of sides) {
            for (let row = 1; row <= r.rows; row++) {
              addresses.push(buildAddress(chamber, { rack: rackIdStr, side, level, row }));
            }
          }
        }
      }
      break;
    }
  } // ← closing switch

  return addresses; // ← correctly inside the function
}

export function parseAddress(
  address: string,
  chamberType: string,
): Record<string, string> {
  switch (chamberType) {
    case "legacy": {
      const parts = address.split(".");
      return {
        chamber: parts[0],
        rack: parts[1],
        plong: parts[2],
        sub: parts[3]?.[0] || "",
        level: parts[3]?.slice(1) || "",
      };
    }
    case "jombang": {
      // FG.CS2.{rack}{level}.B{row} — rack bisa "A","FL","F"
      const parts = address.split(".");
      const rackLevel = parts[2] || "";
      const m = rackLevel.match(/^([A-Za-z]+)(\d*)$/);
      const rack = m?.[1] || "";
      const level = m?.[2] || "";
      return {
        prefix: parts[0],
        chamber: parts[1],
        rack,
        level,
        baris: parts[3]?.replace(/\D/g, "") || "",
      };
    }
    case "bali": {
      // BL-CS1.{rack}{level}.B{row}
      const parts = address.split(".");
      const prefixChamber = parts[0]?.split("-") || [];
      const rackLevel = parts[1] || "";
      const m = rackLevel.match(/^([A-Za-z]+)(\d*)$/);
      const rack = m?.[1] || "";
      const level = m?.[2] || "";
      return {
        prefix: prefixChamber[0] || "",
        chamber: prefixChamber[1] || "",
        rack,
        level,
        baris: parts[2]?.replace(/\D/g, "") || "",
      };
    }
    case "bekasi": {
      // BKS-C2.{rack}{level}.B{row}
      const parts = address.split(".");
      const prefixChamber = parts[0]?.split("-") || [];
      const rackLevel = parts[1] || "";
      const m = rackLevel.match(/^([A-Za-z]+)(\d*)$/);
      const rack = m?.[1] || "";
      const level = m?.[2] || "";
      return {
        prefix: prefixChamber[0] || "",
        chamber: prefixChamber[1] || "",
        rack,
        level,
        baris: parts[2]?.replace(/\D/g, "") || "",
      };
    }
    case "bandung": {
      // BDG.<rak><sisi>.<level 2-digit>.B<baris> — mis. BDG.CA.01.B9
      const parts = address.split(".");
      const m1 = (parts[1] || "").match(/^([A-Za-z]+)(.*)$/);
      return {
        chamber: parts[0],
        rack: m1?.[1] || "",
        side: m1?.[2] || "",
        level: String(parseInt((parts[2] || "").replace(/\D/g, ""), 10) || ""),
        baris: parts[3]?.replace(/\D/g, "") || "",
      };
    }
    default:
      return { address };
  }
}

// ── Parsing khusus untuk filter ─────────────────────────────────
// Dipakai oleh filter di Barang Keluar / Putaway / Adjustment / Transfer.
// Hasilnya konsisten dengan key yang dikembalikan getAddressFields()
// (legacy: rack/plong/level/sub; lainnya: rack/level/row).
export function parseAddressForFilter(
  address: string,
  chamberType: string | null | undefined,
): Record<string, string> {
  const parts = (address || '').split('.');
  switch (chamberType) {
    case 'legacy':
      return {
        rack: parts[1] ?? '',
        plong: parts[2] ?? '',
        sub: parts[3]?.[0] ?? '',
        level: parts[3]?.slice(1) ?? '',
      };
    case 'jombang': {
      const m = (parts[2] || '').match(/^([A-Za-z]+)(\d*)$/);
      return {
        rack: m?.[1] ?? '',
        level: m?.[2] ?? '',
        row: (parts[3] || '').replace(/\D/g, ''),
      };
    }
    case 'bali':
    case 'bekasi': {
      const m = (parts[1] || '').match(/^([A-Za-z]+)(\d*)$/);
      return {
        rack: m?.[1] ?? '',
        level: m?.[2] ?? '',
        row: (parts[2] || '').replace(/\D/g, ''),
      };
    }
    case 'bandung': {
      // BDG.<rak><sisi>.<level 2-digit>.B<baris> — mis. BDG.CA.01.B9
      const m1 = (parts[1] || '').match(/^([A-Za-z]+)(.*)$/);
      const m2 = (parts[3] || '').match(/B?(\d+)/i);
      return {
        rack: m1?.[1] ?? '',
        sub: m1?.[2] ?? '',
        level: String(parseInt(parts[2] || '0', 10) || ''),
        row: m2?.[1] ?? '',
      };
    }
    default:
      return {};
  }
}

// Cocokkan satu alamat terhadap filter (key harus = value). Filter kosong
// dianggap cocok. Aman untuk alamat apa pun — key tak dikenal diabaikan sama
// dengan perbandingan string biasa.
export function matchAddressFilter(
  address: string,
  chamberType: string | null | undefined,
  filters: Record<string, string>,
): boolean {
  const parsed = parseAddressForFilter(address, chamberType);
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue;
    if ((parsed[key] ?? '') !== value) return false;
  }
  return true;
}

// ── Dinamis dari data slots ──────────────────────────────────
export function getAddressFields(
  chamberType: string | null,
  slots?: Array<{ address: string }>,
): Array<{
  key: string;
  label: string;
  opts: string[];
}> {
  function extractComponents(slots: Array<{ address: string }>, type: string) {
    const racks = new Set<string>();
    const plongs = new Set<string>();
    const levels = new Set<string>();
    const subs = new Set<string>();
    const rows = new Set<string>();

    slots.forEach((s) => {
      const addr = s.address;
      const parts = addr.split(".");

      switch (type) {
        case "legacy": {
          if (parts[1]) racks.add(parts[1]);
          if (parts[2]) plongs.add(parts[2]);
          if (parts[3]) {
            subs.add(parts[3][0]);
            levels.add(parts[3].slice(1));
          }
          break;
        }
        case "jombang": {
          if (parts[2]) {
            const m = parts[2].match(/^([A-Za-z]+)(\d*)$/);
            if (m) {
              racks.add(m[1]);
              levels.add(m[2]);
            }
          }
          if (parts[3]) rows.add(parts[3].replace(/\D/g, ""));
          break;
        }
        case "bali": {
          if (parts[1]) {
            const m = parts[1].match(/^([A-Za-z]+)(\d*)$/);
            if (m) {
              racks.add(m[1]);
              levels.add(m[2]);
            }
          }
          if (parts[2]) rows.add(parts[2].replace(/\D/g, ""));
          break;
        }
        case "bekasi": {
          if (parts[1]) {
            const m = parts[1].match(/^([A-Za-z]+)(\d*)$/);
            if (m) {
              racks.add(m[1]);
              levels.add(m[2]);
            }
          }
          if (parts[2]) rows.add(parts[2].replace(/\D/g, ""));
          break;
        }
        case "bandung": {
          // BDG.<rak><sisi>.<level 2-digit>.B<baris> — mis. BDG.CA.01.B9
          if (parts[1]) {
            const m = parts[1].match(/^([A-Za-z]+)(.*)$/);
            if (m) {
              racks.add(m[1]);
              if (m[2]) subs.add(m[2]);
            }
          }
          const lvl = parseInt((parts[2] || '').replace(/\D/g, ''), 10);
          if (!isNaN(lvl)) levels.add(String(lvl));
          if (parts[3]) {
            const m = parts[3].match(/^B(\d+)$/i);
            if (m) rows.add(m[1]);
          }
          break;
        }
      }
    });

    return { racks, plongs, levels, subs, rows };
  }

  function sortedArr(set: Set<string>): string[] {
    return Array.from(set).sort((a, b) => {
      const na = Number(a),
        nb = Number(b);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return a.localeCompare(b);
    });
  }

  if (slots && slots.length > 0 && chamberType) {
    const { racks, plongs, levels, subs, rows } = extractComponents(
      slots,
      chamberType,
    );

    switch (chamberType) {
      case "legacy":
        return [
          { key: "rack", label: "Rak", opts: sortedArr(racks) },
          { key: "plong", label: "Plong", opts: sortedArr(plongs) },
          { key: "level", label: "Level", opts: sortedArr(levels) },
          { key: "sub", label: "Sub", opts: sortedArr(subs) },
        ];
      case "jombang":
      case "bali":
        return [
          { key: "rack", label: "Rak", opts: sortedArr(racks) },
          { key: "level", label: "Tingkat", opts: sortedArr(levels) },
          { key: "row", label: "Baris", opts: sortedArr(rows) },
        ];
      case "bekasi":
        return [
          { key: "rack", label: "Rak", opts: sortedArr(racks) },
          { key: "level", label: "Tingkat", opts: sortedArr(levels) },
          { key: "row", label: "Baris", opts: sortedArr(rows) },
        ];
      case "bandung": {
        const fields = [
          { key: "rack", label: "Rak", opts: sortedArr(racks) },
        ];
        if (subs.size > 0) {
          fields.push({ key: "sub", label: "Sisi", opts: sortedArr(subs) });
        }
        fields.push(
          { key: "level", label: "Tingkat", opts: sortedArr(levels) },
          { key: "row", label: "Baris", opts: sortedArr(rows) },
        );
        return fields;
      }
      default:
        return [];
    }
  }

  // Fallback hardcode
  switch (chamberType) {
    case "legacy":
      return [
        { key: "rack", label: "Rak", opts: ["1", "2", "3", "4"] },
        {
          key: "plong",
          label: "Plong",
          opts: Array.from({ length: 11 }, (_, i) => String(i + 1)),
        },
        { key: "level", label: "Level", opts: ["1", "2", "3", "4", "5", "6"] },
        { key: "sub", label: "Sub", opts: ["A", "B", "C", "D"] },
      ];
    case "jombang":
    case "bali":
      return [
        {
          key: "rack",
          label: "Rak",
          opts: ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"],
        },
        {
          key: "level",
          label: "Tingkat",
          opts: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
        },
        {
          key: "row",
          label: "Baris",
          opts: Array.from({ length: 20 }, (_, i) => String(i + 1)),
        },
      ];
    case "bandung":
      return [
        {
          key: "rack",
          label: "Lorong",
          opts: ["A", "B", "C", "D", "E", "F", "G", "H"],
        },
        { key: "sub", label: "Sisi", opts: ["A", "B"] },
        {
          key: "level",
          label: "Tingkat",
          opts: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
        },
        {
          key: "row",
          label: "Baris",
          opts: Array.from({ length: 20 }, (_, i) => String(i + 1)),
        },
      ];
    default:
      return [];
  }
}
