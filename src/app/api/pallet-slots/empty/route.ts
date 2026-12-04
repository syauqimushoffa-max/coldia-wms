import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { palletSlots } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // apiDelete mengirim chamber_id sebagai JSON body
  const body = await req.json().catch(() => ({}));
  const chamberId = body.chamber_id;
  if (!chamberId) return NextResponse.json({ error: "chamber_id required" }, { status: 400 });

  const result = await db
    .delete(palletSlots)
    .where(
      and(
        eq(palletSlots.chamberId, chamberId),
        eq(palletSlots.isOccupied, false),
        eq(palletSlots.itemCount, 0),
      )
    )
    .returning({ id: palletSlots.id });

  return NextResponse.json({ deleted: result.length });
}
