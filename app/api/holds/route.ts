import { authed } from "@/lib/auth";
import { createHold } from "@/lib/holds";
import { body, route } from "@/lib/http";

export const POST = route(async (req) => {
  const user = await authed(req, "traveler");
  const key = req.headers.get("idempotency-key");
  const { hold, replayed } = await createHold(user, await body(req), key);
  return Response.json({ hold, replayed }, { status: replayed ? 200 : 201 });
});
