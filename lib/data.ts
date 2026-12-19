"use client";
/**
 * Client data layer. For now it runs against in-browser fixture state so the screens can be reviewed;
 * every function keeps the shape of the matching API route so the pages don't change when it is wired up.
 */
import { DEMO_USERS, PROPERTIES, ROOM_TYPES } from "./fixtures";
import { addDays, cancellationFee, fmtDate, nightsBetween, quote } from "./pricing";
import type { Hold, InventoryRow, Notification, Payment, Property, RatePlanCode, Reservation, RoomType, SearchResult } from "./types";
import { getDemoUser } from "./session";

type State = { holds: Hold[]; reservations: Reservation[]; payments: Payment[]; notifications: Notification[]; overrides: Record<string, Record<string, number>>; totals: Record<string, Record<string, number>> };
const KEY = "tripsphere-fixture-v1";
const today = () => fmtDate(new Date());
const id = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;
const refCode = () => "TS-" + Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");
const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 120));

function seed(): State {
  const t = today();
  const mk = (ref: string, userId: string, roomTypeId: string, inOff: number, n: number, guests: number, plan: RatePlanCode): Reservation => {
    const rt = ROOM_TYPES.find((r) => r.id === roomTypeId)!;
    const p = PROPERTIES.find((x) => x.id === rt.propertyId)!;
    const q = quote({ baseRateCents: rt.baseRateCents, checkIn: addDays(t, inOff), checkOut: addDays(t, inOff + n), guests, ratePlan: plan, taxPct: p.taxPct });
    const u = DEMO_USERS.find((x) => x.id === userId)!;
    return { id: id("res"), ref, holdId: id("hold"), userId, guestName: u.name, guestEmail: `${u.name.split(" ")[0].toLowerCase()}@example.com`, propertyId: p.id, roomTypeId, checkIn: addDays(t, inOff), checkOut: addDays(t, inOff + n), guests, ratePlan: plan, totalCents: q.totalCents, status: "confirmed", cancelFeeCents: null, refundCents: null, createdAt: new Date(Date.now() - 86400000 * 3).toISOString(), paymentRef: `sbx_${ref.slice(3).toLowerCase()}` };
  };
  return {
    holds: [],
    reservations: [
      mk("TS-8K2Q", "u-maya", "r-gion-tatami", 21, 4, 2, "flex"),
      mk("TS-4MPA", "u-jonas", "r-alfama-dbl", 5, 3, 2, "flex"),
      mk("TS-Q7RD", "u-jonas", "r-alfama-loft", 9, 2, 4, "nonref"),
      mk("TS-ZX3H", "u-maya", "r-alfama-twin", 1, 2, 2, "flex"),
    ],
    payments: [],
    notifications: [{ id: id("n"), to: "maya@example.com", subject: "Booking confirmed TS-8K2Q", body: "Gion Lantern Inn · Tatami Room", createdAt: new Date(Date.now() - 86400000 * 3).toISOString() }],
    overrides: {}, totals: {},
  };
}

function load(): State {
  try { const s = localStorage.getItem(KEY); if (s) return JSON.parse(s); } catch {}
  const s = seed(); save(s); return s;
}
function save(s: State) { localStorage.setItem(KEY, JSON.stringify(s)); }

function sweep(s: State) {
  const now = Date.now();
  for (const h of s.holds) if (h.status === "active" && new Date(h.expiresAt).getTime() < now) h.status = "expired";
}

const prop = (pid: string) => PROPERTIES.find((p) => p.id === pid)!;
const room = (rid: string) => ROOM_TYPES.find((r) => r.id === rid)!;

function nightCounts(s: State, rt: RoomType, night: string) {
  const total = s.totals[rt.id]?.[night] ?? rt.total;
  const held = s.holds.filter((h) => h.roomTypeId === rt.id && h.status === "active" && h.checkIn <= night && night < h.checkOut).length;
  const booked = s.reservations.filter((r) => r.roomTypeId === rt.id && r.status === "confirmed" && r.checkIn <= night && night < r.checkOut).length;
  return { total, held, booked };
}
function leftFor(s: State, rt: RoomType, checkIn: string, checkOut: string) {
  return Math.min(...nightsBetween(checkIn, checkOut).map((n) => { const c = nightCounts(s, rt, n); return c.total - c.held - c.booked; }));
}
const quoteFor = (s: State, rt: RoomType, checkIn: string, checkOut: string, guests: number, ratePlan: RatePlanCode) =>
  quote({ baseRateCents: rt.baseRateCents, checkIn, checkOut, guests, ratePlan, taxPct: prop(rt.propertyId).taxPct, overrides: s.overrides[rt.id] });

function fail(message: string): never { throw new Error(message); }
const me = () => getDemoUser() ?? fail("Sign in first");

function notify(s: State, to: string, subject: string, body: string) {
  s.notifications.unshift({ id: id("n"), to, subject, body, createdAt: new Date().toISOString() });
}

// ---------- traveler ----------
export type SearchParams = { city?: string; checkIn: string; checkOut: string; guests: number; minStars?: number; maxPriceCents?: number; amenities?: string[]; sort?: "best" | "price" | "rating" };

export async function cities() { return wait([...new Set(PROPERTIES.map((p) => p.city))]); }

export async function search(q: SearchParams): Promise<SearchResult[]> {
  const s = load(); sweep(s);
  const nights = nightsBetween(q.checkIn, q.checkOut).length;
  const out: SearchResult[] = [];
  for (const p of PROPERTIES) {
    if (q.city && p.city !== q.city) continue;
    if (q.minStars && p.stars < q.minStars) continue;
    if (q.amenities?.length && !q.amenities.every((a) => p.amenities.includes(a))) continue;
    const rooms = ROOM_TYPES.filter((r) => r.propertyId === p.id && r.maxGuests >= q.guests)
      .map((rt) => ({ roomType: rt, left: leftFor(s, rt, q.checkIn, q.checkOut), totalCents: quoteFor(s, rt, q.checkIn, q.checkOut, q.guests, "flex").totalCents }))
      .filter((r) => r.left > 0);
    if (!rooms.length) continue;
    const cheapest = Math.min(...rooms.map((r) => r.totalCents));
    if (q.maxPriceCents && cheapest / nights > q.maxPriceCents) continue;
    const roomsLeft = rooms.reduce((a, r) => a + r.left, 0);
    const score = Math.round(p.rating * 20 + p.stars * 4 - (cheapest / nights / 100) * 0.08 + Math.min(roomsLeft, 5));
    out.push({ property: p, rooms, fromNightlyCents: Math.round(cheapest / nights), totalCents: cheapest, roomsLeft, score });
  }
  const sort = q.sort ?? "best";
  out.sort((a, b) => sort === "price" ? a.totalCents - b.totalCents : sort === "rating" ? b.property.rating - a.property.rating : b.score - a.score);
  return wait(out);
}

export async function propertyDetail(pid: string, checkIn: string, checkOut: string, guests: number) {
  const s = load(); sweep(s);
  const p = PROPERTIES.find((x) => x.id === pid) ?? fail("Property not found");
  const rooms = ROOM_TYPES.filter((r) => r.propertyId === p.id).map((rt) => ({
    roomType: rt,
    left: leftFor(s, rt, checkIn, checkOut),
    fits: rt.maxGuests >= guests,
    quotes: { flex: quoteFor(s, rt, checkIn, checkOut, guests, "flex"), nonref: quoteFor(s, rt, checkIn, checkOut, guests, "nonref") },
  }));
  return wait({ property: p, rooms });
}

export async function createHold(input: { roomTypeId: string; checkIn: string; checkOut: string; guests: number; ratePlan: RatePlanCode }): Promise<Hold> {
  const u = me(); const s = load(); sweep(s);
  const rt = room(input.roomTypeId);
  if (input.guests > rt.maxGuests) fail(`${rt.name} sleeps ${rt.maxGuests}`);
  if (input.checkIn < today()) fail("Check-in is in the past");
  if (leftFor(s, rt, input.checkIn, input.checkOut) < 1) fail("Sold out for those dates");
  const h: Hold = { id: id("hold"), ...input, propertyId: rt.propertyId, quote: quoteFor(s, rt, input.checkIn, input.checkOut, input.guests, input.ratePlan), status: "active", expiresAt: new Date(Date.now() + 10 * 60000).toISOString(), userId: u.id };
  s.holds.push(h); save(s);
  return wait(h);
}

export async function getHold(hid: string) {
  const s = load(); sweep(s); save(s);
  const h = s.holds.find((x) => x.id === hid) ?? fail("Hold not found");
  const r = s.reservations.find((x) => x.holdId === hid) ?? null;
  return wait({ hold: h, property: prop(h.propertyId), roomType: room(h.roomTypeId), reservation: r });
}

export async function releaseHold(hid: string) {
  const s = load(); const h = s.holds.find((x) => x.id === hid) ?? fail("Hold not found");
  if (h.status === "active") h.status = "released";
  save(s); return wait(h);
}

export async function pay(hid: string, input: { outcome: "succeed" | "fail"; guestName: string; guestEmail: string }) {
  const s = load(); sweep(s);
  const h = s.holds.find((x) => x.id === hid) ?? fail("Hold not found");
  if (h.status === "expired") fail("Hold expired, the room was released");
  if (h.status !== "active") fail(`Hold is ${h.status}`);
  const payment: Payment = { id: id("pay"), holdId: h.id, providerRef: `sbx_${Math.random().toString(36).slice(2, 10)}`, status: input.outcome === "succeed" ? "succeeded" : "failed", amountCents: h.quote.totalCents, createdAt: new Date().toISOString() };
  s.payments.push(payment);
  if (payment.status === "failed") { h.status = "released"; save(s); return wait({ payment, reservation: null }); }
  h.status = "confirmed";
  const r: Reservation = { id: id("res"), ref: refCode(), holdId: h.id, userId: h.userId, guestName: input.guestName, guestEmail: input.guestEmail, propertyId: h.propertyId, roomTypeId: h.roomTypeId, checkIn: h.checkIn, checkOut: h.checkOut, guests: h.guests, ratePlan: h.ratePlan, totalCents: h.quote.totalCents, status: "confirmed", cancelFeeCents: null, refundCents: null, createdAt: new Date().toISOString(), paymentRef: payment.providerRef };
  s.reservations.push(r);
  notify(s, r.guestEmail, `Booking confirmed ${r.ref}`, `${prop(r.propertyId).name} · ${room(r.roomTypeId).name} · ${r.checkIn} → ${r.checkOut}`);
  save(s); return wait({ payment, reservation: r });
}

export type TripView = Reservation & { property: Property; roomType: RoomType; feeIfCancelledCents: number };
const view = (s: State, r: Reservation): TripView => {
  const rt = room(r.roomTypeId);
  const q = quoteFor(s, rt, r.checkIn, r.checkOut, r.guests, r.ratePlan);
  return { ...r, property: prop(r.propertyId), roomType: rt, feeIfCancelledCents: cancellationFee({ ...q, totalCents: r.totalCents }, r.checkIn, new Date()) };
};

export async function myTrips(): Promise<TripView[]> {
  const u = me(); const s = load();
  return wait(s.reservations.filter((r) => r.userId === u.id).sort((a, b) => a.checkIn.localeCompare(b.checkIn)).map((r) => view(s, r)));
}

export async function cancelReservation(rid: string) {
  const u = me(); const s = load();
  const r = s.reservations.find((x) => x.id === rid) ?? fail("Reservation not found");
  if (r.userId !== u.id && u.role === "traveler") fail("Not your booking");
  if (r.status !== "confirmed") fail(`Booking is ${r.status}`);
  const v = view(s, r);
  r.status = "cancelled"; r.cancelFeeCents = v.feeIfCancelledCents; r.refundCents = r.totalCents - v.feeIfCancelledCents;
  notify(s, r.guestEmail, `Booking cancelled ${r.ref}`, `Fee ${r.cancelFeeCents / 100} EUR, refund ${r.refundCents / 100} EUR`);
  save(s); return wait(view(s, r));
}

// ---------- manager ----------
export async function inventory(pid: string, from: string, days: number): Promise<InventoryRow[]> {
  const s = load(); sweep(s);
  return wait(ROOM_TYPES.filter((r) => r.propertyId === pid).map((rt) => ({
    roomType: rt,
    nights: Array.from({ length: days }, (_, i) => {
      const night = addDays(from, i);
      return { night, ...nightCounts(s, rt, night), rateCents: s.overrides[rt.id]?.[night] ?? rt.baseRateCents };
    }),
  })));
}

export async function updateNight(rtId: string, night: string, patch: { total?: number; rateCents?: number }) {
  const s = load(); const rt = room(rtId); const c = nightCounts(s, rt, night);
  if (patch.total !== undefined) {
    if (patch.total < c.held + c.booked) fail(`Can't go below ${c.held + c.booked} (held + booked)`);
    (s.totals[rtId] ??= {})[night] = patch.total;
  }
  if (patch.rateCents !== undefined) {
    if (patch.rateCents < 1000) fail("Rate must be at least €10");
    (s.overrides[rtId] ??= {})[night] = patch.rateCents;
  }
  save(s); return wait(true);
}

export async function propertyReservations(pid: string): Promise<TripView[]> {
  const s = load();
  return wait(s.reservations.filter((r) => r.propertyId === pid).sort((a, b) => a.checkIn.localeCompare(b.checkIn)).map((r) => view(s, r)));
}

// ---------- support / admin ----------
export async function lookup(ref: string): Promise<TripView | null> {
  const s = load(); const r = s.reservations.find((x) => x.ref.toUpperCase() === ref.trim().toUpperCase());
  return wait(r ? view(s, r) : null);
}

export async function refund(rid: string) {
  const s = load(); const r = s.reservations.find((x) => x.id === rid) ?? fail("Reservation not found");
  if (r.status !== "cancelled") fail("Only cancelled bookings can be refunded");
  r.status = "refunded";
  notify(s, r.guestEmail, `Refund issued ${r.ref}`, `${(r.refundCents ?? 0) / 100} EUR back to the card on file`);
  save(s); return wait(view(s, r));
}

export async function notifications() { return wait(load().notifications); }

export async function allReservations(): Promise<TripView[]> {
  const s = load(); return wait([...s.reservations].reverse().map((r) => view(s, r)));
}

export async function platformStats() {
  const s = load(); sweep(s);
  const conf = s.reservations.filter((r) => r.status === "confirmed");
  return wait({
    properties: PROPERTIES.length, roomTypes: ROOM_TYPES.length,
    confirmed: conf.length, cancelled: s.reservations.filter((r) => r.status !== "confirmed").length,
    activeHolds: s.holds.filter((h) => h.status === "active").length,
    revenueCents: conf.reduce((a, r) => a + r.totalCents, 0),
    byCity: [...new Set(PROPERTIES.map((p) => p.city))].map((city) => ({ city, bookings: conf.filter((r) => prop(r.propertyId).city === city).length })),
  });
}

export function resetFixtures() { localStorage.removeItem(KEY); }
