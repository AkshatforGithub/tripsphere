import { z } from "zod";
import { audit, pool, q, q1, tx } from "./db";
import { badRequest, conflict, forbidden, notFound } from "./http";
import { expireHolds } from "./holds";
import { isIsoDate } from "./pricing";
import { canManage, type User } from "./auth";
import { ROOM_COLS } from "./catalog";

export const gridShape = z.object({
  propertyId: z.string().optional(),
  from: z.string().refine(isIsoDate, "from must be YYYY-MM-DD"),
  days: z.coerce.number().int().min(1).max(31).default(14),
});

/** Per-night inventory for one property, a row per room type. */
export async function inventoryGrid(u: User, input: unknown) {
  const s = gridShape.parse(input);
  const propertyId = u.role === "manager" ? u.property_id! : s.propertyId;
  if (!propertyId) throw badRequest("propertyId is required");
  if (!canManage(u, propertyId)) throw forbidden("You can only manage your own property");
  await expireHolds(pool);
  const property = await q1("SELECT id, name, city, area, timezone FROM properties WHERE id = $1", [propertyId]);
  if (!property) throw notFound("Property");
  const rows = await q<{ roomType: Record<string, unknown>; nights: { night: string; total: number; held: number; booked: number; rateCents: number; override: boolean }[] }>(
    `SELECT to_jsonb(r) AS "roomType",
            jsonb_agg(jsonb_build_object('night', to_char(i.night, 'YYYY-MM-DD'), 'total', i.total, 'held', i.held, 'booked', i.booked,
                      'rateCents', coalesce(i.rate_cents, r."baseRateCents"), 'override', i.rate_cents IS NOT NULL) ORDER BY i.night) AS nights
       FROM (SELECT ${ROOM_COLS} FROM room_types rt WHERE rt.property_id = $1) r
       JOIN inventory i ON i.room_type_id = r.id AND i.night >= $2::date AND i.night < $2::date + $3::int
      GROUP BY r.*, r."baseRateCents" ORDER BY r."baseRateCents"`,
    [propertyId, s.from, s.days]);
  return { property, from: s.from, days: s.days, rows };
}

export const nightShape = z.object({
  roomTypeId: z.string().min(1),
  night: z.string().refine(isIsoDate, "night must be YYYY-MM-DD"),
  total: z.number().int().min(0).max(500).optional(),
  rateCents: z.number().int().min(1000, "Rate must be at least €10").max(10_000_00).nullable().optional(),
}).refine((s) => s.total !== undefined || s.rateCents !== undefined, "Change total or rateCents");

/** Change rooms on sale or the base rate for one night. Rooms can't drop below what's already held or booked. */
export async function updateNight(u: User, input: unknown) {
  const s = nightShape.parse(input);
  return tx(async (c) => {
    const row = await q1<{ property_id: string; total: number; held: number; booked: number; rate_cents: number | null }>(
      `SELECT rt.property_id, i.total, i.held, i.booked, i.rate_cents FROM inventory i JOIN room_types rt ON rt.id = i.room_type_id
        WHERE i.room_type_id = $1 AND i.night = $2 FOR UPDATE OF i`, [s.roomTypeId, s.night], c);
    if (!row) throw notFound("Inventory night");
    if (!canManage(u, row.property_id)) throw forbidden("You can only manage your own property");
    if (s.total !== undefined && s.total < row.held + row.booked)
      throw conflict(`Can't go below ${row.held + row.booked} rooms: ${row.booked} booked and ${row.held} on hold`, "below_committed");
    const total = s.total ?? row.total;
    const rate = s.rateCents === undefined ? row.rate_cents : s.rateCents;
    await c.query("UPDATE inventory SET total = $3, rate_cents = $4 WHERE room_type_id = $1 AND night = $2", [s.roomTypeId, s.night, total, rate]);
    await audit(c, "inventory", `${s.roomTypeId}:${s.night}`, "updated", u.id, { from: { total: row.total, rate: row.rate_cents }, to: { total, rate } });
    return { roomTypeId: s.roomTypeId, night: s.night, total, held: row.held, booked: row.booked, rateCents: rate };
  });
}
