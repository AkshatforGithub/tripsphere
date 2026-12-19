import { authed } from "@/lib/auth";
import { route } from "@/lib/http";
import { refundReservation } from "@/lib/reservations";

export const POST = route<RouteContext<"/api/reservations/[id]/refund">>(async (req, ctx) =>
  ({ reservation: await refundReservation(await authed(req, "support", "admin"), (await ctx.params).id) }));
