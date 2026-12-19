import { pool } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async () => {
  const started = Date.now();
  try {
    await pool.query("SELECT 1");
    return { status: "ok", db: "ok", dbMs: Date.now() - started, time: new Date().toISOString() };
  } catch {
    return Response.json({ status: "degraded", db: "unreachable" }, { status: 503 });
  }
});
