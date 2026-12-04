import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { opnameItems, opnameSessions, owners, inventory } from '@/lib/db/schema';
import { checkOwnerAllowedAtChamber } from '@/lib/locationOwners';
import { eq, and, inArray, isNotNull, asc, getTableColumns, sql } from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get('session_id');
  const id = searchParams.get('id');
  const ids = searchParams.get('ids'); // comma-separated
  const hasExpDateActual = searchParams.get('has_exp_date_actual');
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : undefined;

  const conditions = [];
  if (sessionId) conditions.push(eq(opnameItems.sessionId, sessionId));
  if (id) conditions.push(eq(opnameItems.id, id));
  if (ids) {
    const idList = ids
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (idList.length > 0) conditions.push(inArray(opnameItems.id, idList));
  }
  if (hasExpDateActual === 'true') conditions.push(isNotNull(opnameItems.expDateActual));

  if (conditions.length === 0) return NextResponse.json([]);

  let query = db
    .select({
      ...getTableColumns(opnameItems),
      ownerCode: owners.code,
      addressSort: inventory.addressSort,
    })
    .from(opnameItems)
    .leftJoin(owners, eq(opnameItems.ownerId, owners.id))
    // Urutan alamat alami via address_sort milik baris inventory terkait;
    // item tanpa inventory ikut di akhir dengan fallback natural text sort.
    .leftJoin(inventory, eq(opnameItems.inventoryId, inventory.id))
    .where(and(...conditions))
    .orderBy(
      asc(sql`coalesce(${inventory.addressSort}, 9223372036854775807)`),
      asc(opnameItems.address),
    )
    .$dynamic();

  if (limit) query = query.limit(limit);

  const rows = await query;
  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const rows = Array.isArray(body) ? body : [body];

  // Pemilik barang harus terdaftar di lokasi chamber sesi opname (dicek sekali
  // per pasangan sesi+pemilik supaya insert massal tidak lambat).
  const checked = new Set<string>();
  for (const r of rows) {
    if (!r?.owner_id || !r?.session_id) continue;
    const key = `${r.session_id}:${r.owner_id}`;
    if (checked.has(key)) continue;
    checked.add(key);
    const [sess] = await db
      .select({ chamberId: opnameSessions.chamberId })
      .from(opnameSessions)
      .where(eq(opnameSessions.id, r.session_id));
    const msg = await checkOwnerAllowedAtChamber(db, r.owner_id, sess?.chamberId);
    if (msg) return NextResponse.json({ error: msg }, { status: 400 });
  }
  const inserted = await db.insert(opnameItems).values(toCamel(rows)).returning();
  return NextResponse.json(toSnake(inserted));
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, ...data } = await req.json();
  const [row] = await db
    .update(opnameItems)
    .set(toCamel(data))
    .where(eq(opnameItems.id, id))
    .returning();
  return NextResponse.json(toSnake(row));
}
