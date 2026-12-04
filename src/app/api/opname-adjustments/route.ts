import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { opnameAdjustments } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get('session_id');
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : undefined;

  if (!sessionId) return NextResponse.json([]);

  let query = db
    .select()
    .from(opnameAdjustments)
    .where(eq(opnameAdjustments.sessionId, sessionId))
    .$dynamic();

  if (limit) query = query.limit(limit);

  const rows = await query;
  return NextResponse.json(toSnake(rows));
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  if (callerRole === 'operator') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { id, status } = await req.json();
  if (!id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });

  const allowedStatuses = ['rejected', 'skipped'];
  if (!allowedStatuses.includes(status)) {
    return NextResponse.json(
      { error: `status harus salah satu dari: ${allowedStatuses.join(', ')}` },
      { status: 400 },
    );
  }

  const callerId = (session.user as any).id;

  try {
    const [existing] = await db
      .select()
      .from(opnameAdjustments)
      .where(eq(opnameAdjustments.id, id));

    if (!existing)
      return NextResponse.json({ error: 'Adjustment tidak ditemukan' }, { status: 404 });
    if (existing.status !== 'pending_approval') {
      return NextResponse.json(
        { error: 'Adjustment ini sudah diproses sebelumnya' },
        { status: 409 },
      );
    }

    const [row] = await db
      .update(opnameAdjustments)
      .set({ status, reviewedAt: new Date(), reviewedBy: callerId })
      .where(eq(opnameAdjustments.id, id))
      .returning();

    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}
