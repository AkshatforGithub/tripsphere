import { destinationAnalytics } from "@/lib/analytics";
import { authed } from "@/lib/auth";
import { route } from "@/lib/http";

export const GET = route(async (req) => { await authed(req, "admin", "support"); return { destinations: await destinationAnalytics() }; });
