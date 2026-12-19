import { z } from "zod";
import { q, type Db, pool } from "./db";
import { badRequest, notFound } from "./http";
import { RULES, isIsoDate, nightsBetween, quote } from "./pricing";
import type { Property, RatePlanCode, RoomType, SearchResult } from "./types";

export const PROPERTY_COLS = `p.id, p.name, p.city, p.country, p.area, p.timezone, p.stars, p.rating::float AS rating, p.amenities, p.blurb, p.lat, p.lng, p.hue, p.tax_pct AS "taxPct"`;
export const ROOM_COLS = `rt.id, rt.property_id AS "propertyId", rt.name, rt.beds, rt.max_guests AS "maxGuests", rt.base_rate_cents AS "baseRateCents", rt.default_total AS total`;

export type PropertyRow = Property & { timezone: string };

const date = z.string().refine(isIsoDate, "must be a date YYYY-MM-DD");
export const stayShape = z.object({ checkIn: date, checkOut: date, guests: z.coerce.number().int().min(1).max(10) })
  .refine((s) => s.checkOut > s.checkIn, { message: "checkOut must be after checkIn", path: ["checkOut"] })
  .refine((s) => !isIsoDate(s.checkIn) || !isIsoDate(s.checkOut) || nightsBetween(s.checkIn, s.checkOut).length <= RULES.maxNights, { message: `at most ${RULES.maxNights} nights`, path: ["checkOut"] });

export const searchShape = z.object({
  city: z.string().max(60).optional().transform((v) => v || undefined),
  checkIn: date, checkOut: date,
  guests: z.coerce.number().int().min(1).max(10).default(2),
  minStars: z.coerce.number().int().min(0).max(5).default(0),
  maxPrice: z.coerce.number().int().min(0).default(0), // cents per night, 0 = no limit
  amenities: z.string().optional().transform((v) => (v ? v.split(",").filter(Boolean) : [])),
  sort: z.enum(["best", "price", "rating"]).default("best"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).refine((s) => s.checkOut > s.checkIn, { message: "checkOut must be after checkIn", path: ["checkOut"] })
  .refine((s) => !isIsoDate(s.checkIn) || !isIsoDate(s.checkOut) || nightsBetween(s.checkIn, s.checkOut).length <= RULES.maxNights, { message: `at most ${RULES.maxNights} nights`, path: ["checkOut"] });

/** Ranking weights for "best match". Documented in the README. */
export const RANK = { rating: 20, stars: 4, pricePerEuro: -0.08, availabilityCap: 5 };
export const score = (rating: number, stars: number, nightlyCents: number, roomsLeft: number) =>
  Math.round((rating * RANK.rating + stars * RANK.stars + (nightlyCents / 100) * RANK.pricePerEuro + Math.min(roomsLeft, RANK.availabilityCap)) * 100) / 100;

type AvailRow = RoomType & { property: PropertyRow; left: number; nightsFound: number; overrides: Record<string, number> | null };

/** Availability of every room type that matches, for a date range, in one query (no N+1). */
async function availability(f: { city?: string; propertyId?: string; minStars?: number; amenities?: string[]; checkIn: string; checkOut: string }, db: Db = pool): Promise<AvailRow[]> {
  return q<AvailRow>(
    `SELECT ${ROOM_COLS}, to_jsonb(prop) AS property,
            min(i.total - i.held - i.booked)::int AS left, count(i.night)::int AS "nightsFound",
            jsonb_object_agg(to_char(i.night, 'YYYY-MM-DD'), i.rate_cents) FILTER (WHERE i.rate_cents IS NOT NULL) AS overrides
       FROM room_types rt
       JOIN (SELECT ${PROPERTY_COLS} FROM properties p) prop ON prop.id = rt.property_id
       JOIN inventory i ON i.room_type_id = rt.id AND i.night >= $1 AND i.night < $2
      WHERE ($3::text IS NULL OR prop.city = $3)
        AND ($4::text IS NULL OR prop.id = $4)
        AND prop.stars >= $5
        AND prop.amenities @> $6::text[]
      GROUP BY rt.id, prop.*
      ORDER BY rt.base_rate_cents`,
    [f.checkIn, f.checkOut, f.city ?? null, f.propertyId ?? null, f.minStars ?? 0, f.amenities ?? []],
    db,
  );
}

const sellable = (r: AvailRow, nights: number) => (r.nightsFound === nights ? Math.max(0, r.left) : 0);

export async function search(input: unknown): Promise<{ results: SearchResult[]; total: number; page: number; pageSize: number; nights: number }> {
  const s = searchShape.parse(input);
  await pool.query("SELECT expire_holds()");
  const nights = nightsBetween(s.checkIn, s.checkOut).length;
  const rows = await availability(s);
  const byProperty = new Map<string, SearchResult>();
  for (const r of rows) {
    if (r.maxGuests < s.guests) continue;
    const left = sellable(r, nights);
    if (left < 1) continue;
    const totalCents = quote({ baseRateCents: r.baseRateCents, checkIn: s.checkIn, checkOut: s.checkOut, guests: s.guests, ratePlan: "flex", taxPct: r.property.taxPct, overrides: r.overrides ?? undefined }).totalCents;
    const { property, left: _l, nightsFound: _n, overrides: _o, ...roomType } = r;
    void _l; void _n; void _o;
    const entry = byProperty.get(property.id) ?? { property, rooms: [], fromNightlyCents: 0, totalCents: 0, roomsLeft: 0, score: 0 };
    entry.rooms.push({ roomType, left, totalCents });
    byProperty.set(property.id, entry);
  }
  let results = [...byProperty.values()].map((e) => {
    const cheapest = Math.min(...e.rooms.map((r) => r.totalCents));
    const roomsLeft = e.rooms.reduce((a, r) => a + r.left, 0);
    const fromNightlyCents = Math.round(cheapest / nights);
    return { ...e, totalCents: cheapest, fromNightlyCents, roomsLeft, score: score(e.property.rating, e.property.stars, fromNightlyCents, roomsLeft) };
  });
  if (s.maxPrice) results = results.filter((r) => r.fromNightlyCents <= s.maxPrice);
  results.sort((a, b) =>
    s.sort === "price" ? a.totalCents - b.totalCents : s.sort === "rating" ? b.property.rating - a.property.rating || b.score - a.score : b.score - a.score);
  const total = results.length;
  return { results: results.slice((s.page - 1) * s.pageSize, s.page * s.pageSize), total, page: s.page, pageSize: s.pageSize, nights };
}

export async function propertyDetail(id: string, input: unknown) {
  const s = stayShape.parse(input);
  await pool.query("SELECT expire_holds()");
  const prop = (await q<PropertyRow>(`SELECT ${PROPERTY_COLS} FROM properties p WHERE p.id = $1`, [id]))[0];
  if (!prop) throw notFound("Property");
  const nights = nightsBetween(s.checkIn, s.checkOut).length;
  const rows = await availability({ propertyId: id, checkIn: s.checkIn, checkOut: s.checkOut });
  const rooms = rows.map((r) => {
    const mk = (ratePlan: RatePlanCode) => quote({ baseRateCents: r.baseRateCents, checkIn: s.checkIn, checkOut: s.checkOut, guests: s.guests, ratePlan, taxPct: prop.taxPct, overrides: r.overrides ?? undefined });
    const { property: _p, left: _l, nightsFound: _n, overrides: _o, ...roomType } = r;
    void _p; void _l; void _n; void _o;
    return { roomType, left: sellable(r, nights), fits: r.maxGuests >= s.guests, quotes: { flex: mk("flex"), nonref: mk("nonref") } };
  });
  return { property: prop, rooms };
}

export async function destinations() {
  return q<{ city: string; country: string; properties: number }>(
    "SELECT city, country, count(*)::int AS properties FROM properties GROUP BY city, country ORDER BY city");
}

export const parseStay = (input: unknown) => {
  const r = stayShape.safeParse(input);
  if (!r.success) throw badRequest(r.error.issues[0].message);
  return r.data;
};
