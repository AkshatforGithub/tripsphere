import type { NightQuote, Quote, RatePlan, RatePlanCode } from "./types";

/** Configurable pricing rules. All money is integer cents; percentages are applied per line and rounded half-up. */
export const RULES = {
  weekendPct: 15, // Fri + Sat nights
  seasons: [
    { label: "Summer", from: "06-15", to: "08-31", pct: 25 },
    { label: "Holidays", from: "12-20", to: "01-05", pct: 30 },
  ],
  extraGuestCents: 2000, // per night, per guest beyond 2
  longStay: { minNights: 7, pct: 10 },
  maxNights: 30,
};

export const RATE_PLANS: Record<RatePlanCode, RatePlan> = {
  flex: { code: "flex", name: "Flexible", discountPct: 0, freeCancelHours: 48, note: "Free cancellation until 48 h before check-in, then one night is charged." },
  nonref: { code: "nonref", name: "Non-refundable", discountPct: 12, freeCancelHours: null, note: "12% cheaper. No refund on cancellation." },
};

export const pct = (cents: number, p: number) => Math.round((cents * p) / 100);

/** Dates are plain YYYY-MM-DD strings handled in UTC so a timezone never shifts a night. */
export const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
export const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => { const x = toDate(d); x.setUTCDate(x.getUTCDate() + n); return fmtDate(x); };
export const isIsoDate = (d: unknown): d is string =>
  typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(toDate(d).getTime()) && fmtDate(toDate(d)) === d;

export function nightsBetween(checkIn: string, checkOut: string): string[] {
  const out: string[] = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) out.push(d);
  return out;
}

function seasonFor(night: string) {
  const md = night.slice(5);
  return RULES.seasons.find((s) => (s.from <= s.to ? md >= s.from && md <= s.to : md >= s.from || md <= s.to));
}

export function nightlyRate(baseCents: number, night: string, guests: number): NightQuote {
  let rate = baseCents;
  const labels: string[] = [];
  const season = seasonFor(night);
  if (season) { rate += pct(baseCents, season.pct); labels.push(`${season.label} +${season.pct}%`); }
  const dow = toDate(night).getUTCDay();
  if (dow === 5 || dow === 6) { rate += pct(baseCents, RULES.weekendPct); labels.push(`Weekend +${RULES.weekendPct}%`); }
  if (guests > 2) { rate += (guests - 2) * RULES.extraGuestCents; labels.push(`${guests - 2} extra guest`); }
  return { night, rateCents: rate, label: labels.join(" · ") || "Base" };
}

export type QuoteInput = { baseRateCents: number; checkIn: string; checkOut: string; guests: number; ratePlan: RatePlanCode; taxPct: number; overrides?: Record<string, number> };

export class PricingError extends Error {}

export function quote(i: QuoteInput): Quote {
  if (!isIsoDate(i.checkIn) || !isIsoDate(i.checkOut)) throw new PricingError("Dates must be YYYY-MM-DD");
  const nights = nightsBetween(i.checkIn, i.checkOut);
  if (nights.length < 1) throw new PricingError("Check-out must be after check-in");
  if (nights.length > RULES.maxNights) throw new PricingError(`Stays are limited to ${RULES.maxNights} nights`);
  if (!Number.isInteger(i.guests) || i.guests < 1) throw new PricingError("Guests must be at least 1");
  const plan = RATE_PLANS[i.ratePlan];
  if (!plan) throw new PricingError("Unknown rate plan");

  const lines = nights.map((n) => {
    const base = i.overrides?.[n] ?? i.baseRateCents;
    return nightlyRate(base, n, i.guests);
  });
  const subtotal = lines.reduce((s, l) => s + l.rateCents, 0);
  const notes: string[] = [];
  let discount = 0;
  if (plan.discountPct) { discount += pct(subtotal, plan.discountPct); notes.push(`${plan.name} −${plan.discountPct}%`); }
  if (nights.length >= RULES.longStay.minNights) { discount += pct(subtotal - discount, RULES.longStay.pct); notes.push(`Long stay −${RULES.longStay.pct}%`); }
  const taxable = subtotal - discount;
  const tax = pct(taxable, i.taxPct);
  notes.push(`Tax ${i.taxPct}%`);
  return { nights: lines, subtotalCents: subtotal, discountCents: discount, taxCents: tax, totalCents: taxable + tax, currency: "EUR", ratePlan: i.ratePlan, notes };
}

/** Cancellation fee for a booking cancelled at `now`; `checkInAt` is the check-in instant at the property. */
export function cancellationFee(q: Pick<Quote, "nights" | "totalCents" | "ratePlan">, checkInAt: Date, now: Date): number {
  const plan = RATE_PLANS[q.ratePlan];
  if (plan.freeCancelHours === null) return q.totalCents;
  const hoursLeft = (checkInAt.getTime() - now.getTime()) / 3_600_000;
  if (hoursLeft >= plan.freeCancelHours) return 0;
  // One night (with its share of discount and tax) is charged.
  const share = Math.round(q.totalCents / q.nights.length);
  return Math.min(share, q.totalCents);
}

export const money = (cents: number) => `€${(cents / 100).toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
