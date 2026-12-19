import { authed } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { payForHold } from "@/lib/payments";

export const POST = route<RouteContext<"/api/holds/[id]/pay">>(async (req, ctx) =>
  payForHold(await authed(req, "traveler"), (await ctx.params).id, await body(req)));
