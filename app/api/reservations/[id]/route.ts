import { authed } from "@/lib/auth";
import { route } from "@/lib/http";
import { getReservation } from "@/lib/reservations";

export const GET = route<RouteContext<"/api/reservations/[id]">>(async (req, ctx) => ({ reservation: await getReservation(await authed(req), (await ctx.params).id) }));
