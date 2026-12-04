import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { db } from '@/lib/db';
import { chambers } from '@/lib/db/schema';
import { chambersAlreadyClosed, createStockSnapshots, wibNow } from '@/lib/stockSnapshot';
import { dbErrorResponse } from '@/lib/db/errors';

// Jendela jalan: 23:30–23:59 WIB. Di luar itu ditolak supaya snapshot tidak
// salah tanggal bila cron terlambat melewati tengah malam.
const WINDOW_START_MIN = 23 * 60 + 30;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Dipanggil crontab server tiap malam. Aman diulang: chamber yang sudah
// ditutup hari ini dilewati.
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { date, minutesOfDay } = wibNow();
  if (minutesOfDay < WINDOW_START_MIN) {
    return NextResponse.json(
      { error: 'Di luar jendela tutup stok (23:30–23:59 WIB)', date },
      { status: 409 },
    );
  }

  try {
    const all = await db.select({ id: chambers.id }).from(chambers);
    const closed = new Set(
      await chambersAlreadyClosed(
        all.map((c) => c.id),
        date,
      ),
    );
    const todo = all.map((c) => c.id).filter((id) => !closed.has(id));

    const created = todo.length
      ? await createStockSnapshots({
          chamberIds: todo,
          snapshotDate: date,
          userId: null,
          notes: 'Tutup stok otomatis',
        })
      : [];

    return NextResponse.json({ snapshot_date: date, created, skipped: closed.size });
  } catch (err) {
    return dbErrorResponse(err);
  }
}
