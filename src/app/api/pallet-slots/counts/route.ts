import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { palletSlots } from "@/lib/db/schema";
import { sql } from "drizzle-orm";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Return jumlah slot per chamber_id: { [chamber_id]: count }
  const rows = await db
    .select({
      chamberId: palletSlots.chamberId,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(palletSlots)
    .groupBy(palletSlots.chamberId);

  const result: Record<string, number> = {};
  for (const row of rows) {
    if (row.chamberId) result[row.chamberId] = row.count;
  }

  return NextResponse.json(result);
}
