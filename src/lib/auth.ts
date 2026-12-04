import { NextAuthOptions, getServerSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { users, profiles } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getLocationIds } from "@/lib/profileLocations";

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.email, credentials.email))
          .limit(1);

        if (!user) return null;

        const isValid = await bcrypt.compare(credentials.password, user.password);
        if (!isValid) return null;

        // Pilih kolom eksplisit: kolom preferensi baru mungkin belum ada
        // di database sebelum migration dijalankan, dan select() akan
        // meminta semua kolom sehingga login bisa gagal.
        const [profile] = await db
          .select({
            id: profiles.id,
            fullName: profiles.fullName,
            role: profiles.role,
            locationId: profiles.locationId,
            warehouse: profiles.warehouse,
            status: profiles.status,
          })
          .from(profiles)
          .where(eq(profiles.id, user.id))
          .limit(1);

        if (profile?.status === "suspended") return null;

        const locationIds = profile ? await getLocationIds(profile.id) : [];
        const primaryLocationId = profile?.locationId ?? locationIds[0] ?? null;

        return {
          id: user.id,
          email: user.email,
          name: profile?.fullName ?? user.email,
          role: (profile?.role ?? "operator") as import("@/types").UserRole,
          locationId: primaryLocationId,
          locationIds: locationIds.length > 0 ? locationIds : primaryLocationId ? [primaryLocationId] : [],
          warehouse: profile?.warehouse ?? "C3",
        };
      },
    }),
  ],
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as any).role;
        token.locationId = (user as any).locationId;
        token.locationIds = (user as any).locationIds ?? [];
        token.warehouse = (user as any).warehouse;
      }
      return token;
    },
    async session({ session, token }) {
      if (token && session.user) {
        (session.user as any).id = token.id as string;
        (session.user as any).role = token.role as string;
        (session.user as any).locationId = token.locationId as string | null;
        (session.user as any).locationIds = (token as any).locationIds ?? [];
        (session.user as any).warehouse = token.warehouse as string;
      }
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
};

export function auth() {
  return getServerSession(authOptions);
}
