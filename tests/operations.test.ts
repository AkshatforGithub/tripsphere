import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q1 } from "@/lib/db";
import { GET as gridRoute, PATCH as nightRoute } from "@/app/api/manager/inventory/route";
import { GET as notesRoute } from "@/app/api/notifications/route";
import { GET as statsRoute } from "@/app/api/admin/stats/route";
import { POST as reconcileRoute } from "@/app/api/admin/reconcile/route";
import { GET as analyticsRoute } from "@/app/api/analytics/destinations/route";
import { POST as holdRoute } from "@/app/api/holds/route";
import { POST as cancelRoute } from "@/app/api/reservations/[id]/cancel/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { ctx, day, req, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(() => pool.end());

const json = async (r: Response) => ({ status: r.status, body: await r.json() });
const patch = (user: string, b: unknown) => nightRoute(req("PATCH", "/api/manager/inventory", user, b), undefined).then(json);

describe("manager inventory", () => {
  it("shows the manager's own property grid, night by night", async () => {
    const { status, body } = await json(await gridRoute(req("GET", `/api/manager/inventory?from=${day(0)}&days=14`, "u-omar"), undefined));
    expect(status).toBe(200);
    expect(body.property.id).toBe("p-alfama");
    expect(body.rows).toHaveLength(3);
    expect(body.rows[0].nights).toHaveLength(14);
    const dbl = body.rows.find((r: { roomType: { id: string } }) => r.roomType.id === "r-alfama-dbl");
    expect(dbl.nights[5]).toMatchObject({ night: day(5), total: 4, booked: 1 }); // TS-4MPA
  });

  it("can't see or edit another property", async () => {
    expect((await gridRoute(req("GET", `/api/manager/inventory?from=${day(0)}&propertyId=p-gion`, "u-omar"), undefined)).status).toBe(200); // ignored: always own property
    expect((await patch("u-omar", { roomTypeId: "r-gion-suite", night: day(10), total: 5 })).status).toBe(403);
    expect((await gridRoute(req("GET", `/api/manager/inventory?from=${day(0)}`, "u-maya"), undefined)).status).toBe(403);
    expect((await gridRoute(req("GET", `/api/manager/inventory?from=${day(0)}&propertyId=p-gion`, "u-admin"), undefined)).status).toBe(200);
  });

  it("changes rooms on sale and rates, and the new rate shows up in quotes", async () => {
    const r = await patch("u-omar", { roomTypeId: "r-alfama-twin", night: day(60), total: 5, rateCents: 20000 });
    expect(r.body.night).toMatchObject({ total: 5, rateCents: 20000 });
    const h = await json(await holdRoute(req("POST", "/api/holds", "u-maya", { roomTypeId: "r-alfama-twin", checkIn: day(60), checkOut: day(61), guests: 2, ratePlan: "flex" }), undefined));
    expect(h.body.hold.quote.nights[0].rateCents).toBeGreaterThanOrEqual(20000);
    expect(await q1("SELECT 1 FROM audit_log WHERE entity = 'inventory' AND entity_id = $1", [`r-alfama-twin:${day(60)}`])).not.toBeNull();
  });

  it("refuses to sell fewer rooms than are held or booked, and bad values", async () => {
    // Night day(60) now has 1 held (above).
    expect((await patch("u-omar", { roomTypeId: "r-alfama-twin", night: day(60), total: 0 })).body.error.code).toBe("below_committed");
    expect((await patch("u-omar", { roomTypeId: "r-alfama-twin", night: day(60), rateCents: 50 })).status).toBe(400);
    expect((await patch("u-omar", { roomTypeId: "r-alfama-twin", night: day(60) })).status).toBe(400);
    expect((await patch("u-omar", { roomTypeId: "r-alfama-twin", night: day(900), total: 2 })).status).toBe(404);
  });
});

describe("support and admin", () => {
  it("support reads the notification log; travelers can't", async () => {
    const n = await json(await notesRoute(req("GET", "/api/notifications", "u-lena"), undefined));
    expect(n.body.notifications.length).toBeGreaterThan(0);
    expect((await notesRoute(req("GET", "/api/notifications", "u-maya"), undefined)).status).toBe(403);
  });

  it("admin stats and destination analytics", async () => {
    const s = await json(await statsRoute(req("GET", "/api/admin/stats", "u-admin"), undefined));
    expect(s.body).toMatchObject({ properties: 6, roomTypes: 12 });
    expect(s.body.confirmed).toBeGreaterThan(0);
    const a = await json(await analyticsRoute(req("GET", "/api/analytics/destinations", "u-admin"), undefined));
    const lis = a.body.destinations.find((d: { city: string }) => d.city === "Lisbon");
    expect(lis.bookings).toBeGreaterThanOrEqual(3);
    expect(lis.occupancyPct30).toBeGreaterThan(0);
    expect(lis.occupancyPct30).toBe(Math.round((1000 * lis.bookedNights30) / lis.roomNights30) / 10);
    expect((await statsRoute(req("GET", "/api/admin/stats", "u-lena"), undefined)).status).toBe(403);
  });

  it("health reports the database", async () => {
    expect((await json(await healthRoute(req("GET", "/api/health"), undefined))).body).toMatchObject({ status: "ok", db: "ok" });
  });
});

describe("incident drills", () => {
  it("stale inventory: reconcile finds counters that drifted from holds and bookings and rebuilds them", async () => {
    // Simulate a bad deploy that forgot to decrement on cancel.
    await pool.query("UPDATE inventory SET booked = booked + 1 WHERE room_type_id = 'r-tejo-fam' AND night = $1", [day(20)]);
    const check = await json(await reconcileRoute(req("POST", "/api/admin/reconcile", "u-admin", { fix: false }), undefined));
    expect(check.body.inventoryDrift).toEqual([{ roomTypeId: "r-tejo-fam", night: day(20), held: 0, booked: 1, expectedHeld: 0, expectedBooked: 0 }]);
    const fix = await json(await reconcileRoute(req("POST", "/api/admin/reconcile", "u-admin", { fix: true }), undefined));
    expect(fix.body.fixed).toBe(true);
    const after = await json(await reconcileRoute(req("POST", "/api/admin/reconcile", "u-admin", {}), undefined));
    expect(after.body.inventoryDrift).toEqual([]);
    expect((await reconcileRoute(req("POST", "/api/admin/reconcile", "u-lena", {}), undefined)).status).toBe(403);
  });

  it("cancellation failure: if returning nights fails, nothing is half-done", async () => {
    const r = await q1<{ id: string; check_in: string }>("SELECT id, check_in FROM reservations WHERE ref = 'TS-C9VB'");
    const saved = await q1("SELECT * FROM inventory WHERE room_type_id = 'r-camps-ocean' AND night = $1", [r!.check_in]);
    await pool.query("DELETE FROM inventory WHERE room_type_id = 'r-camps-ocean' AND night = $1", [r!.check_in]);
    const res = await cancelRoute(req("POST", `/api/reservations/${r!.id}/cancel`, "u-jonas"), ctx({ id: r!.id }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toEqual({ code: "internal", message: "Something went wrong" }); // no internals leak
    expect((await q1("SELECT status FROM reservations WHERE id = $1", [r!.id]))!.status).toBe("confirmed");
    expect(await q1("SELECT 1 FROM notifications WHERE reservation_id = $1 AND subject LIKE 'Booking cancelled%'", [r!.id])).toBeNull();
    await pool.query("INSERT INTO inventory (room_type_id, night, total, held, booked) VALUES ($1, $2, $3, $4, $5)", ["r-camps-ocean", r!.check_in, saved!.total, saved!.held, saved!.booked]);
    expect((await cancelRoute(req("POST", `/api/reservations/${r!.id}/cancel`, "u-jonas"), ctx({ id: r!.id }))).status).toBe(200);
  });
});
