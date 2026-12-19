import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q1 } from "@/lib/db";
import { GET as listRoute } from "@/app/api/reservations/route";
import { GET as getRoute } from "@/app/api/reservations/[id]/route";
import { POST as cancelRoute } from "@/app/api/reservations/[id]/cancel/route";
import { POST as refundRoute } from "@/app/api/reservations/[id]/refund/route";
import { GET as itineraryRoute } from "@/app/api/itinerary/route";
import { ctx, day, req, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(() => pool.end());

const list = async (user: string, qs = "") => {
  const r = await listRoute(req("GET", `/api/reservations${qs}`, user), undefined);
  return { status: r.status, body: await r.json() };
};
const idOf = async (ref: string) => (await q1<{ id: string }>("SELECT id FROM reservations WHERE ref = $1", [ref]))!.id;
const cancel = async (user: string, id: string) => {
  const r = await cancelRoute(req("POST", `/api/reservations/${id}/cancel`, user), ctx({ id }));
  return { status: r.status, body: await r.json() };
};
const refund = async (user: string, id: string) => {
  const r = await refundRoute(req("POST", `/api/reservations/${id}/refund`, user), ctx({ id }));
  return { status: r.status, body: await r.json() };
};

describe("access to bookings", () => {
  it("travelers only see their own bookings", async () => {
    const { body } = await list("u-maya");
    expect(body.reservations.length).toBeGreaterThan(0);
    for (const r of body.reservations) expect(r.userId).toBe("u-maya");
  });

  it("managers see only their property, with guest emails masked", async () => {
    const { body } = await list("u-omar");
    expect(body.reservations.length).toBe(3);
    for (const r of body.reservations) {
      expect(r.propertyId).toBe("p-alfama");
      expect(r.guestEmail).toMatch(/^.\*\*\*@/);
    }
  });

  it("support can look up any booking by ref; a bad ref is a 400", async () => {
    const { body } = await list("u-lena", "?ref=ts-8k2q");
    expect(body.reservations).toHaveLength(1);
    expect(body.reservations[0].guestEmail).toBe("maya@example.com");
    expect((await list("u-lena", "?ref=12345")).status).toBe(400);
  });

  it("someone else's booking looks like it doesn't exist", async () => {
    const id = await idOf("TS-4MPA"); // Jonas's
    expect((await getRoute(req("GET", `/api/reservations/${id}`, "u-maya"), ctx({ id }))).status).toBe(404);
    expect((await getRoute(req("GET", `/api/reservations/${id}`, "u-jonas"), ctx({ id }))).status).toBe(200);
    expect((await getRoute(req("GET", "/api/reservations/not-a-uuid", "u-jonas"), ctx({ id: "not-a-uuid" }))).status).toBe(404);
    expect((await cancel("u-maya", id)).status).toBe(404);
  });

  it("only support and admins refund; managers can't cancel guests' bookings", async () => {
    const id = await idOf("TS-P4NW");
    expect((await refund("u-jonas", id)).status).toBe(403);
    expect((await cancel("u-omar", await idOf("TS-4MPA"))).status).toBe(403);
  });
});

describe("cancellation and refunds", () => {
  it("free cancellation outside 48 h: no fee, nights back on sale, email sent", async () => {
    const id = await idOf("TS-8K2Q"); // check-in in 21 days
    const before = await q1<{ booked: number }>("SELECT booked FROM inventory WHERE room_type_id = 'r-gion-tatami' AND night = $1", [day(21)]);
    const { status, body } = await cancel("u-maya", id);
    expect(status).toBe(200);
    expect(body.reservation).toMatchObject({ status: "cancelled", cancelFeeCents: 0 });
    expect(body.reservation.refundCents).toBe(body.reservation.totalCents);
    const after = await q1<{ booked: number }>("SELECT booked FROM inventory WHERE room_type_id = 'r-gion-tatami' AND night = $1", [day(21)]);
    expect(after!.booked).toBe(before!.booked - 1);
    expect(await q1("SELECT 1 FROM notifications WHERE reservation_id = $1 AND subject LIKE 'Booking cancelled%'", [id])).not.toBeNull();
  });

  it("inside the 48 h window one night is charged", async () => {
    const id = await idOf("TS-ZX3H"); // check-in tomorrow, 2 nights
    const { body } = await cancel("u-maya", id);
    expect(body.reservation.cancelFeeCents).toBe(Math.round(body.reservation.totalCents / 2));
    expect(body.reservation.cancelFeeCents + body.reservation.refundCents).toBe(body.reservation.totalCents);
  });

  it("non-refundable keeps the whole amount", async () => {
    const { body } = await cancel("u-jonas", await idOf("TS-Q7RD"));
    expect(body.reservation.refundCents).toBe(0);
  });

  it("can't cancel twice or cancel a finished stay", async () => {
    expect((await cancel("u-maya", await idOf("TS-8K2Q"))).body.error.code).toBe("invalid_transition");
    expect((await cancel("u-maya", await idOf("TS-H2LM"))).body.error.code).toBe("stay_completed");
  });

  it("refund is a one-way step and repeating it is safe", async () => {
    const id = await idOf("TS-8K2Q");
    const a = await refund("u-lena", id);
    expect(a.body.reservation).toMatchObject({ status: "refunded", alreadyRefunded: false });
    const b = await refund("u-lena", id);
    expect(b.body.reservation).toMatchObject({ status: "refunded", alreadyRefunded: true });
    expect((await refund("u-lena", await idOf("TS-C9VB"))).body.error.code).toBe("invalid_transition"); // still confirmed
    // The database itself rejects going backwards.
    await expect(pool.query("UPDATE reservations SET status = 'confirmed' WHERE id = $1", [id])).rejects.toThrow(/invalid status transition/);
  });
});

describe("itinerary", () => {
  it("splits a traveler's trips into upcoming and past with today's cancellation cost", async () => {
    const r = await itineraryRoute(req("GET", "/api/itinerary", "u-jonas"), undefined);
    const body = await r.json();
    expect(body.upcoming.map((t: { ref: string }) => t.ref)).toContain("TS-C9VB");
    const c9 = body.upcoming.find((t: { ref: string }) => t.ref === "TS-C9VB");
    expect(c9.feeIfCancelledCents).toBe(0);
    expect(c9.property.name).toBe("Camps Bay Suites");
    const maya = await (await itineraryRoute(req("GET", "/api/itinerary", "u-maya"), undefined)).json();
    expect(maya.past.map((t: { ref: string }) => t.ref)).toEqual(["TS-H2LM"]);
    expect((await itineraryRoute(req("GET", "/api/itinerary", "u-lena"), undefined)).status).toBe(403);
  });
});
