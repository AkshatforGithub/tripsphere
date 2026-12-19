import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q, q1 } from "@/lib/db";
import { POST as holdRoute } from "@/app/api/holds/route";
import { DELETE as releaseRoute, GET as getHoldRoute } from "@/app/api/holds/[id]/route";
import { POST as payRoute } from "@/app/api/holds/[id]/pay/route";
import { POST as callbackRoute } from "@/app/api/payments/callback/route";
import { ctx, day, req, resetDb } from "./helpers";

beforeAll(async () => { await resetDb(); process.env.PROVIDER_TIMEOUT_MS = "300"; });
afterAll(() => pool.end());

const MAYA = "u-maya", JONAS = "u-jonas";
const guest = { guestName: "Maya Fernandes", guestEmail: "maya@example.com" };

async function hold(user: string, b: Record<string, unknown>, headers: Record<string, string> = {}) {
  const r = await holdRoute(req("POST", "/api/holds", user, { guests: 2, ratePlan: "flex", ...b }, headers), undefined);
  return { status: r.status, body: await r.json() };
}
async function pay(user: string, id: string, outcome: string) {
  const r = await payRoute(req("POST", `/api/holds/${id}/pay`, user, { outcome, ...guest }), ctx({ id }));
  return { status: r.status, body: await r.json() };
}
const inv = (rt: string, night: string) => q1<{ total: number; held: number; booked: number }>("SELECT total, held, booked FROM inventory WHERE room_type_id = $1 AND night = $2", [rt, night]);

describe("holds", () => {
  it("places a hold, takes a unit of inventory for every night and prices it", async () => {
    const { status, body } = await hold(MAYA, { roomTypeId: "r-tejo-std", checkIn: day(50), checkOut: day(53) });
    expect(status).toBe(201);
    expect(body.hold).toMatchObject({ status: "active", roomTypeId: "r-tejo-std" });
    expect(body.hold.quote.nights).toHaveLength(3);
    for (const n of [50, 51, 52]) expect((await inv("r-tejo-std", day(n)))!.held).toBe(1);
    expect((await inv("r-tejo-std", day(53)))!.held).toBe(0); // check-out night isn't held
    await releaseRoute(req("DELETE", `/api/holds/${body.hold.id}`, MAYA), ctx({ id: body.hold.id }));
    expect((await inv("r-tejo-std", day(50)))!.held).toBe(0);
  });

  it("replays the same hold for a repeated Idempotency-Key", async () => {
    const a = await hold(MAYA, { roomTypeId: "r-kamo-std", checkIn: day(60), checkOut: day(61) }, { "idempotency-key": "k-1" });
    const b = await hold(MAYA, { roomTypeId: "r-kamo-std", checkIn: day(60), checkOut: day(61) }, { "idempotency-key": "k-1" });
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ replayed: true, hold: { id: a.body.hold.id } });
    expect((await inv("r-kamo-std", day(60)))!.held).toBe(1);
    await releaseRoute(req("DELETE", `/api/holds/${a.body.hold.id}`, MAYA), ctx({ id: a.body.hold.id }));
  });

  it("validates input and roles", async () => {
    expect((await hold(MAYA, { roomTypeId: "r-tejo-std", checkIn: day(5), checkOut: day(4) })).status).toBe(400);
    expect((await hold(MAYA, { roomTypeId: "r-tejo-std", checkIn: day(-2), checkOut: day(1) })).body.error.code).toBe("past_date");
    expect((await hold(MAYA, { roomTypeId: "r-tejo-std", checkIn: day(5), checkOut: day(6), guests: 3 })).body.error.code).toBe("too_many_guests");
    expect((await hold(MAYA, { roomTypeId: "nope", checkIn: day(5), checkOut: day(6) })).status).toBe(404);
    expect((await hold(MAYA, { roomTypeId: "r-tejo-std", checkIn: day(400), checkOut: day(401) })).body.error.code).toBe("not_on_sale");
    expect((await hold("u-omar", { roomTypeId: "r-tejo-std", checkIn: day(5), checkOut: day(6) })).status).toBe(403);
    expect((await hold("", { roomTypeId: "r-tejo-std", checkIn: day(5), checkOut: day(6) })).status).toBe(401);
  });

  it("hides another traveler's hold", async () => {
    const { body } = await hold(MAYA, { roomTypeId: "r-tejo-std", checkIn: day(70), checkOut: day(71) });
    const r = await getHoldRoute(req("GET", `/api/holds/${body.hold.id}`, JONAS), ctx({ id: body.hold.id }));
    expect(r.status).toBe(404);
    expect((await pay(JONAS, body.hold.id, "succeed")).status).toBe(404);
    await releaseRoute(req("DELETE", `/api/holds/${body.hold.id}`, MAYA), ctx({ id: body.hold.id }));
  });
});

describe("capstone: no double booking", () => {
  it("lets exactly one of many concurrent holds take the last room", async () => {
    // Garden Suite has one room. Overlapping stays from different travelers race for it.
    const stays = [[80, 83], [81, 84], [82, 85], [80, 82], [81, 82], [82, 83]];
    const users = [MAYA, JONAS, MAYA, JONAS, MAYA, JONAS];
    const results = await Promise.all(stays.map(([a, b], i) => hold(users[i], { roomTypeId: "r-gion-suite", checkIn: day(a), checkOut: day(b) })));
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(1);
    for (const r of results.filter((r) => r.status !== 201)) expect(r.body.error.code).toBe("sold_out");
    const rows = await q<{ held: number; booked: number; total: number }>("SELECT held, booked, total FROM inventory WHERE room_type_id = 'r-gion-suite' AND night BETWEEN $1 AND $2", [day(80), day(84)]);
    for (const r of rows) expect(r.held + r.booked).toBeLessThanOrEqual(r.total);
    await releaseRoute(req("DELETE", `/api/holds/${ok[0].body.hold.id}`, users[results.indexOf(ok[0])]), ctx({ id: ok[0].body.hold.id }));
  });

  it("the database refuses overbooking even if application checks are bypassed", async () => {
    await expect(pool.query("UPDATE inventory SET booked = total + 1 WHERE room_type_id = 'r-gion-suite' AND night = $1", [day(90)])).rejects.toMatchObject({ constraint: "no_overbooking" });
  });

  it("caps active holds per traveler", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await hold(JONAS, { roomTypeId: "r-tejo-std", checkIn: day(100 + i), checkOut: day(101 + i) })).body.hold.id);
    expect((await hold(JONAS, { roomTypeId: "r-tejo-std", checkIn: day(110), checkOut: day(111) })).body.error.code).toBe("too_many_holds");
    for (const id of ids) await releaseRoute(req("DELETE", `/api/holds/${id}`, JONAS), ctx({ id }));
  });
});

describe("capstone: expired holds release inventory", () => {
  it("expires overdue holds on the next request and frees their nights", async () => {
    const { body } = await hold(MAYA, { roomTypeId: "r-alfama-loft", checkIn: day(120), checkOut: day(122) });
    expect((await inv("r-alfama-loft", day(120)))!.held).toBe(1);
    // Jonas can't get it while it's held...
    expect((await hold(JONAS, { roomTypeId: "r-alfama-loft", checkIn: day(121), checkOut: day(123) })).body.error.code).toBe("sold_out");
    await pool.query("UPDATE holds SET expires_at = now() - interval '1 second' WHERE id = $1", [body.hold.id]);
    // ...but once it lapses, the next hold attempt sweeps it and succeeds.
    const j = await hold(JONAS, { roomTypeId: "r-alfama-loft", checkIn: day(121), checkOut: day(123) });
    expect(j.status).toBe(201);
    expect((await q1("SELECT status FROM holds WHERE id = $1", [body.hold.id]))!.status).toBe("expired");
    expect(await inv("r-alfama-loft", day(120))).toMatchObject({ held: 0 });
    expect(await inv("r-alfama-loft", day(121))).toMatchObject({ held: 1 });
    // Paying for the expired hold is refused.
    expect((await pay(MAYA, body.hold.id, "succeed")).body.error.code).toBe("hold_expired");
    await releaseRoute(req("DELETE", `/api/holds/${j.body.hold.id}`, JONAS), ctx({ id: j.body.hold.id }));
  });
});

describe("capstone: payment", () => {
  it("success confirms the booking, moves held to booked and sends an email", async () => {
    const { body } = await hold(MAYA, { roomTypeId: "r-bokaap-dbl", checkIn: day(130), checkOut: day(132) });
    const p = await pay(MAYA, body.hold.id, "succeed");
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ outcome: "confirmed", payment: { status: "succeeded" }, hold: { status: "confirmed" }, reservation: { status: "confirmed" } });
    expect(p.body.reservation.ref).toMatch(/^TS-[A-Z2-9]{6}$/);
    expect(await inv("r-bokaap-dbl", day(130))).toMatchObject({ held: 0, booked: 1 });
    const mail = await q1("SELECT subject FROM notifications WHERE reservation_id = $1", [p.body.reservation.id]);
    expect(mail!.subject).toContain(p.body.reservation.ref);
    // Paying again is refused.
    expect((await pay(MAYA, body.hold.id, "succeed")).body.error.code).toBe("hold_confirmed");
  });

  it("failure never leaves a confirmed booking and frees the room", async () => {
    const { body } = await hold(MAYA, { roomTypeId: "r-bokaap-fam", checkIn: day(130), checkOut: day(131) });
    const p = await pay(MAYA, body.hold.id, "fail");
    expect(p.body).toMatchObject({ outcome: "failed_hold_released", payment: { status: "failed" }, hold: { status: "released" }, reservation: null });
    expect(await inv("r-bokaap-fam", day(130))).toMatchObject({ held: 0, booked: 0 });
    expect((await q1("SELECT count(*)::int AS n FROM reservations WHERE hold_id = $1", [body.hold.id]))!.n).toBe(0);
  });

  it("a provider timeout keeps the hold so the traveler can retry, and a late success for the old attempt is flagged for refund", async () => {
    const { body } = await hold(MAYA, { roomTypeId: "r-camps-ocean", checkIn: day(140), checkOut: day(141) });
    const t = await pay(MAYA, body.hold.id, "timeout");
    expect(t.status).toBe(502);
    expect(t.body.error.code).toBe("provider_unavailable");
    const stale = t.body.error.details.providerRef;
    expect((await q1("SELECT status FROM holds WHERE id = $1", [body.hold.id]))!.status).toBe("active");
    const ok = await pay(MAYA, body.hold.id, "succeed");
    expect(ok.body.outcome).toBe("confirmed");
    // The provider finally answers for the first attempt.
    const amount = ok.body.payment.amountCents;
    const late = await callbackRoute(req("POST", "/api/payments/callback", undefined, { eventId: "evt_late_1", providerRef: stale, status: "succeeded", amountCents: amount }), undefined);
    expect((await late.json()).outcome).toBe("refund_due");
    expect((await q1("SELECT count(*)::int AS n FROM reservations WHERE hold_id = $1", [body.hold.id]))!.n).toBe(1);
  });

  it("deduplicates repeated callbacks", async () => {
    const { body } = await hold(JONAS, { roomTypeId: "r-kamo-std", checkIn: day(150), checkOut: day(152) });
    const t = await pay(JONAS, body.hold.id, "timeout");
    const ref = t.body.error.details.providerRef;
    const amount = body.hold.totalCents;
    const send = async () => (await callbackRoute(req("POST", "/api/payments/callback", undefined, { eventId: "evt_dup_1", providerRef: ref, status: "succeeded", amountCents: amount }), undefined)).json();
    const [a, b] = await Promise.all([send(), send()]);
    const first = a.duplicate ? b : a, second = a.duplicate ? a : b;
    expect(first.outcome).toBe("confirmed");
    expect(second.duplicate).toBe(true);
    expect((await send()).reservation.ref).toBe(first.reservation.ref);
    expect(await inv("r-kamo-std", day(150))).toMatchObject({ held: 0, booked: 1 });
    expect((await q1("SELECT count(*)::int AS n FROM reservations WHERE hold_id = $1", [body.hold.id]))!.n).toBe(1);
  });

  it("refuses to confirm when the paid amount doesn't match", async () => {
    const { body } = await hold(JONAS, { roomTypeId: "r-tejo-fam", checkIn: day(160), checkOut: day(161) });
    const t = await pay(JONAS, body.hold.id, "timeout");
    const r = await callbackRoute(req("POST", "/api/payments/callback", undefined, { eventId: "evt_mm_1", providerRef: t.body.error.details.providerRef, status: "succeeded", amountCents: 100 }), undefined);
    const j = await r.json();
    expect(j).toMatchObject({ outcome: "amount_mismatch", payment: { status: "refund_due" }, hold: { status: "released" }, reservation: null });
  });

  it("a success that arrives after the hold expired does not book; it is marked for refund", async () => {
    const { body } = await hold(JONAS, { roomTypeId: "r-tejo-std", checkIn: day(170), checkOut: day(171) });
    const t = await pay(JONAS, body.hold.id, "timeout");
    await pool.query("UPDATE holds SET expires_at = now() - interval '1 second' WHERE id = $1", [body.hold.id]);
    const r = await (await callbackRoute(req("POST", "/api/payments/callback", undefined, { eventId: "evt_exp_1", providerRef: t.body.error.details.providerRef, status: "succeeded", amountCents: body.hold.totalCents }), undefined)).json();
    expect(r).toMatchObject({ outcome: "refund_due", hold: { status: "expired" }, reservation: null });
    expect(await inv("r-tejo-std", day(170))).toMatchObject({ held: 0, booked: 0 });
  });

  it("rejects malformed and unknown callbacks", async () => {
    expect((await callbackRoute(req("POST", "/api/payments/callback", undefined, { eventId: "x" }), undefined)).status).toBe(400);
    expect((await callbackRoute(req("POST", "/api/payments/callback", undefined, { eventId: "evt_zz", providerRef: "sbx_unknown", status: "succeeded", amountCents: 5 }), undefined)).status).toBe(404);
  });
});
