import { body, route } from "@/lib/http";
import { handlePaymentEvent } from "@/lib/payments";

/** Sandbox provider callback. Events are deduplicated by eventId and checked against the stored payment. */
export const POST = route(async (req) => handlePaymentEvent(await body(req)));
