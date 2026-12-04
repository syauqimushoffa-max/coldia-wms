import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { chambers, locations, palletSlots, chamberSetupLogs } from '@/lib/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const locationId = searchParams.get('location_id');
  const activeOnly = searchParams.get('active') === 'true';

  const query = db
    .select({
      id: chambers.id,
      code: chambers.code,
      name: chambers.name,
      tempRange: chambers.tempRange,
      locationId: chambers.locationId,
      addressFormat: chambers.addressFormat,
      locationPrefix: chambers.locationPrefix,
      layoutConfig: chambers.layoutConfig,
      corridorConfig: chambers.corridorConfig,
      isActive: chambers.isActive,
      locationName: locations.name,
      locationCode: locations.code,
    })
    .from(chambers)
    .leftJoin(locations, eq(chambers.locationId, locations.id))
    .orderBy(
      locations.name,
      sql`COALESCE(NULLIF(regexp_replace(${chambers.code}, '[^0-9]', '', 'g'), ''), '0')::integer`,
    );

  const conditions = [];
  if (locationId) conditions.push(eq(chambers.locationId, locationId));
  if (activeOnly) conditions.push(eq(chambers.isActive, true));
  if (conditions.length > 0) {
    const rows = await query.where(and(...conditions));
    return NextResponse.json(toSnake(rows));
  }

  const rows = await query;
  return NextResponse.json(toSnake(rows));
}

// Dipakai halaman Admin — Setup Chamber ("+ Tambah Chamber").
export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const locationId = String(body?.location_id || '').trim();
  const code = String(body?.code || '')
    .trim()
    .toUpperCase();
  const name = body?.name ? String(body.name).trim() : null;
  const tempRange = body?.temp_range ? String(body.temp_range).trim() : null;

  if (!locationId || !code) {
    return NextResponse.json({ error: 'Lokasi dan kode chamber wajib diisi' }, { status: 400 });
  }

  const [locExists] = await db
    .select({ id: locations.id })
    .from(locations)
    .where(eq(locations.id, locationId))
    .limit(1);
  if (!locExists) {
    return NextResponse.json({ error: 'Lokasi tidak ditemukan' }, { status: 400 });
  }

  const dup = await db
    .select({ id: chambers.id })
    .from(chambers)
    .where(and(eq(chambers.locationId, locationId), eq(chambers.code, code)))
    .limit(1);
  if (dup.length > 0) {
    return NextResponse.json(
      { error: `Chamber "${code}" sudah ada di lokasi ini` },
      { status: 409 },
    );
  }

  const [row] = await db.insert(chambers).values({ locationId, code, name, tempRange }).returning();
  return NextResponse.json(toSnake(row));
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const { id, ...data } = body || {};
  if (!id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });

  const updateData = toCamel(data);
  if (Object.prototype.hasOwnProperty.call(data, 'layout_config')) {
    updateData.layoutConfig = data.layout_config;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'corridor_config')) {
    updateData.corridorConfig = data.corridor_config;
  }

  const [row] = await db.update(chambers).set(updateData).where(eq(chambers.id, id)).returning();
  if (!row) return NextResponse.json({ error: 'Chamber tidak ditemukan' }, { status: 404 });

  return NextResponse.json(toSnake(row), {
    headers: { 'Cache-Control': 'no-store' },
  });
}

// Hapus chamber — diblokir kalau masih ada slot yang terisi (ada barang),
// supaya tidak ada inventory yang tiba-tiba kehilangan referensi chamber-nya
// tanpa disadari. chamber_setup_logs dibersihkan dulu di transaksi yang sama
// karena FK-nya NOT NULL tanpa cascade.
export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const id = body?.id as string | undefined;
  if (!id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });

  const [cham] = await db
    .select({ id: chambers.id })
    .from(chambers)
    .where(eq(chambers.id, id))
    .limit(1);
  if (!cham) return NextResponse.json({ error: 'Chamber tidak ditemukan' }, { status: 404 });

  const [{ count: occupiedCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(palletSlots)
    .where(and(eq(palletSlots.chamberId, id), eq(palletSlots.isOccupied, true)));

  if (occupiedCount > 0) {
    return NextResponse.json(
      {
        error: `Chamber masih punya ${occupiedCount} slot terisi. Kosongkan dulu sebelum dihapus.`,
      },
      { status: 409 },
    );
  }

  await db.transaction(async (tx) => {
    await tx.delete(chamberSetupLogs).where(eq(chamberSetupLogs.chamberId, id));
    await tx.delete(chambers).where(eq(chambers.id, id));
  });

  return NextResponse.json({ success: true });
}
