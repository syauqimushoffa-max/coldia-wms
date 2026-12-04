import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { users, profiles, locations, profileLocations } from "@/lib/db/schema";
import { eq, ne, and, count as drizzleCount } from "drizzle-orm";
import { toSnake } from "@/lib/utils";
import { getLocationIds, normalizeLocationIds, syncProfileLocations } from "@/lib/profileLocations";
import bcrypt from "bcryptjs";

const VALID_ROLES = ["superadmin", "admin", "supervisor", "operator"];
const VALID_STATUS = ["active", "suspended"];

async function requireSuperadmin() {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const role = (session.user as any).role;
  if (role !== "superadmin") return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { session };
}

export async function GET(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const rows = await db
    .select({
      id: profiles.id,
      email: users.email,
      fullName: profiles.fullName,
      role: profiles.role,
      warehouse: profiles.warehouse,
      status: profiles.status,
      locationId: profiles.locationId,
      locationName: locations.name,
      createdAt: profiles.createdAt,
    })
    .from(profiles)
    .innerJoin(users, eq(profiles.id, users.id))
    .leftJoin(locations, eq(profiles.locationId, locations.id))
    .orderBy(profiles.role, users.email);

  const links = await db
    .select({ profileId: profileLocations.profileId, locationId: profileLocations.locationId })
    .from(profileLocations);
  const byProfile = new Map<string, string[]>();
  for (const l of links) {
    byProfile.set(l.profileId, [...(byProfile.get(l.profileId) ?? []), l.locationId]);
  }

  return NextResponse.json(
    toSnake(rows.map((r) => ({ ...r, locationIds: byProfile.get(r.id) ?? [] }))),
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const fullName = body.full_name ?? body.fullName ?? null;
  const role = body.role;
  const locationIds = normalizeLocationIds(body.location_ids ?? body.locationIds);
  const locationId = locationIds[0] ?? body.location_id ?? body.locationId ?? null;

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "Email tidak valid" }, { status: 400 });
  }
  if (!password || password.length < 6) {
    return NextResponse.json({ error: "Password minimal 6 karakter" }, { status: 400 });
  }
  if (!VALID_ROLES.includes(role)) {
    return NextResponse.json({ error: "Role tidak valid" }, { status: 400 });
  }

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) {
    return NextResponse.json({ error: "Email sudah terdaftar" }, { status: 409 });
  }

  const hashed = await bcrypt.hash(password, 10);

  const row = await db.transaction(async (tx) => {
    const [newUser] = await tx.insert(users).values({ email, password: hashed }).returning();
    const [profile] = await tx
      .insert(profiles)
      .values({
        id: newUser.id,
        email,
        fullName,
        role,
        locationId,
        status: "active",
      })
      .returning();
    await syncProfileLocations(tx, profile.id, locationIds);
    return { ...profile, email: newUser.email, locationIds };
  });

  return NextResponse.json(toSnake(row));
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;

  const body = await req.json();
  const id = body.id;
  if (!id) return NextResponse.json({ error: "id wajib diisi" }, { status: 400 });

  const [target] = await db
    .select({ id: profiles.id, role: profiles.role })
    .from(profiles)
    .where(eq(profiles.id, id))
    .limit(1);
  if (!target) return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });

  const email = body.email !== undefined ? String(body.email).trim().toLowerCase() : undefined;
  const fullName = body.full_name ?? body.fullName;
  const role = body.role;
  const rawLocationIds = body.location_ids ?? body.locationIds;
  const locationIds = normalizeLocationIds(rawLocationIds);
  const locationId =
    rawLocationIds !== undefined
      ? locationIds[0] ?? null
      : body.location_id !== undefined
        ? body.location_id
        : body.locationId;
  const status = body.status;
  const password = body.password ? String(body.password) : undefined;

  if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "Email tidak valid" }, { status: 400 });
  }
  if (role !== undefined && !VALID_ROLES.includes(role)) {
    return NextResponse.json({ error: "Role tidak valid" }, { status: 400 });
  }
  if (status !== undefined && !VALID_STATUS.includes(status)) {
    return NextResponse.json({ error: "Status tidak valid" }, { status: 400 });
  }
  if (password !== undefined && password.length < 6) {
    return NextResponse.json({ error: "Password minimal 6 karakter" }, { status: 400 });
  }

  // Cegah menonaktifkan/menurunkan role superadmin terakhir
  const demotingOrSuspendingSuperadmin =
    target.role === "superadmin" &&
    ((role !== undefined && role !== "superadmin") || (status !== undefined && status !== "active"));
  if (demotingOrSuspendingSuperadmin) {
    const [{ value: superadminCount }] = await db
      .select({ value: drizzleCount() })
      .from(profiles)
      .where(and(eq(profiles.role, "superadmin"), ne(profiles.id, id)));
    if (Number(superadminCount) === 0) {
      return NextResponse.json(
        { error: "Tidak bisa menonaktifkan/menurunkan role superadmin terakhir" },
        { status: 400 },
      );
    }
  }

  if (email !== undefined) {
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, email), ne(users.id, id)))
      .limit(1);
    if (existing) return NextResponse.json({ error: "Email sudah dipakai user lain" }, { status: 409 });
  }

  const profileData: Record<string, unknown> = {};
  if (fullName !== undefined) profileData.fullName = fullName;
  if (role !== undefined) profileData.role = role;
  if (locationId !== undefined) profileData.locationId = locationId || null;
  if (status !== undefined) profileData.status = status;
  if (email !== undefined) profileData.email = email;

  const row = await db.transaction(async (tx) => {
    if (email !== undefined || password !== undefined) {
      const userData: Record<string, unknown> = {};
      if (email !== undefined) userData.email = email;
      if (password !== undefined) userData.password = await bcrypt.hash(password, 10);
      await tx.update(users).set(userData).where(eq(users.id, id));
    }
    if (Object.keys(profileData).length > 0) {
      await tx.update(profiles).set(profileData).where(eq(profiles.id, id));
    }
    if (rawLocationIds !== undefined) await syncProfileLocations(tx, id, locationIds);
    const [updated] = await tx
      .select({
        id: profiles.id,
        email: users.email,
        fullName: profiles.fullName,
        role: profiles.role,
        status: profiles.status,
        locationId: profiles.locationId,
      })
      .from(profiles)
      .innerJoin(users, eq(profiles.id, users.id))
      .where(eq(profiles.id, id));
    return { ...updated, locationIds: rawLocationIds !== undefined ? locationIds : await getLocationIds(id) };
  });

  return NextResponse.json(toSnake(row));
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSuperadmin();
  if (auth.error) return auth.error;
  const callerId = (auth.session!.user as any).id;

  const { id } = await req.json();
  if (!id) return NextResponse.json({ error: "id wajib diisi" }, { status: 400 });

  if (id === callerId) {
    return NextResponse.json({ error: "Tidak bisa menghapus akun sendiri" }, { status: 400 });
  }

  const [target] = await db
    .select({ id: profiles.id, role: profiles.role })
    .from(profiles)
    .where(eq(profiles.id, id))
    .limit(1);
  if (!target) return NextResponse.json({ error: "User tidak ditemukan" }, { status: 404 });

  if (target.role === "superadmin") {
    const [{ value: superadminCount }] = await db
      .select({ value: drizzleCount() })
      .from(profiles)
      .where(and(eq(profiles.role, "superadmin"), ne(profiles.id, id)));
    if (Number(superadminCount) === 0) {
      return NextResponse.json({ error: "Tidak bisa menghapus superadmin terakhir" }, { status: 400 });
    }
  }

  // Menghapus users cascade ke profiles; kolom created_by/validated_by/dsb.
  // di tabel riwayat (transactions, delivery_orders, opname, dll.) di-SET NULL,
  // baris riwayat itu sendiri tidak ikut terhapus.
  await db.delete(users).where(eq(users.id, id));

  return NextResponse.json({ success: true });
}
