import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { db } from '@/lib/db';
import {
  warehouseTransfers,
  warehouseTransferItems,
  locations,
  inventory,
  transactions,
  owners,
} from '@/lib/db/schema';
import { eq, and, or, desc, inArray, getTableColumns } from 'drizzle-orm';
import { toSnake, toCamel } from '@/lib/utils';
import { v4 as uuidv4 } from 'uuid';
import { requireSuperadmin } from '@/lib/authz';
import { dbErrorResponse } from '@/lib/db/errors';
import { checkOwnerAllowedAtLocation } from '@/lib/locationOwners';

// Pemilik item transfer SELALU ditentukan server, bukan dipercaya dari klien:
//  - item stok sistem (ada inventory_id) -> pemilik baris inventory-nya
//  - item Input Manual (tanpa inventory_id) -> owner_id pilihan operator
//    (divalidasi aktif); kosong = pemilik default (diisi trigger DB)
// Disimpan sebagai snapshot di warehouse_transfer_items.owner_id supaya
// pemilik tetap terbawa ke gudang tujuan walau stok asal sudah habis.
async function resolveItemOwners(
  tx: any,
  items: Record<string, unknown>[],
  fromLocationId?: string | null,
): Promise<Record<string, unknown>[]> {
  const invIds = items.map((i) => i.inventory_id as string | null).filter((v): v is string => !!v);
  const invOwner = new Map<string, string | null>();
  if (invIds.length) {
    const rows = await tx
      .select({ id: inventory.id, ownerId: inventory.ownerId })
      .from(inventory)
      .where(inArray(inventory.id, invIds));
    for (const r of rows as { id: string; ownerId: string | null }[]) invOwner.set(r.id, r.ownerId);
  }

  const manualOwnerIds = Array.from(
    new Set(items.filter((i) => !i.inventory_id && i.owner_id).map((i) => i.owner_id as string)),
  );
  if (manualOwnerIds.length) {
    const rows = await tx
      .select({ id: owners.id, isActive: owners.isActive })
      .from(owners)
      .where(inArray(owners.id, manualOwnerIds));
    const okIds = new Set(
      (rows as { id: string; isActive: boolean }[]).filter((r) => r.isActive).map((r) => r.id),
    );
    if (manualOwnerIds.some((id) => !okIds.has(id))) {
      throw new Error('VALIDATION:Pemilik barang tidak valid atau nonaktif');
    }
    // Input Manual: pemilik harus terdaftar di lokasi PENGIRIM.
    for (const id of manualOwnerIds) {
      const msg = await checkOwnerAllowedAtLocation(tx, id, fromLocationId);
      if (msg) throw new Error(`VALIDATION:${msg}`);
    }
  }

  return items.map((i) => {
    const { owner_id: clientOwner, ...rest } = i;
    const ownerId = i.inventory_id
      ? (invOwner.get(i.inventory_id as string) ?? null)
      : ((clientOwner as string | undefined) ?? null);
    return { ...rest, owner_id: ownerId };
  });
}

// Kolom item transfer + kode pemilik (untuk badge di UI & dokumen cetak).
const itemColumnsWithOwner = {
  ...getTableColumns(warehouseTransferItems),
  ownerCode: owners.code,
};

// Token hanya boleh dilihat oleh gudang PENGIRIM (atau admin/superadmin).
// Gudang penerima tidak boleh melihat token selama status masih "in_transit",
// karena token adalah kredensial yang harus diserahkan sopir secara fisik.
function canViewToken(
  fromLocationId: string | null,
  callerLocationId: string | null,
  callerRole: string | null,
): boolean {
  if (callerRole === 'admin' || callerRole === 'superadmin') return true;
  if (!fromLocationId || !callerLocationId) return false;
  return fromLocationId === callerLocationId;
}

function maskToken<T extends { fromLocationId: string | null; token: string | null }>(
  transfer: T,
  callerLocationId: string | null,
  callerRole: string | null,
): T {
  if (canViewToken(transfer.fromLocationId, callerLocationId, callerRole)) return transfer;
  return { ...transfer, token: null };
}

// Selama status masih "draft", transfer belum resmi dan belum terjadi
// perpindahan stok apa pun — jadi hanya gudang PENGIRIM (pembuat draft),
// admin di lokasi pengirim yang sama, atau admin/superadmin pusat yang
// boleh melihat isi lengkap & mengedit draft tersebut. Gudang PENERIMA
// baru boleh melihat isinya setelah status berubah menjadi "in_transit"
// (barang benar-benar sudah dikirim).
function canManageDraft(
  transfer: { status: string; fromLocationId: string | null; createdBy: string | null },
  callerId: string | null,
  callerLocationId: string | null,
  callerRole: string | null,
): boolean {
  if (transfer.status !== 'draft') return true;
  if (callerRole === 'superadmin') return true;
  if (callerId && transfer.createdBy === callerId) return true;
  if (callerRole === 'admin' && callerLocationId && transfer.fromLocationId === callerLocationId) {
    return true;
  }
  return false;
}

// Untuk draft yang tidak boleh dilihat isinya oleh caller: sembunyikan
// item & catatan, tandai dengan `restricted: true` supaya UI bisa
// menampilkan pesan yang sesuai alih-alih daftar barang kosong.
function maskDraftDetail<
  T extends {
    status: string;
    fromLocationId: string | null;
    createdBy: string | null;
    notes: string | null;
    items?: unknown[];
  },
>(
  transfer: T,
  callerId: string | null,
  callerLocationId: string | null,
  callerRole: string | null,
): T {
  if (canManageDraft(transfer, callerId, callerLocationId, callerRole)) return transfer;
  return { ...transfer, items: [], notes: null, restricted: true } as T;
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerLocationId = (session.user as any).locationId as string | null;
  const callerRole = (session.user as any).role as string | null;
  const callerId = (session.user as any).id as string | null;

  const { searchParams } = new URL(req.url);
  const token = searchParams.get('token');
  const id = searchParams.get('id');

  if (token) {
    // Lookup by token — joins items and locations
    const rows = await db
      .select()
      .from(warehouseTransfers)
      .where(eq(warehouseTransfers.token, token.toUpperCase()));

    if (!rows.length) return NextResponse.json(null);

    const transfer = rows[0];
    const items = await db
      .select(itemColumnsWithOwner)
      .from(warehouseTransferItems)
      .leftJoin(owners, eq(warehouseTransferItems.ownerId, owners.id))
      .where(eq(warehouseTransferItems.transferId, transfer.id));

    const fromLoc = transfer.fromLocationId
      ? await db.select().from(locations).where(eq(locations.id, transfer.fromLocationId))
      : [];
    const toLoc = transfer.toLocationId
      ? await db.select().from(locations).where(eq(locations.id, transfer.toLocationId))
      : [];

    return NextResponse.json(
      toSnake(
        maskDraftDetail(
          {
            ...transfer,
            fromLocation: fromLoc[0] ?? null,
            toLocation: toLoc[0] ?? null,
            items,
          },
          callerId,
          callerLocationId,
          callerRole,
        ),
      ),
    );
  }

  if (id) {
    const rows = await db.select().from(warehouseTransfers).where(eq(warehouseTransfers.id, id));
    if (!rows.length) return NextResponse.json(null);
    const transfer = rows[0];
    const items = await db
      .select(itemColumnsWithOwner)
      .from(warehouseTransferItems)
      .leftJoin(owners, eq(warehouseTransferItems.ownerId, owners.id))
      .where(eq(warehouseTransferItems.transferId, id));

    const fromLoc = transfer.fromLocationId
      ? await db.select().from(locations).where(eq(locations.id, transfer.fromLocationId))
      : [];
    const toLoc = transfer.toLocationId
      ? await db.select().from(locations).where(eq(locations.id, transfer.toLocationId))
      : [];

    return NextResponse.json(
      toSnake(
        maskToken(
          maskDraftDetail(
            {
              ...transfer,
              fromLocation: fromLoc[0] ?? null,
              toLocation: toLoc[0] ?? null,
              items,
            },
            callerId,
            callerLocationId,
            callerRole,
          ),
          callerLocationId,
          callerRole,
        ),
      ),
    );
  }

  // ── Riwayat (list): filter berdasarkan lokasi (kirim ATAU terima) & status,
  // dilengkapi nama lokasi asal/tujuan & jumlah item per transfer ──
  const locationId = searchParams.get('location_id');
  const status = searchParams.get('status');
  const limitParam = searchParams.get('limit');
  const limit = limitParam ? parseInt(limitParam) : 100;

  const conditions = [];
  if (status) conditions.push(eq(warehouseTransfers.status, status));
  if (locationId) {
    conditions.push(
      or(
        eq(warehouseTransfers.fromLocationId, locationId),
        eq(warehouseTransfers.toLocationId, locationId),
      ),
    );
  }

  const rows = await db
    .select()
    .from(warehouseTransfers)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(warehouseTransfers.createdAt))
    .limit(limit);

  if (rows.length === 0) return NextResponse.json([]);

  const locIds = Array.from(
    new Set(
      rows.flatMap((r) => [r.fromLocationId, r.toLocationId]).filter((v): v is string => !!v),
    ),
  );
  const locRows = locIds.length
    ? await db.select().from(locations).where(inArray(locations.id, locIds))
    : [];
  const locMap = new Map(locRows.map((l) => [l.id, l]));

  const transferIds = rows.map((r) => r.id);
  const itemRows = transferIds.length
    ? await db
        .select({
          transferId: warehouseTransferItems.transferId,
          qtyTransfer: warehouseTransferItems.qtyTransfer,
        })
        .from(warehouseTransferItems)
        .where(inArray(warehouseTransferItems.transferId, transferIds))
    : [];
  const itemAgg = new Map<string, { count: number; totalQty: number }>();
  itemRows.forEach((it) => {
    const cur = itemAgg.get(it.transferId) ?? { count: 0, totalQty: 0 };
    cur.count += 1;
    cur.totalQty += it.qtyTransfer ?? 0;
    itemAgg.set(it.transferId, cur);
  });

  const enriched = rows.map((r) =>
    maskToken(
      {
        ...r,
        fromLocation: r.fromLocationId ? (locMap.get(r.fromLocationId) ?? null) : null,
        toLocation: r.toLocationId ? (locMap.get(r.toLocationId) ?? null) : null,
        itemCount: itemAgg.get(r.id)?.count ?? 0,
        totalQty: itemAgg.get(r.id)?.totalQty ?? 0,
      },
      callerLocationId,
      callerRole,
    ),
  );

  return NextResponse.json(toSnake(enriched));
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const callerRole = (session.user as any).role;
  if (callerRole === 'operator') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const {
    transfer_code,
    token,
    from_location_id,
    to_location_id,
    from_chamber_id,
    notes,
    full_tol,
    created_by,
    items,
  } = body;

  try {
    const transfer = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(warehouseTransfers)
        .values({
          transferCode: transfer_code,
          token,
          fromLocationId: from_location_id,
          toLocationId: to_location_id,
          fromChamberId: from_chamber_id,
          status: 'draft',
          notes,
          fullTol: full_tol ?? false,
          createdBy: created_by,
        })
        .returning();

      if (items?.length) {
        const withOwners = await resolveItemOwners(tx, items, from_location_id);
        await tx
          .insert(warehouseTransferItems)
          .values(
            withOwners.map((item: Record<string, unknown>) =>
              toCamel({ ...item, transfer_id: row.id }),
            ),
          );
      }

      return row;
    });

    return NextResponse.json(toSnake(transfer));
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: e.message.replace('VALIDATION:', '') }, { status: 400 });
    }
    return dbErrorResponse(e);
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Operator hanya boleh melihat riwayat, tidak boleh mengubah transfer/draft.
  const callerRole = (session.user as any).role;
  if (callerRole === 'operator') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await req.json();
  const { id, notes, status, full_tol, to_location_id, from_chamber_id, items } = body;
  const callerId = (session.user as any).id;
  const callerLocationId = (session.user as any).locationId as string | null;

  const [existing] = await db
    .select()
    .from(warehouseTransfers)
    .where(eq(warehouseTransfers.id, id));

  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // "admin" adalah peran per-gudang (terikat ke locationId admin tsb),
  // BUKAN admin global — jadi admin gudang penerima tidak boleh otomatis
  // lolos hanya karena rolenya "admin". Admin baru boleh mengedit draft
  // jika dia berada di gudang PENGIRIM (fromLocationId) yang sama.
  // Hanya superadmin, pembuat draft, atau admin di gudang pengirim yang boleh lanjut.
  const isOwner = existing.createdBy === callerId;
  const isSuperadmin = callerRole === 'superadmin';
  const isSameOriginAdmin =
    callerRole === 'admin' && !!callerLocationId && callerLocationId === existing.fromLocationId;

  if (!isOwner && !isSuperadmin && !isSameOriginAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Hanya field tertentu yang boleh diupdate
  const allowed: Record<string, unknown> = {};
  if (notes !== undefined) allowed.notes = notes;
  if (status !== undefined) allowed.status = status;
  if (full_tol !== undefined) allowed.fullTol = full_tol;

  // to_location_id, from_chamber_id & daftar items hanya boleh diubah
  // selama transfer masih berstatus "draft" — begitu sudah in_transit,
  // item sudah memengaruhi stok nyata jadi tidak boleh diedit lagi lewat sini.
  const canEditDraftFields = existing.status === 'draft';
  if (canEditDraftFields && to_location_id !== undefined) allowed.toLocationId = to_location_id;
  if (canEditDraftFields && from_chamber_id !== undefined) allowed.fromChamberId = from_chamber_id;

  try {
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(warehouseTransfers)
        .set(allowed)
        .where(eq(warehouseTransfers.id, id))
        .returning();

      if (canEditDraftFields && Array.isArray(items)) {
        await tx.delete(warehouseTransferItems).where(eq(warehouseTransferItems.transferId, id));
        if (items.length) {
          const withOwners = await resolveItemOwners(tx, items, existing.fromLocationId);
          await tx
            .insert(warehouseTransferItems)
            .values(
              withOwners.map((item: Record<string, unknown>) =>
                toCamel({ ...item, transfer_id: id }),
              ),
            );
        }
      }

      return updated;
    });

    return NextResponse.json(toSnake(row));
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: e.message.replace('VALIDATION:', '') }, { status: 400 });
    }
    return dbErrorResponse(e);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  const { id } = body;
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  const [existing] = await db
    .select()
    .from(warehouseTransfers)
    .where(eq(warehouseTransfers.id, id));
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  await db.delete(warehouseTransfers).where(eq(warehouseTransfers.id, id));

  return NextResponse.json({ id, deleted: true });
}
