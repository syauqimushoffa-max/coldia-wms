import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { stockSnapshots, stockSnapshotItems } from '@/lib/db/schema';
import { chambersAlreadyClosed, createStockSnapshots, wibNow } from '@/lib/stockSnapshot';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseIds(raw: string | null): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// GET ?chamber_ids=a,b            -> daftar header snapshot (terbaru dulu)
// GET ?chamber_ids=a,b&date=Y-m-d -> header + item snapshot pada tanggal itu
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const chamberIds = parseIds(searchParams.get('chamber_ids'));
  const date = searchParams.get('date');
  if (date && !DATE_RE.test(date)) {
    return NextResponse.json({ error: 'Format date harus YYYY-MM-DD' }, { status: 400 });
  }

  try {
    const conditions = [];
    if (chamberIds.length) conditions.push(inArray(stockSnapshots.chamberId, chamberIds));
    if (date) conditions.push(eq(stockSnapshots.snapshotDate, date));

    const headers = await db
      .select()
      .from(stockSnapshots)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(stockSnapshots.snapshotDate), desc(stockSnapshots.createdAt))
      .limit(date ? 100 : 500);

    if (!date) return NextResponse.json({ snapshots: toSnake(headers), items: [] });

    const items = headers.length
      ? await db
          .select()
          .from(stockSnapshotItems)
          .where(
            inArray(
              stockSnapshotItems.snapshotId,
              headers.map((h) => h.id),
            ),
          )
      : [];

    return NextResponse.json({ snapshots: toSnake(headers), items: toSnake(items) });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

// POST { chamber_ids: string[], notes?: string }
// Menyalin isi inventory (qty > 0) saat ini sebagai snapshot tanggal hari ini (WIB).
// Tanggal tidak bisa diisi klien: snapshot lampau tidak boleh dibuat mundur.
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const role = (session.user as { role?: string })?.role;
  if (role === 'operator') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const chamberIds: string[] = Array.isArray(body.chamber_ids)
    ? body.chamber_ids.filter(Boolean)
    : [];
  if (!chamberIds.length) {
    return NextResponse.json({ error: 'chamber_ids wajib diisi' }, { status: 400 });
  }
  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;
  const userId = (session.user as { id?: string })?.id ?? null;
  const snapshotDate = wibNow().date;

  try {
    const existing = await chambersAlreadyClosed(chamberIds, snapshotDate);
    if (existing.length) {
      return NextResponse.json(
        {
          error: `Stok tanggal ${snapshotDate} sudah ditutup untuk ${existing.length} chamber. Hapus snapshot lama (superadmin) bila perlu mengulang.`,
        },
        { status: 409 },
      );
    }

    const created = await createStockSnapshots({ chamberIds, snapshotDate, userId, notes });
    return NextResponse.json({ snapshot_date: snapshotDate, created });
  } catch (err) {
    return dbErrorResponse(err);
  }
}

// DELETE ?id=<snapshot id> — hanya superadmin, untuk mengulang penutupan yang salah.
export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const id = new URL(req.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });

  try {
    await db.delete(stockSnapshots).where(eq(stockSnapshots.id, id));
    return NextResponse.json({ success: true });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
