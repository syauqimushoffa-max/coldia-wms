import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { locations, chambers, owners } from '@/lib/db/schema';
import { linkOwnerToLocation } from '@/lib/locationOwners';
import { eq, sql } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await db.select().from(locations).orderBy(locations.name);
  return NextResponse.json(toSnake(rows));
}

// Dipakai halaman Admin — Setup Chamber ("+ Tambah Lokasi").
export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const code = String(body?.code || '')
    .trim()
    .toUpperCase();
  const name = String(body?.name || '').trim();
  const address = body?.address ? String(body.address).trim() : null;

  if (!code || !name) {
    return NextResponse.json({ error: 'Kode dan nama lokasi wajib diisi' }, { status: 400 });
  }

  const dup = await db
    .select({ id: locations.id })
    .from(locations)
    .where(eq(locations.code, code))
    .limit(1);
  if (dup.length > 0) {
    return NextResponse.json({ error: `Kode lokasi "${code}" sudah dipakai` }, { status: 409 });
  }

  const row = await db.transaction(async (tx) => {
    const [created] = await tx.insert(locations).values({ code, name, address }).returning();
    // Lokasi baru langsung punya pemilik default supaya inbound tidak
    // buntu; pemilik lain dipasang lewat panel "Pemilik Barang per Lokasi".
    const [defOwner] = await tx
      .select({ id: owners.id })
      .from(owners)
      .where(eq(owners.isDefault, true))
      .limit(1);
    if (defOwner) await linkOwnerToLocation(tx, created.id, defOwner.id);
    return created;
  });
  return NextResponse.json(toSnake(row));
}

// Hapus lokasi — hanya boleh kalau sudah tidak ada chamber yang menempel,
// supaya tidak ada chamber "yatim" yang location_id-nya mengacu ke lokasi
// yang sudah tidak ada.
export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const id = body?.id as string | undefined;
  if (!id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(chambers)
    .where(eq(chambers.locationId, id));

  if (count > 0) {
    return NextResponse.json(
      { error: `Lokasi ini masih punya ${count} chamber. Hapus atau pindahkan chamber-nya dulu.` },
      { status: 409 },
    );
  }

  await db.delete(locations).where(eq(locations.id, id));
  return NextResponse.json({ success: true });
}
