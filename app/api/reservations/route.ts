import { authed } from "@/lib/auth";
import { params, route } from "@/lib/http";
import { listReservations } from "@/lib/reservations";

export const GET = route(async (req) => listReservations(await authed(req), params(req)));
