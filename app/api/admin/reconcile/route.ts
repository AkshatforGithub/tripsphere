import { z } from "zod";
import { reconcile } from "@/lib/analytics";
import { authed } from "@/lib/auth";
import { body, route } from "@/lib/http";

export const POST = route(async (req) => {
  const u = await authed(req, "admin");
  const { fix } = z.object({ fix: z.boolean().default(false) }).parse(await body(req));
  return reconcile(u.id, fix);
});
