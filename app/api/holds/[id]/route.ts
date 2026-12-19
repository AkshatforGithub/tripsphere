import { authed } from "@/lib/auth";
import { getHold, releaseHold } from "@/lib/holds";
import { route } from "@/lib/http";

type Ctx = RouteContext<"/api/holds/[id]">;

export const GET = route<Ctx>(async (req, ctx) => getHold(await authed(req), (await ctx.params).id));
export const DELETE = route<Ctx>(async (req, ctx) => ({ hold: await releaseHold(await authed(req, "traveler"), (await ctx.params).id) }));
