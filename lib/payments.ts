import { randomBytes } from "node:crypto";
import { z } from "zod";
import { audit, q1, tx } from "./db";
import { ApiError, conflict, log, notFound } from "./http";
import { expireHolds, shiftInventory, visibleHold, type HoldRow } from "./holds";
import { eur, sendEmail } from "./notify";
import type { User } from "./auth";

// ---------- sandbox provider ----------
export type ProviderEvent = { eventId: string; providerRef: string; status: "succeeded" | "failed"; amountCents: number; reason?: string };
export class ProviderUnavailable extends Error {}

const TIMEOUT_MS = () => Number(process.env.PROVIDER_TIMEOUT_MS ?? 4000);

/**
 * Stand-in for a card provider. `outcome` lets the demo pick the answer; "timeout" never answers,
 * which exercises our timeout handling the way a provider outage would.
 */
export async function sandboxCharge(providerRef: string, amountCents: number, outcome: "succeed" | "fail" | "timeout"): Promise<ProviderEvent> {
  const call = new Promise<ProviderEvent>((resolve) => {
    if (outcome === "timeout") return; // provider hangs
    setTimeout(() => resolve({
      eventId: `evt_${randomBytes(8).toString("hex")}`, providerRef, amountCents,
      status: outcome === "succeed" ? "succeeded" : "failed",
      ...(outcome === "fail" ? { reason: "card_declined" } : {}),
    }), 50);
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ProviderUnavailable("payment provider timed out")), TIMEOUT_MS()); });
  try { return await Promise.race([call, timeout]); } finally { clearTimeout(timer); }
}

const refCode = (len = 6) => "TS-" + Array.from(randomBytes(len), (b) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 32]).join("");

// ---------- checkout ----------
export const payShape = z.object({
  outcome: z.enum(["succeed", "fail", "timeout"]).default("succeed"),
  guestName: z.string().trim().min(2, "Enter the lead guest's name").max(120),
  guestEmail: z.email("Enter a valid email").max(200),
});

/**
 * Start a payment for a hold and pass the provider's answer through the same handler the callback uses.
 * The hold row is locked while the payment is opened, so an expired hold can never be paid.
 */
export async function payForHold(user: User, holdId: string, input: unknown) {
  const s = payShape.parse(input);
  const payment = await tx(async (c) => {
    await expireHolds(c);
    const h = await visibleHold(c, user, holdId, true);
    if (h.userId !== user.id) throw notFound("Hold");
    if (h.status === "expired") throw conflict("Your hold expired and the room was released. Search again to rebook.", "hold_expired");
    if (h.status !== "active") throw conflict(`This hold is ${h.status}`, `hold_${h.status}`);
    // A newer attempt supersedes any payment still pending for this hold.
    await c.query("UPDATE payments SET status = 'failed', failure = 'superseded', updated_at = now() WHERE hold_id = $1 AND status = 'pending'", [holdId]);
    const providerRef = `sbx_${randomBytes(6).toString("hex")}`;
    const p = await q1<{ id: string; providerRef: string; amountCents: number }>(
      `INSERT INTO payments (hold_id, provider_ref, amount_cents, guest) VALUES ($1, $2, $3, $4)
       RETURNING id, provider_ref AS "providerRef", amount_cents AS "amountCents"`,
      [holdId, providerRef, h.totalCents, { name: s.guestName, email: s.guestEmail }], c);
    await audit(c, "payment", p!.id, "started", user.id, { holdId, amountCents: h.totalCents });
    return p!;
  });

  let event: ProviderEvent;
  try {
    event = await sandboxCharge(payment.providerRef, payment.amountCents, s.outcome);
  } catch (e) {
    if (!(e instanceof ProviderUnavailable)) throw e;
    log("warn", "payment provider unavailable", { providerRef: payment.providerRef });
    // Not retried automatically: a charge isn't safe to repeat blindly. The payment stays pending and the hold stays
    // active, so the traveler can try again; a late callback for this attempt is still handled correctly.
    throw new ApiError(502, "provider_unavailable", "The payment provider didn't answer. You have not been charged; please try again.", { providerRef: payment.providerRef });
  }
  return handlePaymentEvent(event);
}

export const eventShape = z.object({
  eventId: z.string().min(4).max(100),
  providerRef: z.string().min(4).max(100),
  status: z.enum(["succeeded", "failed"]),
  amountCents: z.number().int().positive(),
  reason: z.string().max(100).optional(),
});

/**
 * Apply a provider event. Idempotent: an event id is processed once; repeats return the current state.
 * Only a successful, correctly priced payment for a still-active hold confirms a booking.
 */
export async function handlePaymentEvent(input: unknown) {
  const ev = eventShape.parse(input);
  return tx(async (c) => {
    const pay = await q1<{ id: string; holdId: string; status: string; amountCents: number; guest: { name: string; email: string } }>(
      `SELECT id, hold_id AS "holdId", status, amount_cents AS "amountCents", guest FROM payments WHERE provider_ref = $1 FOR UPDATE`, [ev.providerRef], c);
    if (!pay) throw notFound("Payment");

    const fresh = await c.query("INSERT INTO payment_events (event_id, provider_ref, payload, outcome) VALUES ($1, $2, $3, 'pending') ON CONFLICT DO NOTHING", [ev.eventId, ev.providerRef, ev]);
    if (fresh.rowCount === 0) return { duplicate: true, ...(await state(c, pay.holdId, pay.id)) };

    const h = (await q1<HoldRow & { timezone: string }>(
      `SELECT h.id, h.user_id AS "userId", h.room_type_id AS "roomTypeId", h.check_in AS "checkIn", h.check_out AS "checkOut", h.guests, h.rate_plan AS "ratePlan",
              h.quote, h.total_cents AS "totalCents", h.status, h.expires_at AS "expiresAt", rt.property_id AS "propertyId"
         FROM holds h JOIN room_types rt ON rt.id = h.room_type_id WHERE h.id = $1 FOR UPDATE OF h`, [pay.holdId], c))!;
    const outcome = await apply(c, ev, pay, h);
    await c.query("UPDATE payment_events SET outcome = $2 WHERE event_id = $1", [ev.eventId, outcome]);
    return { duplicate: false, outcome, ...(await state(c, pay.holdId, pay.id)) };
  });
}

type Pay = { id: string; holdId: string; status: string; amountCents: number; guest: { name: string; email: string } };

async function apply(c: import("pg").PoolClient, ev: z.infer<typeof eventShape>, pay: Pay, h: HoldRow): Promise<string> {
  const setPay = (status: string, failure: string | null = null) =>
    c.query("UPDATE payments SET status = $2, failure = $3, updated_at = now() WHERE id = $1", [pay.id, status, failure]);
  const releaseIfActive = async (why: "released" | "expired") => {
    if (h.status !== "active") return;
    await c.query("UPDATE holds SET status = $2 WHERE id = $1", [h.id, why]);
    await shiftInventory(c, h.roomTypeId, h.checkIn, h.checkOut, "release");
    h.status = why;
  };

  if (pay.status !== "pending") {
    // Late event for a payment we've already settled (e.g. superseded attempt that then succeeded).
    if (ev.status === "succeeded" && pay.status === "failed") {
      await setPay("refund_due", "late_success");
      await audit(c, "payment", pay.id, "refund_due", "system", { reason: "success after payment was closed" });
      return "refund_due";
    }
    return "ignored";
  }

  if (ev.status === "failed") {
    await setPay("failed", ev.reason ?? "declined");
    await releaseIfActive("released");
    await audit(c, "payment", pay.id, "failed", "system", { reason: ev.reason });
    return "failed_hold_released";
  }

  if (ev.amountCents !== pay.amountCents) {
    // Never confirm a booking on a payment that doesn't match what we asked for.
    await setPay("refund_due", "amount_mismatch");
    await releaseIfActive("released");
    await audit(c, "payment", pay.id, "amount_mismatch", "system", { expected: pay.amountCents, got: ev.amountCents });
    return "amount_mismatch";
  }

  const expired = h.status === "active" && new Date(h.expiresAt).getTime() < Date.now();
  if (expired) await releaseIfActive("expired");
  if (h.status !== "active") {
    await setPay("refund_due", `hold_${h.status}`);
    await sendEmail(c, pay.guest.email, "Payment will be returned", `Your hold ended before the payment arrived, so no booking was made. ${eur(pay.amountCents)} will be refunded.`);
    await audit(c, "payment", pay.id, "refund_due", "system", { holdStatus: h.status });
    return "refund_due";
  }

  await setPay("succeeded");
  await c.query("UPDATE holds SET status = 'confirmed' WHERE id = $1", [h.id]);
  await shiftInventory(c, h.roomTypeId, h.checkIn, h.checkOut, "confirm");
  const ref = refCode();
  const r = (await q1<{ id: string }>(
    `INSERT INTO reservations (ref, hold_id, user_id, guest_name, guest_email, property_id, room_type_id, check_in, check_out, guests, rate_plan, quote, total_cents, payment_ref)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
    [ref, h.id, h.userId, pay.guest.name, pay.guest.email, h.propertyId, h.roomTypeId, h.checkIn, h.checkOut, h.guests, h.ratePlan, h.quote, h.totalCents, ev.providerRef], c))!;
  const names = (await q1<{ p: string; rt: string }>("SELECT p.name AS p, rt.name AS rt FROM room_types rt JOIN properties p ON p.id = rt.property_id WHERE rt.id = $1", [h.roomTypeId], c))!;
  await sendEmail(c, pay.guest.email, `Booking confirmed ${ref}`, `${names.p} · ${names.rt} · ${h.checkIn} → ${h.checkOut} · paid ${eur(h.totalCents)}`, r.id);
  await audit(c, "reservation", r.id, "confirmed", h.userId, { ref, providerRef: ev.providerRef });
  return "confirmed";
}

async function state(c: import("pg").PoolClient, holdId: string, paymentId: string) {
  const payment = await q1(`SELECT id, provider_ref AS "providerRef", status, amount_cents AS "amountCents", failure FROM payments WHERE id = $1`, [paymentId], c);
  const hold = await q1(`SELECT id, status FROM holds WHERE id = $1`, [holdId], c);
  const reservation = await q1(`SELECT id, ref, status, total_cents AS "totalCents", payment_ref AS "paymentRef" FROM reservations WHERE hold_id = $1`, [holdId], c);
  return { payment, hold, reservation };
}
