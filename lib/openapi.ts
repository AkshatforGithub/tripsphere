/** OpenAPI 3.1 description of the TripSphere API. Served at /api/openapi. */
const err = { $ref: "#/components/responses/Error" };
const user = { name: "x-demo-user", in: "header", required: true, schema: { type: "string", example: "u-maya" }, description: "Demo user id (u-maya, u-jonas, u-omar, u-lena, u-admin)" };
const idParam = (what: string) => ({ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" }, description: `${what} id` });
const date = { type: "string", format: "date", example: "2027-03-09" };
const q = (name: string, schema: object, required = false, description?: string) => ({ name, in: "query", required, schema, ...(description ? { description } : {}) });
const ok = (description: string, schema: object = { type: "object" }) => ({ description, content: { "application/json": { schema } } });
const body = (schema: object) => ({ required: true, content: { "application/json": { schema } } });
const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "TripSphere API",
    version: "1.0.0",
    description:
      "Travel search, room inventory and reservations. Money is integer euro cents. Dates are YYYY-MM-DD property-local nights. " +
      "Errors share one shape: `{ error: { code, message, details? }, requestId }`. Every response carries `x-request-id`.",
  },
  servers: [{ url: "/" }],
  tags: [
    { name: "Search" }, { name: "Holds" }, { name: "Payments" }, { name: "Reservations" }, { name: "Property inventory" }, { name: "Operations" },
  ],
  paths: {
    "/api/health": { get: { tags: ["Operations"], summary: "Health and database check", responses: { 200: ok("Healthy"), 503: ok("Database unreachable") } } },
    "/api/destinations": { get: { tags: ["Search"], summary: "Cities with properties", responses: { 200: ok("Destinations") } } },
    "/api/search": {
      get: {
        tags: ["Search"], summary: "Search available stays",
        description: "Aggregates per-night availability for every matching room type and ranks properties. Best match score = rating×20 + stars×4 − €/night×0.08 + min(rooms left, 5).",
        parameters: [
          q("checkIn", date, true), q("checkOut", date, true), q("guests", { type: "integer", minimum: 1, maximum: 10, default: 2 }),
          q("city", { type: "string", example: "Lisbon" }), q("minStars", { type: "integer", minimum: 0, maximum: 5 }),
          q("maxPrice", { type: "integer" }, false, "Max cents per night"), q("amenities", { type: "string", example: "pool,wifi" }, false, "Comma separated, all required"),
          q("sort", { type: "string", enum: ["best", "price", "rating"] }), q("page", { type: "integer", minimum: 1 }), q("pageSize", { type: "integer", minimum: 1, maximum: 50 }),
        ],
        responses: { 200: ok("Ranked results", { type: "object", properties: { results: { type: "array", items: ref("SearchResult") }, total: { type: "integer" }, page: { type: "integer" }, pageSize: { type: "integer" }, nights: { type: "integer" } } }), 400: err },
      },
    },
    "/api/properties/{id}": {
      get: {
        tags: ["Search"], summary: "Property with room availability and quotes for both rate plans",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", example: "p-alfama" } }, q("checkIn", date, true), q("checkOut", date, true), q("guests", { type: "integer" }, true)],
        responses: { 200: ok("Property detail"), 400: err, 404: err },
      },
    },
    "/api/holds": {
      post: {
        tags: ["Holds"], summary: "Hold a room for 10 minutes",
        description: "Locks the inventory rows for every night, checks availability and takes one unit. Concurrent requests for the last room: exactly one wins, the rest get 409 sold_out. Send `Idempotency-Key` to make retries safe. Max 3 active holds per traveler.",
        parameters: [user, { name: "Idempotency-Key", in: "header", required: false, schema: { type: "string" } }],
        requestBody: body(ref("HoldRequest")),
        responses: { 201: ok("Hold created", { type: "object", properties: { hold: ref("Hold"), replayed: { type: "boolean" } } }), 200: ok("Replayed for the same Idempotency-Key"), 400: err, 401: err, 403: err, 404: err, 409: err },
      },
    },
    "/api/holds/{id}": {
      get: { tags: ["Holds"], summary: "Hold with property, payments and reservation (owner only)", parameters: [user, idParam("Hold")], responses: { 200: ok("Hold"), 404: err } },
      delete: { tags: ["Holds"], summary: "Release a hold early (repeatable)", parameters: [user, idParam("Hold")], responses: { 200: ok("Released"), 404: err, 409: err } },
    },
    "/api/holds/{id}/pay": {
      post: {
        tags: ["Payments"], summary: "Pay for a hold in the sandbox",
        description: "Opens a payment, calls the sandbox provider (outcome picks its answer) and applies the result. Success confirms the booking; failure releases the hold. A provider timeout returns 502 and leaves the hold active for a retry.",
        parameters: [user, idParam("Hold")],
        requestBody: body({ type: "object", required: ["guestName", "guestEmail"], properties: { outcome: { type: "string", enum: ["succeed", "fail", "timeout"] }, guestName: { type: "string" }, guestEmail: { type: "string", format: "email" } } }),
        responses: { 200: ok("Payment applied", ref("PaymentResult")), 400: err, 404: err, 409: err, 502: err },
      },
    },
    "/api/payments/callback": {
      post: {
        tags: ["Payments"], summary: "Sandbox provider callback",
        description: "Idempotent by eventId: repeats return the current state with duplicate=true. The amount must match the stored payment. A success for an expired or closed hold is recorded as refund_due and never books.",
        requestBody: body(ref("ProviderEvent")),
        responses: { 200: ok("Applied", ref("PaymentResult")), 400: err, 404: err },
      },
    },
    "/api/reservations": {
      get: {
        tags: ["Reservations"], summary: "List bookings visible to the caller",
        description: "Travelers: their own. Managers: their property, guest email masked. Support/admin: all.",
        parameters: [user, q("ref", { type: "string", example: "TS-8K2Q" }), q("status", { type: "string", enum: ["confirmed", "cancelled", "refunded"] }), q("when", { type: "string", enum: ["upcoming", "past", "all"] }), q("page", { type: "integer" }), q("pageSize", { type: "integer", maximum: 100 })],
        responses: { 200: ok("Page of reservations", { type: "object", properties: { reservations: { type: "array", items: ref("Reservation") }, total: { type: "integer" } } }), 400: err, 401: err },
      },
    },
    "/api/reservations/{id}": { get: { tags: ["Reservations"], summary: "One booking (404 if not visible to the caller)", parameters: [user, idParam("Reservation")], responses: { 200: ok("Reservation"), 404: err } } },
    "/api/reservations/{id}/cancel": {
      post: {
        tags: ["Reservations"], summary: "Cancel a booking",
        description: "Flexible: free until 48 h before 15:00 check-in in the property's timezone, then one night. Non-refundable: no refund. Nights return to inventory.",
        parameters: [user, idParam("Reservation")], responses: { 200: ok("Cancelled"), 403: err, 404: err, 409: err },
      },
    },
    "/api/reservations/{id}/refund": { post: { tags: ["Reservations"], summary: "Refund a cancelled booking (support/admin, repeatable)", parameters: [user, idParam("Reservation")], responses: { 200: ok("Refunded"), 403: err, 404: err, 409: err } } },
    "/api/itinerary": { get: { tags: ["Reservations"], summary: "Traveler's upcoming and past trips", parameters: [user], responses: { 200: ok("Itinerary"), 403: err } } },
    "/api/manager/inventory": {
      get: {
        tags: ["Property inventory"], summary: "Per-night inventory grid for the manager's property",
        parameters: [user, q("from", date, true), q("days", { type: "integer", minimum: 1, maximum: 31 }), q("propertyId", { type: "string" }, false, "Admins only")],
        responses: { 200: ok("Grid"), 403: err },
      },
      patch: {
        tags: ["Property inventory"], summary: "Change rooms on sale or base rate for one night",
        parameters: [user],
        requestBody: body({ type: "object", required: ["roomTypeId", "night"], properties: { roomTypeId: { type: "string" }, night: date, total: { type: "integer", minimum: 0 }, rateCents: { type: ["integer", "null"], minimum: 1000 } } }),
        responses: { 200: ok("Updated"), 400: err, 403: err, 404: err, 409: err },
      },
    },
    "/api/notifications": { get: { tags: ["Operations"], summary: "Emails sent to guests (support/admin)", parameters: [user], responses: { 200: ok("Log"), 403: err } } },
    "/api/admin/stats": { get: { tags: ["Operations"], summary: "Platform totals (admin)", parameters: [user], responses: { 200: ok("Stats"), 403: err } } },
    "/api/analytics/destinations": { get: { tags: ["Operations"], summary: "Bookings, revenue, 30-night occupancy, stay length and lead time per city", parameters: [user], responses: { 200: ok("Analytics"), 403: err } } },
    "/api/admin/reconcile": {
      post: {
        tags: ["Operations"], summary: "Reconcile inventory and payments (admin)",
        description: "Reports inventory counters that disagree with holds/bookings, payments stuck pending >15 min, refunds due and payments with no booking. fix=true rebuilds counters and closes them.",
        parameters: [user], requestBody: body({ type: "object", properties: { fix: { type: "boolean" } } }), responses: { 200: ok("Report"), 403: err },
      },
    },
  },
  components: {
    responses: {
      Error: { description: "Error", content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} } }, requestId: { type: "string" } } } } } },
    },
    schemas: {
      Quote: { type: "object", properties: { nights: { type: "array", items: { type: "object", properties: { night: date, rateCents: { type: "integer" }, label: { type: "string" } } } }, subtotalCents: { type: "integer" }, discountCents: { type: "integer" }, taxCents: { type: "integer" }, totalCents: { type: "integer" }, currency: { const: "EUR" }, ratePlan: { type: "string" } } },
      SearchResult: { type: "object", properties: { property: { type: "object" }, rooms: { type: "array", items: { type: "object", properties: { roomType: { type: "object" }, left: { type: "integer" }, totalCents: { type: "integer" } } } }, fromNightlyCents: { type: "integer" }, totalCents: { type: "integer" }, roomsLeft: { type: "integer" }, score: { type: "number" } } },
      HoldRequest: { type: "object", required: ["roomTypeId", "checkIn", "checkOut", "guests", "ratePlan"], properties: { roomTypeId: { type: "string", example: "r-alfama-dbl" }, checkIn: date, checkOut: date, guests: { type: "integer" }, ratePlan: { type: "string", enum: ["flex", "nonref"] } } },
      Hold: { type: "object", properties: { id: { type: "string", format: "uuid" }, status: { type: "string", enum: ["active", "confirmed", "released", "expired"] }, expiresAt: { type: "string", format: "date-time" }, totalCents: { type: "integer" }, quote: ref("Quote") } },
      ProviderEvent: { type: "object", required: ["eventId", "providerRef", "status", "amountCents"], properties: { eventId: { type: "string" }, providerRef: { type: "string" }, status: { type: "string", enum: ["succeeded", "failed"] }, amountCents: { type: "integer" }, reason: { type: "string" } } },
      PaymentResult: { type: "object", properties: { duplicate: { type: "boolean" }, outcome: { type: "string", enum: ["confirmed", "failed_hold_released", "amount_mismatch", "refund_due", "ignored"] }, payment: { type: "object" }, hold: { type: "object" }, reservation: { type: ["object", "null"] } } },
      Reservation: { type: "object", properties: { id: { type: "string" }, ref: { type: "string" }, status: { type: "string", enum: ["confirmed", "cancelled", "refunded"] }, checkIn: date, checkOut: date, totalCents: { type: "integer" }, cancelFeeCents: { type: ["integer", "null"] }, refundCents: { type: ["integer", "null"] }, feeIfCancelledCents: { type: "integer" } } },
    },
  },
} as const;
