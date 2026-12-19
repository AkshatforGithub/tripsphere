"use client";
/** Client data layer: one function per API call, used by the pages. */
import { getDemoUser } from "./session";
import type { Hold, InventoryRow, Notification, Property, Quote, RatePlanCode, Reservation, RoomType, SearchResult } from "./types";

export class ApiFailure extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) { super(message); }
}

async function api<T>(path: string, opts: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const u = getDemoUser();
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: { "content-type": "application/json", ...(u ? { "x-demo-user": u.id } : {}), ...opts.headers },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiFailure(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const first = Array.isArray(data?.error?.details) ? data.error.details[0] : null;
    const msg = data?.error?.code === "invalid_input" && first?.message ? `${first.path ? first.path + ": " : ""}${first.message}` : data?.error?.message;
    throw new ApiFailure(res.status, msg ?? `Request failed (${res.status})`, data?.error?.code, data?.error?.details);
  }
  return data as T;
}
const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== 0).map(([k, v]) => [k, String(v)])).toString();

// ---------- traveler ----------
export type SearchParams = { city?: string; checkIn: string; checkOut: string; guests: number; minStars?: number; maxPriceCents?: number; amenities?: string[]; sort?: "best" | "price" | "rating" };

export async function cities() {
  const r = await api<{ destinations: { city: string }[] }>("/api/destinations");
  return r.destinations.map((d) => d.city);
}

export async function search(q: SearchParams): Promise<SearchResult[]> {
  const r = await api<{ results: SearchResult[] }>(`/api/search?${qs({
    city: q.city, checkIn: q.checkIn, checkOut: q.checkOut, guests: q.guests, minStars: q.minStars,
    maxPrice: q.maxPriceCents, amenities: q.amenities?.join(","), sort: q.sort, pageSize: 50,
  })}`);
  return r.results;
}

export type RoomOffer = { roomType: RoomType; left: number; fits: boolean; quotes: Record<RatePlanCode, Quote> };
export const propertyDetail = (id: string, checkIn: string, checkOut: string, guests: number) =>
  api<{ property: Property & { timezone: string }; rooms: RoomOffer[] }>(`/api/properties/${encodeURIComponent(id)}?${qs({ checkIn, checkOut, guests })}`);

export async function createHold(input: { roomTypeId: string; checkIn: string; checkOut: string; guests: number; ratePlan: RatePlanCode }) {
  const key = `${input.roomTypeId}:${input.checkIn}:${input.checkOut}:${input.guests}:${input.ratePlan}:${Math.floor(Date.now() / 5000)}`;
  return (await api<{ hold: Hold }>("/api/holds", { body: input, headers: { "idempotency-key": key } })).hold;
}

export type PaymentView = { id: string; providerRef: string; status: string; amountCents: number; failure: string | null };
export const getHold = (id: string) => api<{
  hold: Hold; property: Property; roomType: RoomType;
  reservation: { id: string; ref: string; paymentRef: string; totalCents: number; status: string } | null; payments: PaymentView[];
}>(`/api/holds/${id}`);

export const releaseHold = async (id: string) => (await api<{ hold: Hold }>(`/api/holds/${id}`, { method: "DELETE" })).hold;

export const pay = (id: string, input: { outcome: "succeed" | "fail" | "timeout"; guestName: string; guestEmail: string }) =>
  api<{ outcome: string; duplicate: boolean; payment: PaymentView; reservation: { id: string; ref: string } | null }>(`/api/holds/${id}/pay`, { body: input });

export type TripView = Reservation & { property: Property; roomType: RoomType; feeIfCancelledCents: number };

export async function myTrips(): Promise<TripView[]> {
  const r = await api<{ upcoming: TripView[]; past: TripView[] }>("/api/itinerary");
  return [...r.upcoming, ...r.past];
}

export const cancelReservation = async (id: string) => (await api<{ reservation: TripView }>(`/api/reservations/${id}/cancel`, { method: "POST" })).reservation;

// ---------- manager ----------
export const inventory = (propertyId: string | undefined, from: string, days: number) =>
  api<{ property: { id: string; name: string; city: string; area: string; timezone: string }; rows: (InventoryRow & { nights: (InventoryRow["nights"][number] & { override: boolean })[] })[] }>(
    `/api/manager/inventory?${qs({ propertyId, from, days })}`);

export const updateNight = (roomTypeId: string, night: string, patch: { total?: number; rateCents?: number }) =>
  api("/api/manager/inventory", { method: "PATCH", body: { roomTypeId, night, ...patch } });

export const propertyReservations = async () => (await api<{ reservations: TripView[] }>("/api/reservations?pageSize=100")).reservations;

// ---------- support / admin ----------
export async function lookup(ref: string): Promise<TripView | null> {
  const r = await api<{ reservations: TripView[] }>(`/api/reservations?${qs({ ref: ref.trim() })}`);
  return r.reservations[0] ?? null;
}
export const refund = async (id: string) => (await api<{ reservation: TripView }>(`/api/reservations/${id}/refund`, { method: "POST" })).reservation;
export const notifications = async () => (await api<{ notifications: Notification[] }>("/api/notifications")).notifications;
export const allReservations = async () => (await api<{ reservations: TripView[] }>("/api/reservations?pageSize=25")).reservations;

export type Stats = { properties: number; roomTypes: number; confirmed: number; cancelled: number; activeHolds: number; revenueCents: number; refundDue: number };
export type DestinationStat = { city: string; bookings: number; cancellations: number; revenueCents: number; avgNights: number | null; avgLeadDays: number | null; bookedNights30: number; roomNights30: number; occupancyPct30: number };
export const platformStats = () => api<Stats>("/api/admin/stats");
export const destinationStats = async () => (await api<{ destinations: DestinationStat[] }>("/api/analytics/destinations")).destinations;

export type ReconcileReport = {
  fixed: boolean;
  inventoryDrift: { roomTypeId: string; night: string; held: number; booked: number; expectedHeld: number; expectedBooked: number }[];
  stuckPayments: { id: string; providerRef: string }[];
  refundDue: { id: string; providerRef: string; amountCents: number; failure: string }[];
  paidWithoutBooking: { id: string; providerRef: string }[];
};
export const reconcile = (fix: boolean) => api<ReconcileReport>("/api/admin/reconcile", { body: { fix } });
