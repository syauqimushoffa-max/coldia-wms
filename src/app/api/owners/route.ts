import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { and, asc, eq, getTableColumns } from 'drizzle-orm';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { dbErrorResponse } from '@/lib/db/errors';
import { locationOwners, owners } from '@/lib/db/schema';
import { linkOwnerToLocation } from '@/lib/locationOwners';
import { isHexColor } from '@/lib/ownerColor';
import { toSnake } from '@/lib/utils';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const params = new URL(req.url).searchParams;
  const activeOnly = params.get('active') === 'true';
  const locationId = params.get('location_id');

  // Dengan location_id: hanya pemilik yang terpasang di lokasi itu, dan
  // `is_default` di respons berarti "default untuk lokasi ini" (bukan default
  // global), supaya form yang memilih `is_default` otomatis ikut aturan lokasi.
  if (locationId) {
    const scoped = await db
      .select({ ...getTableColumns(owners), locationDefault: locationOwners.isDefault })
      .from(owners)
      .innerJoin(
        locationOwners,
        and(eq(locationOwners.ownerId, owners.id), eq(locationOwners.locationId, locationId)),
      )
      .where(activeOnly ? eq(owners.isActive, true) : undefined)
      .orderBy(asc(owners.name));
    const list = scoped.map(({ locationDefault, ...o }) => ({
      ...o,
      isGlobalDefault: o.isDefault,
      isDefault: locationDefault,
    }));
    list.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    return NextResponse.json(toSnake(list));
  }

  const rows = await db
    .select()
    .from(owners)
    .where(activeOnly ? eq(owners.isActive, true) : undefined)
    .orderBy(asc(owners.name));
  // Pemilik default selalu di urutan pertama supaya jadi pilihan awal.
  rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  if (!code || !name) {
    return NextResponse.json({ error: 'Kode dan nama pemilik wajib diisi' }, { status: 400 });
  }
  if (body.color != null && body.color !== '' && !isHexColor(body.color)) {
    return NextResponse.json({ error: 'Warna harus format #RRGGBB' }, { status: 400 });
  }
  const color: string | null = isHexColor(body.color) ? body.color.toLowerCase() : null;
  // location_id (opsional): sekalian pasang pemilik baru ini ke lokasi tsb.
  const locationId: string | null = body.location_id ? String(body.location_id) : null;
  try {
    const row = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(owners)
        .values({ code, name, notes: body.notes?.trim() || null, color })
        .returning();
      if (locationId) await linkOwnerToLocation(tx, locationId, created.id);
      return created;
    });
    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  if (!body.id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });

  const [current] = await db.select().from(owners).where(eq(owners.id, body.id));
  if (!current) return NextResponse.json({ error: 'Pemilik tidak ditemukan' }, { status: 404 });
  if (current.isDefault && body.is_active === false) {
    return NextResponse.json(
      { error: 'Pemilik default tidak boleh dinonaktifkan' },
      { status: 400 },
    );
  }

  const patch: Partial<typeof owners.$inferInsert> = { updatedAt: new Date() };
  if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.notes === 'string') patch.notes = body.notes.trim() || null;
  if (typeof body.is_active === 'boolean') patch.isActive = body.is_active;
  // color: '#rrggbb' = warna khusus; null / '' = kembali ke warna otomatis.
  if ('color' in body) {
    if (body.color === null || body.color === '') patch.color = null;
    else if (isHexColor(body.color)) patch.color = body.color.toLowerCase();
    else return NextResponse.json({ error: 'Warna harus format #RRGGBB' }, { status: 400 });
  }

  try {
    const [row] = await db.update(owners).set(patch).where(eq(owners.id, body.id)).returning();
    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}
