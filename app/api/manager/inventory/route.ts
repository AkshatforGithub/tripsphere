import { authed } from "@/lib/auth";
import { body, params, route } from "@/lib/http";
import { inventoryGrid, updateNight } from "@/lib/inventory";

export const GET = route(async (req) => inventoryGrid(await authed(req, "manager", "admin"), params(req)));
export const PATCH = route(async (req) => ({ night: await updateNight(await authed(req, "manager", "admin"), await body(req)) }));
