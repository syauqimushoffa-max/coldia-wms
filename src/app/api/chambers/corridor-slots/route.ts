import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { chambers, locations, palletSlots } from '@/lib/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { dbErrorResponse } from '@/lib/db/errors';

// Palet lantai koridor: slot rack_number = 0, level = 1, sub = 'K' + pair
// (mis. 'K1-2') supaya tidak bertabrakan dengan slot FL lantai yang sudah ada
// pada unique constraint (chamber_id, rack_number, plong, level, sub),
// maupun antar-koridor. Alamat memakai <KODE-LOKASI>.<KODE-KAMAR> supaya unik
// global (chamber.code tidak unik lintas lokasi — locations.code unik):
//   BYL.C3.CR.1-2.3.A1
// Zone slot: 'corridor:<a>-<b>'. Digambar di dalam strip KORIDOR di peta gudang.

function pairKey(a: string | number, b: string | number) {
  return `${a}-${b}`;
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

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const chamberId = new URL(req.url).searchParams.get('chamber_id');
  if (!chamberId) return NextResponse.json({ error: 'chamber_id wajib diisi' }, { status: 400 });

  const rows = await db
    .select({ zone: palletSlots.zone })
    .from(palletSlots)
    .where(and(eq(palletSlots.chamberId, chamberId), sql`${palletSlots.zone} like 'corridor:%'`));

  const counts: Record<string, number> = {};
  for (const r of rows) {
    const key = String(r.zone ?? '').replace(/^corridor:/, '');
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  return NextResponse.json(counts);
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => null);
  const chamberId = typeof body?.chamber_id === 'string' ? body.chamber_id : '';
  const pair = typeof body?.pair === 'string' ? body.pair.trim() : '';
  const count = Number(body?.count);
  if (!chamberId) return NextResponse.json({ error: 'chamber_id wajib diisi' }, { status: 400 });
  if (!/^[A-Za-z0-9]{1,8}-[A-Za-z0-9]{1,8}$/.test(pair)) {
    return NextResponse.json({ error: 'pair tidak valid (contoh: 1-2 atau A-B)' }, { status: 400 });
  }
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    return NextResponse.json({ error: 'count harus bilangan bulat 1–500' }, { status: 400 });
  }

  const [cham] = await db
    .select({
      id: chambers.id,
      code: chambers.code,
      corridorConfig: chambers.corridorConfig,
      locCode: locations.code,
    })
    .from(chambers)
    .innerJoin(locations, eq(locations.id, chambers.locationId))
    .where(eq(chambers.id, chamberId))
    .limit(1);
  if (!cham) return NextResponse.json({ error: 'Chamber tidak ditemukan' }, { status: 404 });

  const installed = normalizePairs(cham.corridorConfig).map(([a, b]) => pairKey(a, b));
  if (!installed.includes(pair)) {
    return NextResponse.json(
      { error: `Koridor ${pair} belum terpasang di chamber ini` },
      { status: 400 },
    );
  }

  const zone = `corridor:${pair}`;
  try {
    const existingRows = await db
      .select({ id: palletSlots.id, address: palletSlots.address })
      .from(palletSlots)
      .where(and(eq(palletSlots.chamberId, chamberId), eq(palletSlots.zone, zone)));
    // Lewati POSISI yang sudah ada (posisi = segmen terakhir-tapi-satu dari alamat,
    // berakhiran .A1) — supaya slot skema lama (`<KODE>.CR…`) yang sudah ada di
    // produksi juga dikenali, dan tidak dibuat ganda dengan skema baru.
    const existingPos = new Set<number>();
    for (const r of existingRows) {
      const m = String(r.address).match(/CR\.([A-Za-z0-9-]+)\.(\d+)\.A1$/);
      if (m && m[1] === pair) existingPos.add(Number(m[2]));
    }

    const prefix = `${cham.locCode}.${cham.code}`;
    const toInsert = [];
    for (let i = 1; i <= count; i++) {
      if (existingPos.has(i)) continue;
      const address = `${prefix}.CR.${pair}.${i}.A1`;
      toInsert.push({
        chamberId,
        rackId: null,
        rackNumber: 0,
        plong: i,
        level: 1,
        sub: `K${pair}`.slice(0, 16),
        address,
        isOccupied: false,
        itemCount: 0,
        totalQty: 0,
        zone,
        // Formula address_sort: rack*1e8 + plong*1e5 + level*1e3 + subOrdinal(K=11)
        addressSort: i * 100000 + 1000 + 11,
      });
    }
    if (toInsert.length > 0) {
      await db.insert(palletSlots).values(toInsert);
    }
    return NextResponse.json({
      created: toInsert.length,
      existing: existingPos.size,
      zone,
      requested: count,
    });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
