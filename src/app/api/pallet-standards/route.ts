import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { requireSuperadmin } from '@/lib/authz';
import { db } from '@/lib/db';
import { chamberPalletStandards, chambers } from '@/lib/db/schema';
import { eq, inArray } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const chamberIds = (searchParams.get('chamber_ids') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (chamberIds.length === 0) return NextResponse.json([]);

  const rows = await db
    .select()
    .from(chamberPalletStandards)
    .where(inArray(chamberPalletStandards.chamberId, chamberIds));
  return NextResponse.json(toSnake(rows));
}

// Ganti seluruh standar milik satu chamber (hapus semua, insert ulang),
// supaya menghapus satuan dari form benar-benar terhapus di database.
export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const chamberId = String(body?.chamber_id || '').trim();
  const standards = Array.isArray(body?.standards) ? body.standards : null;
  if (!chamberId || !standards) {
    return NextResponse.json({ error: 'chamber_id dan standards wajib diisi' }, { status: 400 });
  }

  const [cham] = await db
    .select({ id: chambers.id })
    .from(chambers)
    .where(eq(chambers.id, chamberId))
    .limit(1);
  if (!cham) {
    return NextResponse.json({ error: 'Chamber tidak ditemukan' }, { status: 400 });
  }

  const byUnit = new Map<string, number>();
  for (const s of standards) {
    const unit = String(s?.unit ?? '')
      .trim()
      .toUpperCase();
    const maxQty = Math.floor(Number(s?.max_qty));
    if (unit && Number.isFinite(maxQty) && maxQty > 0) byUnit.set(unit, maxQty);
  }

  await db.transaction(async (tx) => {
    await tx.delete(chamberPalletStandards).where(eq(chamberPalletStandards.chamberId, chamberId));
    if (byUnit.size > 0) {
      await tx.insert(chamberPalletStandards).values(
        Array.from(byUnit.entries()).map(([unit, maxQty]) => ({
          chamberId,
          unit,
          maxQty,
        })),
      );
    }
  });

  return NextResponse.json({ success: true, count: byUnit.size });
}
