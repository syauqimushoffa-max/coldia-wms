import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requireSuperadmin } from "@/lib/authz";
import { db } from "@/lib/db";
import { categories } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { asc } from "drizzle-orm";
import { toSnake, toCamel } from "@/lib/utils";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rows = await db.select().from(categories).orderBy(asc(categories.name));
  return NextResponse.json(toSnake(rows));
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  const [row] = await db.insert(categories).values(toCamel(body)).returning();
  return NextResponse.json(toSnake(row));
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const { id, ...data } = await req.json();
  await db.update(categories).set(toCamel(data)).where(eq(categories.id, id));
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const { id } = await req.json();
  await db.delete(categories).where(eq(categories.id, id));
  return NextResponse.json({ success: true });
}
