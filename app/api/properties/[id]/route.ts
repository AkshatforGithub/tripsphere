import { propertyDetail } from "@/lib/catalog";
import { params, route } from "@/lib/http";

export const GET = route<RouteContext<"/api/properties/[id]">>(async (req, ctx) => {
  const { id } = await ctx.params;
  return propertyDetail(id, params(req));
});
