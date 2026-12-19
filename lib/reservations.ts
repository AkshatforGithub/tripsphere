import { z } from "zod";
import { audit, pool, q, q1, tx, type Db } from "./db";
import { conflict, forbidden, notFound } from "./http";
import { shiftInventory } from "./holds";
import { eur, sendEmail } from "./notify";
import { cancellationFee } from "./pricing";
import { checkInInstant, localToday } from "./time";
import { maskEmail, type User } from "./auth";
import type { Quote } from "./types";

const VIEW = `
  SELECT r.id, r.ref, r.hold_id AS "holdId", r.user_id AS "userId", r.guest_name AS "guestName", r.guest_email AS "guestEmail",
         r.property_id AS "propertyId", r.room_type_id AS "roomTypeId", r.check_in AS "checkIn", r.check_out AS "checkOut",
         r.guests, r.rate_plan AS "ratePlan", r.quote, r.total_cents AS "totalCents", r.status,
         r.cancel_fee_cents AS "cancelFeeCents", r.refund_cents AS "refundCents", r.created_at AS "createdAt",
         r.cancelled_at AS "cancelledAt", r.refunded_at AS "refundedAt", r.payment_ref AS "paymentRef",
         jsonb_build_object('id', p.id, 'name', p.name, 'city', p.city, 'country', p.country, 'area', p.area, 'timezone', p.timezone,
           'stars', p.stars, 'rating', p.rating::float, 'hue', p.hue, 'lat', p.lat, 'lng', p.lng, 'taxPct', p.tax_pct, 'amenities', p.amenities, 'blurb', p.blurb) AS property,
         jsonb_build_object('id', rt.id, 'propertyId', rt.property_id, 'name', rt.name, 'beds', rt.beds, 'maxGuests', rt.max_guests,
           'baseRateCents', rt.base_rate_cents, 'total', rt.default_total) AS "roomType"
    FROM reservations r JOIN properties p ON p.id = r.property_id JOIN room_types rt ON rt.id = r.room_type_id`;

type Row = {
  id: string; ref: string; userId: string; guestEmail: string; propertyId: string; roomTypeId: string; checkIn: string; checkOut: string;
  ratePlan: "flex" | "nonref"; quote: Quote; totalCents: number; status: "confirmed" | "cancelled" | "refunded";
  cancelFeeCents: number | null; refundCents: number | null; paymentRef: string; property: { timezone: string; name: string }; guestName: string;
};

/** What a cancellation would cost right now, using check-in at 15:00 in the property's timezone. */
const feeNow = (r: Row, now = new Date()) =>
  cancellationFee({ ...r.quote, ratePlan: r.ratePlan, totalCents: r.totalCents }, checkInInstant(r.checkIn, r.property.timezone), now);

/** Shape a row for the viewer: managers see a masked email, nobody sees the internal quote blob unless it's theirs. */
function present(u: User, r: Row) {
  const base = { ...r, feeIfCancelledCents: r.status === "confirmed" ? feeNow(r) : 0 };
  if (u.role === "manager") return { ...base, guestEmail: maskEmail(r.guestEmail) };
  return base;
}

function scope(u: User): { where: string; args: unknown[] } {
  if (u.role === "traveler") return { where: "r.user_id = $1", args: [u.id] };
  if (u.role === "manager") return { where: "r.property_id = $1", args: [u.property_id] };
  return { where: "TRUE", args: [] };
}

export const listShape = z.object({
  ref: z.string().trim().toUpperCase().regex(/^TS-[A-Z0-9]{4,8}$/, "Refs look like TS-8K2Q").optional(),
  status: z.enum(["confirmed", "cancelled", "refunded"]).optional(),
  when: z.enum(["upcoming", "past", "all"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export async function listReservations(u: User, input: unknown) {
  const f = listShape.parse(input);
  const s = scope(u);
  const args = [...s.args];
  const conds = [s.where];
  if (f.ref) { args.push(f.ref); conds.push(`r.ref = $${args.length}`); }
  if (f.status) { args.push(f.status); conds.push(`r.status = $${args.length}`); }
  if (f.when === "upcoming") conds.push("r.check_out >= current_date");
  if (f.when === "past") conds.push("r.check_out < current_date");
  const where = conds.join(" AND ");
  const total = (await q1<{ n: number }>(`SELECT count(*)::int AS n FROM reservations r WHERE ${where}`, args))!.n;
  args.push(f.pageSize, (f.page - 1) * f.pageSize);
  const rows = await q<Row>(`${VIEW} WHERE ${where} ORDER BY ${u.role === "traveler" || u.role === "manager" ? "r.check_in" : "r.created_at DESC"} LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  return { reservations: rows.map((r) => present(u, r)), total, page: f.page, pageSize: f.pageSize };
}

async function visible(db: Db, u: User, id: string, lock = false) {
  if (!z.uuid().safeParse(id).success) throw notFound("Reservation");
  const s = scope(u);
  const r = await q1<Row>(`${VIEW} WHERE r.id = $${s.args.length + 1} AND ${s.where} ${lock ? "FOR UPDATE OF r" : ""}`, [...s.args, id], db);
  // Not yours looks the same as not there, so refs and ids can't be probed.
  if (!r) throw notFound("Reservation");
  return r;
}

export async function getReservation(u: User, id: string) {
  return present(u, await visible(pool, u, id));
}

/** Cancel a confirmed booking: charge the policy fee, refund the rest, return the nights to inventory. */
export async function cancelReservation(u: User, id: string) {
  if (u.role === "manager") throw forbidden("Ask support to cancel a guest booking");
  return tx(async (c) => {
    const r = await visible(c, u, id, true);
    if (r.status !== "confirmed") throw conflict(`This booking is already ${r.status}`, "invalid_transition");
    if (r.checkOut <= localToday(r.property.timezone)) throw conflict("This stay has already finished", "stay_completed");
    const fee = feeNow(r);
    const refund = r.totalCents - fee;
    await c.query(
      "UPDATE reservations SET status = 'cancelled', cancel_fee_cents = $2, refund_cents = $3, cancelled_at = now() WHERE id = $1",
      [id, fee, refund]);
    await shiftInventory(c, r.roomTypeId, r.checkIn, r.checkOut, "cancel");
    await sendEmail(c, r.guestEmail, `Booking cancelled ${r.ref}`, `${r.property.name} · ${r.checkIn} → ${r.checkOut}. Fee ${eur(fee)}, refund ${eur(refund)}.`, id);
    await audit(c, "reservation", id, "cancelled", u.id, { fee, refund });
    return present(u, { ...r, status: "cancelled", cancelFeeCents: fee, refundCents: refund });
  });
}

/** Issue the refund for a cancelled booking (sandbox). Repeating it returns the refunded booking unchanged. */
export async function refundReservation(u: User, id: string) {
  return tx(async (c) => {
    const r = await visible(c, u, id, true);
    if (r.status === "refunded") return { ...present(u, r), alreadyRefunded: true };
    if (r.status !== "cancelled") throw conflict("Only cancelled bookings can be refunded", "invalid_transition");
    await c.query("UPDATE reservations SET status = 'refunded', refunded_at = now() WHERE id = $1", [id]);
    await c.query("UPDATE payments SET status = 'refunded', updated_at = now() WHERE provider_ref = $1 AND status = 'succeeded'", [r.paymentRef]);
    await sendEmail(c, r.guestEmail, `Refund issued ${r.ref}`, `${eur(r.refundCents ?? 0)} is on its way back to the card used.`, id);
    await audit(c, "reservation", id, "refunded", u.id, { refund: r.refundCents });
    return { ...present(u, { ...r, status: "refunded" }), alreadyRefunded: false };
  });
}

/** A traveler's trips split into upcoming and past, with what cancelling would cost today. */
export async function itinerary(u: User) {
  const rows = await q<Row>(`${VIEW} WHERE r.user_id = $1 ORDER BY r.check_in`, [u.id]);
  const all = rows.map((r) => present(u, r));
  const isPast = (r: Row) => r.checkOut < localToday(r.property.timezone);
  return { upcoming: all.filter((r) => !isPast(r)), past: all.filter((r) => isPast(r)).reverse() };
}
