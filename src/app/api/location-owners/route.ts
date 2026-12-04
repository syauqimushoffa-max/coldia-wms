import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, asc, eq, gt, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { dbErrorResponse } from '@/lib/db/errors';
import {
  chambers,
  deliveryOrders,
  inventory,
  locationOwners,
  locations,
  owners,
} from '@/lib/db/schema';
import { linkOwnerToLocation } from '@/lib/locationOwners';

export const dynamic = 'force-dynamic';

// GET /api/location-owners[?location_id=...]
// Daftar pemilik yang terpasang di lokasi (termasuk yang nonaktif, untuk panel
// Setup Chamber). Tanpa location_id = semua lokasi.
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const locationId = new URL(req.url).searchParams.get('location_id');
  const rows = await db
    .select({
      location_id: locationOwners.locationId,
      owner_id: locationOwners.ownerId,
      is_default: locationOwners.isDefault,
      owner_code: owners.code,
      owner_name: owners.name,
      owner_color: owners.color,
      owner_is_active: owners.isActive,
      owner_is_global_default: owners.isDefault,
    })
    .from(locationOwners)
    .innerJoin(owners, eq(owners.id, locationOwners.ownerId))
    .where(locationId ? eq(locationOwners.locationId, locationId) : undefined)
    .orderBy(asc(owners.name));
  return NextResponse.json(rows);
}

// POST { location_id, owner_id } — pasang pemilik yang sudah ada ke sebuah lokasi.
export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const locationId = String(body?.location_id || '').trim();
  const ownerId = String(body?.owner_id || '').trim();
  if (!locationId || !ownerId) {
    return NextResponse.json({ error: 'location_id dan owner_id wajib diisi' }, { status: 400 });
  }

  const [loc] = await db.select({ id: locations.id }).from(locations).where(eq(locations.id, locationId));
  if (!loc) return NextResponse.json({ error: 'Lokasi tidak ditemukan' }, { status: 404 });
  const [own] = await db.select({ id: owners.id }).from(owners).where(eq(owners.id, ownerId));
  if (!own) return NextResponse.json({ error: 'Pemilik tidak ditemukan' }, { status: 404 });

  try {
    await linkOwnerToLocation(db, locationId, ownerId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

// PATCH { location_id, owner_id, is_default: true } — jadikan default lokasi.
export async function PATCH(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const locationId = String(body?.location_id || '').trim();
  const ownerId = String(body?.owner_id || '').trim();
  if (!locationId || !ownerId) {
    return NextResponse.json({ error: 'location_id dan owner_id wajib diisi' }, { status: 400 });
  }
  if (body?.is_default !== true) {
    return NextResponse.json(
      { error: 'Untuk mengganti default, pilih pemilik lain lalu jadikan default.' },
      { status: 400 },
    );
  }

  try {
    const res = await db.transaction(async (tx) => {
      const [link] = await tx
        .select({ ownerId: locationOwners.ownerId })
        .from(locationOwners)
        .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.ownerId, ownerId)));
      if (!link) return { error: 'Pemilik belum terpasang di lokasi ini', status: 404 };

      const [own] = await tx.select({ isActive: owners.isActive }).from(owners).where(eq(owners.id, ownerId));
      if (!own?.isActive) return { error: 'Pemilik nonaktif tidak bisa jadi default', status: 400 };

      // Lepas default lama dulu supaya unique index (1 default / lokasi) tidak bentrok.
      await tx
        .update(locationOwners)
        .set({ isDefault: false })
        .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.isDefault, true)));
      await tx
        .update(locationOwners)
        .set({ isDefault: true })
        .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.ownerId, ownerId)));
      return { ok: true };
    });
    if ('error' in res) return NextResponse.json({ error: res.error }, { status: res.status });
    return NextResponse.json({ success: true });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

// DELETE { location_id, owner_id } — lepas pemilik dari lokasi.
// Diblok bila pemilik itu masih punya stok / DO aktif di lokasi tsb.
export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const locationId = String(body?.location_id || '').trim();
  const ownerId = String(body?.owner_id || '').trim();
  if (!locationId || !ownerId) {
    return NextResponse.json({ error: 'location_id dan owner_id wajib diisi' }, { status: 400 });
  }

  const [link] = await db
    .select({ isDefault: locationOwners.isDefault })
    .from(locationOwners)
    .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.ownerId, ownerId)));
  if (!link) return NextResponse.json({ error: 'Pemilik belum terpasang di lokasi ini' }, { status: 404 });

  if (link.isDefault) {
    const [other] = await db
      .select({ ownerId: locationOwners.ownerId })
      .from(locationOwners)
      .where(and(eq(locationOwners.locationId, locationId), ne(locationOwners.ownerId, ownerId)))
      .limit(1);
    if (other) {
      return NextResponse.json(
        { error: 'Ini pemilik default lokasi. Jadikan pemilik lain default dulu sebelum melepasnya.' },
        { status: 409 },
      );
    }
  }

  const chamberRows = await db
    .select({ id: chambers.id })
    .from(chambers)
    .where(eq(chambers.locationId, locationId));
  const chamberIds = chamberRows.map((c) => c.id);

  if (chamberIds.length > 0) {
    const [{ count: stockCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(inventory)
      .where(
        and(
          inArray(inventory.chamberId, chamberIds),
          eq(inventory.ownerId, ownerId),
          gt(inventory.qty, 0),
        ),
      );
    if (stockCount > 0) {
      return NextResponse.json(
        { error: `Pemilik ini masih punya ${stockCount} baris stok di lokasi ini. Habiskan/pindahkan dulu.` },
        { status: 409 },
      );
    }

    const [{ count: doCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(deliveryOrders)
      .where(
        and(
          inArray(deliveryOrders.chamberId, chamberIds),
          eq(deliveryOrders.ownerId, ownerId),
          notInArray(deliveryOrders.status, ['executed', 'cancelled']),
        ),
      );
    if (doCount > 0) {
      return NextResponse.json(
        { error: `Pemilik ini masih punya ${doCount} DO aktif di lokasi ini. Selesaikan/batalkan dulu.` },
        { status: 409 },
      );
    }
  }

  try {
    await db
      .delete(locationOwners)
      .where(and(eq(locationOwners.locationId, locationId), eq(locationOwners.ownerId, ownerId)));
    return NextResponse.json({ success: true });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

