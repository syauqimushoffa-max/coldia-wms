import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import type { Session } from "next-auth";

/**
 * Guard role untuk API route. Dipakai di endpoint yang menunya sudah dikunci
 * superadmin di sisi UI, supaya penguncian tidak cuma bisa dilewati dengan
 * memanggil endpoint langsung (DevTools/curl) memakai session role lain.
 *
 * Pemakaian:
 *   const auth = await requireSuperadmin();
 *   if (auth.error) return auth.error;
 *   // auth.session dijamin ada di sini
 */
export async function requireSuperadmin(): Promise<
  { error: NextResponse; session?: undefined } | { error?: undefined; session: Session }
> {
  const session = await getServerSession(authOptions);
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const role = (session.user as { role?: string })?.role;
  if (role !== "superadmin")
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };

  return { session };
}

/**
 * Guard role generik. Menerima daftar role yang diizinkan.
 *
 * Bisa dipakai dua cara:
 *   1. Ambil session sendiri:
 *        const auth = await requireRole(['supervisor', 'superadmin']);
 *        if (auth.error) return auth.error;
 *   2. Pakai session yang sudah diambil (mis. di handler yang juga butuh userId):
 *        const auth = requireRole(session, ['supervisor', 'superadmin']);
 *        if (auth.error) return auth.error;
 *
 * Pemakaian (2) sesuai pola yang disarankan untuk RPC dispatcher:
 *   const auth = requireRole(session, ['supervisor', 'superadmin']);
 *   if (auth.error) return auth.error;
 */
/**
 * Guard role generik. Menerima daftar role yang diizinkan.
 *
 * Dua bentuk pemanggilan (selalu async):
 *   1. Ambil session sendiri:
 *        const auth = await requireRole(['supervisor', 'superadmin']);
 *        if (auth.error) return auth.error;
 *   2. Pakai session yang sudah diambil (mis. di handler yang juga butuh userId):
 *        const auth = await requireRole(session, ['supervisor', 'superadmin']);
 *        if (auth.error) return auth.error;
 *
 * Pola (2) sesuai saran untuk RPC dispatcher yang sudah punya `session`.
 */
export async function requireRole(
  rolesOrSession: string[] | Session | null,
  rolesArg?: string[],
): Promise<{ error: NextResponse; session?: undefined } | { error?: undefined; session: Session }> {
  let session: Session | null;
  let roles: string[];

  if (Array.isArray(rolesOrSession)) {
    roles = rolesOrSession;
    session = await getServerSession(authOptions);
  } else {
    session = rolesOrSession as Session | null;
    roles = rolesArg ?? [];
  }

  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const role = (session.user as { role?: string })?.role;
  if (!roles.includes(role ?? ""))
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };

  return { session };
}
