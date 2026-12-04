import "next-auth";
import "next-auth/jwt";
import type { UserRole } from "./index";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name?: string | null;
      role: UserRole;
      locationId: string | null;
      locationIds: string[];
      warehouse: string;
    };
  }

  interface User {
    id: string;
    email: string;
    name?: string | null;
    role: UserRole;
    locationId: string | null;
    warehouse: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: UserRole;
    locationId: string | null;
    locationIds: string[];
    warehouse: string;
  }
}
