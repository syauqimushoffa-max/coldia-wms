import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  adjustmentApprovals,
  inventory,
  profiles,
  transactions,
  owners,
} from '@/lib/db/schema';
import { eq, and, inArray, sql } from 'drizzle-orm';
import { toSnake } from '@/lib/utils';
import { dbErrorResponse } from '@/lib/db/errors';

type ApprovalStatus = 'pending_approval' | 'approved' | 'rejected' | 'cancelled';

// ── GET: daftar adjustment approval (difilter status & created_by) ──
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  const callerId = (session.user as any).id;

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') as ApprovalStatus | null;
  const serialNo = searchParams.get('serial_no');
  const chamberIdsParam = searchParams.get('chamber_ids');
  const mine = searchParams.get('mine') === 'true';

  const conditions = [];
  if (status) conditions.push(eq(adjustmentApprovals.status, status));
  if (serialNo) conditions.push(eq(adjustmentApprovals.serialNo, serialNo));
  if (chamberIdsParam) {
    const chamberIds = chamberIdsParam.split(',').map((id) => id.trim()).filter(Boolean);
    conditions.push(
      chamberIds.length
        ? inArray(adjustmentApprovals.chamberId, chamberIds)
        : sql`FALSE`,
    );
  }
  if (mine) conditions.push(eq(adjustmentApprovals.createdBy, callerId));

  // Admin hanya melihat permintaan yang mereka buat sendiri.
  // Supervisor & superadmin melihat semua.
  if (callerRole === 'admin') {
    conditions.push(eq(adjustmentApprovals.createdBy, callerId));
  }

  try {
    const rows = await db
      .select({
        id: adjustmentApprovals.id,
        inventoryId: adjustmentApprovals.inventoryId,
        serialNo: adjustmentApprovals.serialNo,
        sku: adjustmentApprovals.sku,
        productName: adjustmentApprovals.productName,
        categoryId: adjustmentApprovals.categoryId,
        unit: adjustmentApprovals.unit,
        qtyBefore: adjustmentApprovals.qtyBefore,
        qtyAfter: adjustmentApprovals.qtyAfter,
        expDate: adjustmentApprovals.expDate,
        expDateOld: adjustmentApprovals.expDateOld,
        address: adjustmentApprovals.address,
        chamberId: adjustmentApprovals.chamberId,
        warehouse: adjustmentApprovals.warehouse,
        adjType: adjustmentApprovals.adjType,
        notes: adjustmentApprovals.notes,
        createdBy: adjustmentApprovals.createdBy,
        createdAt: adjustmentApprovals.createdAt,
        status: adjustmentApprovals.status,
        reviewedAt: adjustmentApprovals.reviewedAt,
        reviewedBy: adjustmentApprovals.reviewedBy,
        reviewNotes: adjustmentApprovals.reviewNotes,
        ownerId: adjustmentApprovals.ownerId,
        ownerCode: owners.code,
        ownerName: owners.name,
        creatorName: profiles.fullName,
        creatorEmail: profiles.email,
      })
      .from(adjustmentApprovals)
      .leftJoin(owners, eq(adjustmentApprovals.ownerId, owners.id))
      .leftJoin(profiles, eq(adjustmentApprovals.createdBy, profiles.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(adjustmentApprovals.createdAt);

    // Lengkapi nama reviewer (disetujui oleh / ditolak oleh).
    // Baris hasil Drizzle memakai kunci camelCase (reviewedBy), jadi baca
    // reviewedBy di sini, bukan reviewed_by.
    const reviewerIds = rows
      .map((r: any) => r.reviewedBy)
      .filter(Boolean);
    let reviewerMap: Record<string, { full_name?: string | null; email?: string | null }> = {};
    if (reviewerIds.length) {
      const reviewerRows = await db
        .select({ id: profiles.id, fullName: profiles.fullName, email: profiles.email })
        .from(profiles)
        .where(inArray(profiles.id, reviewerIds));
      reviewerMap = Object.fromEntries(
        reviewerRows.map((r) => [r.id, { full_name: r.fullName, email: r.email }]),
      );
    }

    const enriched = rows.map((row: any) => {
      const rev = reviewerMap[row.reviewedBy] ?? {};
      return {
        ...row,
        reviewer_name: rev.full_name ?? rev.email ?? null,
        reviewer_email: rev.email ?? null,
      };
    });

    return NextResponse.json(toSnake(enriched));

    return NextResponse.json(toSnake(rows));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

// ── POST: admin membuat permintaan adjustment approval ──
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  const callerId = (session.user as any).id;

  // Hanya admin yang membuat permintaan approval (supervisor/superadmin eksekusi langsung).
  if (callerRole !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const {
    inventory_id,
    serial_no,
    product_name,
    category_id,
    sku,
    qty,
    unit,
    address,
    qty_before,
    qty_after,
    exp_date,
    exp_date_old,
    adj_type,
    notes,
    warehouse,
    chamber_id,
    owner_id,
  } = body;

  if (!product_name) {
    return NextResponse.json({ error: 'product_name wajib diisi' }, { status: 400 });
  }
  if (!unit) {
    return NextResponse.json({ error: 'unit wajib diisi' }, { status: 400 });
  }
  if (!address) {
    return NextResponse.json({ error: 'address wajib diisi' }, { status: 400 });
  }
  if (qty_before === undefined || qty_after === undefined) {
    return NextResponse.json({ error: 'qty_before dan qty_after wajib diisi' }, { status: 400 });
  }
  if (!adj_type) {
    return NextResponse.json({ error: 'adj_type wajib diisi' }, { status: 400 });
  }
  if (!notes) {
    return NextResponse.json({ error: 'notes wajib diisi' }, { status: 400 });
  }

  try {
    const serialNo = serial_no ?? null;

    const [row] = await db.transaction(async (tx) => {
      // Satu serial tidak boleh menumpuk beberapa ajuan yang menunggu
      // persetujuan: saat pengajuan baru dibuat, batalkan pengajuan lama
      // dengan serial yang sama, supaya kedua pengajuan tidak luput selisih
      // saat keduanya lolos.
      if (serialNo) {
        const olderPending = await tx
          .select({ id: adjustmentApprovals.id })
          .from(adjustmentApprovals)
          .where(
            and(
              eq(adjustmentApprovals.serialNo, serialNo),
              eq(adjustmentApprovals.status, 'pending_approval'),
            ),
          );
        if (olderPending.length > 0) {
          await tx
            .update(adjustmentApprovals)
            .set({
              status: 'cancelled',
              reviewedAt: new Date(),
              reviewedBy: callerId,
              reviewNotes: 'Dibatalkan: ada pengajuan baru dengan serial yang sama.',
            })
            .where(
              inArray(
                adjustmentApprovals.id,
                olderPending.map((older) => older.id),
              ),
            );
        }
      }

      return tx
        .insert(adjustmentApprovals)
        .values({
          inventoryId: inventory_id ?? null,
          serialNo,
          productName: product_name,
          categoryId: category_id ?? null,
          sku: sku ?? null,
          unit,
          qtyBefore: Number(qty_before),
          qtyAfter: Number(qty_after),
          expDate: exp_date ?? null,
          expDateOld: exp_date_old ?? null,
          address,
          chamberId: chamber_id ?? null,
          warehouse: warehouse ?? 'C3',
          adjType: adj_type,
          notes,
          createdBy: callerId,
          ownerId: owner_id ?? null,
          status: 'pending_approval',
        })
        .returning();
    });

    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

// ── PATCH: setujui atau tolak adjustment (supervisor / superadmin) ──
export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  const callerId = (session.user as any).id;

  if (callerRole !== 'supervisor' && callerRole !== 'superadmin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const { id, status, reviewNotes } = body;

  if (!id) return NextResponse.json({ error: 'id wajib diisi' }, { status: 400 });
  if (status !== 'approved' && status !== 'rejected') {
    return NextResponse.json(
      { error: "status harus 'approved' atau 'rejected'" },
      { status: 400 },
    );
  }

  try {
    const [existing] = await db
      .select()
      .from(adjustmentApprovals)
      .where(eq(adjustmentApprovals.id, id));

    if (!existing) {
      return NextResponse.json({ error: 'Permintaan adjustment tidak ditemukan' }, { status: 404 });
    }
    if (existing.status !== 'pending_approval') {
      return NextResponse.json(
        { error: 'Permintaan adjustment ini sudah diproses sebelumnya' },
        { status: 409 },
      );
    }

    if (status === 'approved') {
      return await executeAdjustment(existing, callerId, reviewNotes);
    }

    // Rejected: cuma update status.
    const [row] = await db
      .update(adjustmentApprovals)
      .set({
        status: 'rejected',
        reviewedAt: new Date(),
        reviewedBy: callerId,
        reviewNotes: reviewNotes ?? null,
      })
      .where(eq(adjustmentApprovals.id, id))
      .returning();

    return NextResponse.json(toSnake(row));
  } catch (err) {
    return dbErrorResponse(err);
  }
}

async function executeAdjustment(
  adj: any,
  reviewerId: string,
  reviewNotes: string | null | undefined,
) {
  const qty = Number(adj.qtyAfter);
  const qtyBefore = Number(adj.qtyBefore);
  const diff = qty - qtyBefore;

  return db.transaction(async (tx) => {
    // 1. Catat transaksi ADJ (sebelum hapus/update inventory karena FK ke inventory).
    await tx.execute(sql`
      INSERT INTO transactions (
        type, serial_no, inventory_id, product_name, category_id,
        qty, unit, address, qty_before, qty_after,
        exp_date, exp_date_old, adj_type, notes,
        warehouse, chamber_id, created_by, created_at, owner_id
      ) VALUES (
        'ADJ'::text,
        ${adj.serialNo ?? null}::text,
        ${adj.inventoryId ?? null}::uuid,
        ${adj.productName}::text,
        ${adj.categoryId ?? null}::uuid,
        ${Math.abs(diff)}::integer,
        ${adj.unit}::text,
        ${adj.address}::text,
        ${qtyBefore}::integer,
        ${qty}::integer,
        ${adj.expDate ?? null}::date,
        ${adj.expDateOld ?? null}::date,
        ${adj.adjType}::text,
        ${adj.notes}::text,
        ${adj.warehouse ?? 'C3'}::text,
        ${adj.chamberId ?? null}::uuid,
        ${reviewerId}::uuid,
        now(),
        ${adj.ownerId ?? null}::uuid
      )
    `);

    // 2. Update atau hapus inventory.
    if (qty === 0) {
      await tx.delete(inventory).where(eq(inventory.id, adj.inventoryId));
    } else if (adj.inventoryId) {
      await tx
        .update(inventory)
        .set({
          qty,
          expDate: adj.expDate ?? null,
          updatedAt: new Date(),
        })
        .where(eq(inventory.id, adj.inventoryId));
    }

    // 3. Tandai approval selesai.
    const [row] = await tx
      .update(adjustmentApprovals)
      .set({
        status: 'approved',
        reviewedAt: new Date(),
        reviewedBy: reviewerId,
        reviewNotes: reviewNotes ?? null,
      })
      .where(eq(adjustmentApprovals.id, adj.id))
      .returning();

    return NextResponse.json(toSnake(row));
  });
}
