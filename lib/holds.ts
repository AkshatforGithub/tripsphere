import type { PoolClient } from "pg";
import { z } from "zod";
import { audit, q, q1, tx, type Db } from "./db";
import { ApiError, conflict, notFound } from "./http";
import { isIsoDate, quote, RULES, nightsBetween } from "./pricing";
import { localToday } from "./time";
import type { User } from "./auth";

export const HOLD_MINUTES = Number(process.env.HOLD_MINUTES ?? 10);
export const MAX_ACTIVE_HOLDS = 3;

const date = z.string().refine(isIsoDate, "must be a date YYYY-MM-DD");
export const holdShape = z.object({
  roomTypeId: z.string().min(1).max(60),
  checkIn: date,
  checkOut: date,
  guests: z.number().int().min(1).max(10),
  ratePlan: z.enum(["flex", "nonref"]),
}).refine((s) => s.checkOut > s.checkIn, { message: "checkOut must be after checkIn", path: ["checkOut"] })
  .refine((s) => !isIsoDate(s.checkIn) || !isIsoDate(s.checkOut) || nightsBetween(s.checkIn, s.checkOut).length <= RULES.maxNights, { message: `at most ${RULES.maxNights} nights`, path: ["checkOut"] });

export type HoldRow = {
  id: string; userId: string; roomTypeId: string; propertyId: string; checkIn: string; checkOut: string; guests: number;
  ratePlan: "flex" | "nonref"; quote: ReturnType<typeof quote>; totalCents: number; status: "active" | "confirmed" | "released" | "expired";
  expiresAt: string; createdAt: string;
};

export const HOLD_COLS = `h.id, h.user_id AS "userId", h.room_type_id AS "roomTypeId", rt.property_id AS "propertyId",
  h.check_in AS "checkIn", h.check_out AS "checkOut", h.guests, h.rate_plan AS "ratePlan", h.quote, h.total_cents AS "totalCents",
  h.status, h.expires_at AS "expiresAt", h.created_at AS "createdAt"`;

export const expireHolds = (db: Db) => db.query("SELECT expire_holds()");

/** Move one unit per night of a stay between inventory columns. */
export async function shiftInventory(c: PoolClient, roomTypeId: string, checkIn: string, checkOut: string, change: "hold" | "release" | "confirm" | "cancel") {
  const set = { hold: "held = held + 1", release: "held = held - 1", confirm: "held = held - 1, booked = booked + 1", cancel: "booked = booked - 1" }[change];
  const r = await c.query(`UPDATE inventory SET ${set} WHERE room_type_id = $1 AND night >= $2 AND night < $3`, [roomTypeId, checkIn, checkOut]);
  if (r.rowCount !== nightsBetween(checkIn, checkOut).length) throw new Error(`inventory rows missing for ${roomTypeId}`);
}

/**
 * Place a 10-minute hold on one room for a stay.
 * The inventory rows for every night are locked FOR UPDATE (in night order, so concurrent holds can't deadlock),
 * checked, then incremented; the no_overbooking CHECK constraint backs this up.
 */
export async function createHold(user: User, input: unknown, idempotencyKey?: string | null) {
  const s = holdShape.parse(input);
  return tx(async (c) => {
    await expireHolds(c);
    if (idempotencyKey) {
      const prior = await q1<HoldRow>(`SELECT ${HOLD_COLS} FROM holds h JOIN room_types rt ON rt.id = h.room_type_id WHERE h.user_id = $1 AND h.idempotency_key = $2`, [user.id, idempotencyKey], c);
      if (prior) return { hold: prior, replayed: true };
    }
    const rt = await q1<{ id: string; maxGuests: number; baseRateCents: number; taxPct: number; timezone: string; propertyId: string }>(
      `SELECT rt.id, rt.max_guests AS "maxGuests", rt.base_rate_cents AS "baseRateCents", p.tax_pct AS "taxPct", p.timezone, p.id AS "propertyId"
         FROM room_types rt JOIN properties p ON p.id = rt.property_id WHERE rt.id = $1`, [s.roomTypeId], c);
    if (!rt) throw notFound("Room type");
    if (s.guests > rt.maxGuests) throw new ApiError(400, "too_many_guests", `This room sleeps ${rt.maxGuests}`);
    if (s.checkIn < localToday(rt.timezone)) throw new ApiError(400, "past_date", "Check-in date has already passed at the property");

    const active = await q1<{ n: number }>("SELECT count(*)::int AS n FROM holds WHERE user_id = $1 AND status = 'active'", [user.id], c);
    if (active!.n >= MAX_ACTIVE_HOLDS) throw conflict(`You already have ${MAX_ACTIVE_HOLDS} rooms on hold. Pay for or release one first.`, "too_many_holds");

    const nights = await q<{ night: string; free: number; rate_cents: number | null }>(
      `SELECT to_char(night, 'YYYY-MM-DD') AS night, total - held - booked AS free, rate_cents
         FROM inventory WHERE room_type_id = $1 AND night >= $2 AND night < $3 ORDER BY night FOR UPDATE`,
      [s.roomTypeId, s.checkIn, s.checkOut], c);
    if (nights.length !== nightsBetween(s.checkIn, s.checkOut).length) throw conflict("Those dates are not on sale yet", "not_on_sale");
    const full = nights.filter((n) => n.free < 1).map((n) => n.night);
    if (full.length) throw conflict("No rooms left for those dates", "sold_out", { nights: full });

    const overrides = Object.fromEntries(nights.filter((n) => n.rate_cents !== null).map((n) => [n.night, n.rate_cents!]));
    const qt = quote({ baseRateCents: rt.baseRateCents, checkIn: s.checkIn, checkOut: s.checkOut, guests: s.guests, ratePlan: s.ratePlan, taxPct: rt.taxPct, overrides });
    await shiftInventory(c, s.roomTypeId, s.checkIn, s.checkOut, "hold");
    const { id } = (await q1<{ id: string }>(
      `INSERT INTO holds (user_id, room_type_id, check_in, check_out, guests, rate_plan, quote, total_cents, expires_at, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $9), $10) RETURNING id`,
      [user.id, s.roomTypeId, s.checkIn, s.checkOut, s.guests, s.ratePlan, qt, qt.totalCents, HOLD_MINUTES, idempotencyKey ?? null], c))!;
    await audit(c, "hold", id, "created", user.id, { roomTypeId: s.roomTypeId, checkIn: s.checkIn, checkOut: s.checkOut });
    const hold = (await q1<HoldRow>(`SELECT ${HOLD_COLS} FROM holds h JOIN room_types rt ON rt.id = h.room_type_id WHERE h.id = $1`, [id], c))!;
    return { hold, replayed: false };
  });
}

const visibleHold = async (db: Db, user: User, id: string, lock = false) => {
  if (!z.uuid().safeParse(id).success) throw notFound("Hold");
  const h = await q1<HoldRow>(`SELECT ${HOLD_COLS} FROM holds h JOIN room_types rt ON rt.id = h.room_type_id WHERE h.id = $1 ${lock ? "FOR UPDATE OF h" : ""}`, [id], db);
  // Someone else's hold looks the same as a missing one.
  if (!h || (h.userId !== user.id && !["support", "admin"].includes(user.role))) throw notFound("Hold");
  return h;
};

export async function getHold(user: User, id: string) {
  return tx(async (c) => {
    await expireHolds(c);
    const hold = await visibleHold(c, user, id);
    const property = await q1(`SELECT p.id, p.name, p.city, p.country, p.area, p.timezone, p.stars, p.rating::float AS rating, p.amenities, p.blurb, p.hue, p.tax_pct AS "taxPct", p.lat, p.lng FROM properties p WHERE p.id = $1`, [hold.propertyId], c);
    const roomType = await q1(`SELECT rt.id, rt.property_id AS "propertyId", rt.name, rt.beds, rt.max_guests AS "maxGuests", rt.base_rate_cents AS "baseRateCents", rt.default_total AS total FROM room_types rt WHERE rt.id = $1`, [hold.roomTypeId], c);
    const reservation = await q1(`SELECT id, ref, payment_ref AS "paymentRef", total_cents AS "totalCents", status FROM reservations WHERE hold_id = $1`, [id], c);
    const payments = await q(`SELECT id, provider_ref AS "providerRef", status, amount_cents AS "amountCents", failure, created_at AS "createdAt" FROM payments WHERE hold_id = $1 ORDER BY created_at`, [id], c);
    return { hold, property, roomType, reservation, payments };
  });
}

/** Release a hold early. Safe to repeat. */
export async function releaseHold(user: User, id: string) {
  return tx(async (c) => {
    const h = await visibleHold(c, user, id, true);
    if (h.status === "confirmed") throw conflict("This hold is already a confirmed booking; cancel the booking instead", "already_confirmed");
    if (h.status !== "active") return { ...h };
    await c.query("UPDATE holds SET status = 'released' WHERE id = $1", [id]);
    await shiftInventory(c, h.roomTypeId, h.checkIn, h.checkOut, "release");
    await audit(c, "hold", id, "released", user.id);
    return { ...h, status: "released" as const };
  });
}

export { visibleHold };
