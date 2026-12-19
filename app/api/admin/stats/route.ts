import { platformStats } from "@/lib/analytics";
import { authed } from "@/lib/auth";
import { route } from "@/lib/http";

export const GET = route(async (req) => { await authed(req, "admin"); return platformStats(); });
