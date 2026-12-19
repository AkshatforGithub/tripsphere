import { authed } from "@/lib/auth";
import { route } from "@/lib/http";
import { itinerary } from "@/lib/reservations";

export const GET = route(async (req) => itinerary(await authed(req, "traveler")));
