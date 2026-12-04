import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import { opnameSessions, opnameItems, opnameAdjustments } from '@/lib/db/schema';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const chamberId = searchParams.get('chamber_id');
  const status = searchParams.get('status');
  const limit = searchParams.get('limit') ? parseInt(searchParams.get('limit')!) : undefined;

  const conditions = [];
  if (chamberId) conditions.push(eq(opnameSessions.chamberId, chamberId));
  if (status) conditions.push(eq(opnameSessions.status, status));

  let query = db
    .select()
    .from(opnameSessions)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(opnameSessions.createdAt))
    .$dynamic();

  if (limit) query = query.limit(limit);

  const rows = await query;

  const sessionIds = rows.map((r) => r.id);
  const itemStatusRows = sessionIds.length
    ? await db
        .select({ sessionId: opnameItems.sessionId, status: opnameItems.status })
        .from(opnameItems)
        .where(inArray(opnameItems.sessionId, sessionIds))
    : [];
  const adjustmentRows = sessionIds.length
    ? await db
        .select({ sessionId: opnameAdjustments.sessionId, status: opnameAdjustments.status })
        .from(opnameAdjustments)
        .where(inArray(opnameAdjustments.sessionId, sessionIds))
    : [];

  const statsMap = new Map<string, { total: number; match: number; pending: number }>();
  for (const it of itemStatusRows) {
    const cur = statsMap.get(it.sessionId) ?? { total: 0, match: 0, pending: 0 };
    cur.total += 1;
    if (it.status === 'match') cur.match += 1;
    if (it.status === 'pending') cur.pending += 1;
    statsMap.set(it.sessionId, cur);
  }

  const approvalMap = new Map<
    string,
    { pending: number; approved: number; rejected: number; skipped: number }
  >();
  for (const adj of adjustmentRows) {
    const cur = approvalMap.get(adj.sessionId) ?? {
      pending: 0,
      approved: 0,
      rejected: 0,
      skipped: 0,
    };
    if (adj.status === 'pending_approval') cur.pending += 1;
    else if (adj.status === 'approved') cur.approved += 1;
    else if (adj.status === 'rejected') cur.rejected += 1;
    else if (adj.status === 'skipped') cur.skipped += 1;
    approvalMap.set(adj.sessionId, cur);
  }

  const enriched = rows.map((r) => {
    const st = statsMap.get(r.id) ?? { total: 0, match: 0, pending: 0 };
    const appr = approvalMap.get(r.id) ?? { pending: 0, approved: 0, rejected: 0, skipped: 0 };
    const counted = st.total - st.pending;
    const accuracyPct = counted > 0 ? Math.round((st.match / counted) * 1000) / 10 : null;
    return {
      ...r,
      itemTotal: st.total,
      itemCounted: counted,
      itemMatch: st.match,
      accuracyPct,
      adjPending: appr.pending,
      adjApproved: appr.approved,
      adjRejected: appr.rejected,
      adjSkipped: appr.skipped,
      adjTotal: appr.pending + appr.approved + appr.rejected + appr.skipped,
    };
  });

  return NextResponse.json(toSnake(enriched));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const [row] = await db.insert(opnameSessions).values(toCamel(body)).returning();
  return NextResponse.json(toSnake(row));
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id, status, notes, closed_at, closed_by } = await req.json();
  const callerId = (session.user as any).id;
  const callerRole = (session.user as any).role;

  const [existing] = await db.select().from(opnameSessions).where(eq(opnameSessions.id, id));

  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (existing.createdBy !== callerId && callerRole !== 'admin' && callerRole !== 'supervisor' && callerRole !== 'superadmin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const allowed: Record<string, unknown> = {};
  if (status !== undefined) allowed.status = status;
  if (notes !== undefined) allowed.notes = notes;
  if (closed_at !== undefined) allowed.closedAt = closed_at;
  if (closed_by !== undefined) allowed.closedBy = closed_by;

  const [row] = await db
    .update(opnameSessions)
    .set(toCamel(allowed))
    .where(eq(opnameSessions.id, id))
    .returning();

  return NextResponse.json(toSnake(row));
}
