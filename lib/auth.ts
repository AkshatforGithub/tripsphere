import { q1 } from "./db";
import { ApiError, forbidden } from "./http";
import type { Role } from "./types";

export type User = { id: string; name: string; email: string; role: Role; property_id: string | null };

/** Demo identity: the user id travels in the x-demo-user header. */
export async function getUser(req: Request): Promise<User> {
  const id = req.headers.get("x-demo-user");
  if (!id) throw new ApiError(401, "unauthenticated", "Sign in with a demo account");
  const u = await q1<User>("SELECT id, name, email, role, property_id FROM users WHERE id = $1", [id]);
  if (!u) throw new ApiError(401, "unauthenticated", "Unknown user");
  return u;
}

export async function authed(req: Request, ...roles: Role[]) {
  const u = await getUser(req);
  if (roles.length && !roles.includes(u.role)) throw forbidden(`This action needs one of: ${roles.join(", ")}`);
  return u;
}

/** Managers only see their own property; admins see any. */
export function canManage(u: User, propertyId: string) {
  return u.role === "admin" || (u.role === "manager" && u.property_id === propertyId);
}

export const maskEmail = (e: string) => e.replace(/^(.).*?(@.*)$/, "$1***$2");
