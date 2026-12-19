import { authed } from "@/lib/auth";
import { route } from "@/lib/http";
import { cancelReservation } from "@/lib/reservations";

export const POST = route<RouteContext<"/api/reservations/[id]/cancel">>(async (req, ctx) =>
  ({ reservation: await cancelReservation(await authed(req, "traveler", "support", "admin"), (await ctx.params).id) }));
