import fs from "node:fs";
import { pool } from "@/lib/db";
import { addDays, fmtDate } from "@/lib/pricing";

export async function resetDb() {
  for (const f of ["db/schema.sql", "db/seed.sql"]) await pool.query(fs.readFileSync(f, "utf8"));
}

/** Builds a Request for calling route handlers directly. */
export function req(method: string, path: string, user?: string, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...headers };
  if (user) h["x-demo-user"] = user;
  return new Request(`http://test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}
export const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
export const day = (n: number) => addDays(fmtDate(new Date()), n);
