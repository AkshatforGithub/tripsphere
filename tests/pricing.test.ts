import { describe, expect, it } from "vitest";
import { PricingError, cancellationFee, nightlyRate, nightsBetween, quote } from "@/lib/pricing";
import { checkInInstant, localToday } from "@/lib/time";

const base = { baseRateCents: 10000, guests: 2, ratePlan: "flex" as const, taxPct: 10 };

describe("pricing engine", () => {
  it("prices a plain weekday stay in integer cents with tax", () => {
    // 2027-03-09 is a Tuesday; Tue + Wed nights, no season.
    const q = quote({ ...base, checkIn: "2027-03-09", checkOut: "2027-03-11" });
    expect(q.nights.map((n) => n.rateCents)).toEqual([10000, 10000]);
    expect(q).toMatchObject({ subtotalCents: 20000, discountCents: 0, taxCents: 2000, totalCents: 22000 });
  });

  it("adds weekend, season and extra-guest surcharges per night", () => {
    expect(nightlyRate(10000, "2027-03-12", 2).rateCents).toBe(11500); // Friday +15%
    expect(nightlyRate(10000, "2027-07-06", 2).rateCents).toBe(12500); // summer Tuesday +25%
    expect(nightlyRate(10000, "2027-07-10", 3).rateCents).toBe(10000 + 2500 + 1500 + 2000); // summer Saturday, 3 guests
    expect(nightlyRate(10000, "2026-12-31", 2).label).toContain("Holidays"); // season wraps the year end
    expect(nightlyRate(10000, "2027-01-03", 2).label).toContain("Holidays");
  });

  it("applies non-refundable and long-stay discounts before tax, rounding half-up", () => {
    const q = quote({ ...base, ratePlan: "nonref", checkIn: "2027-03-01", checkOut: "2027-03-08", baseRateCents: 9999 });
    const sub = q.nights.reduce((s, n) => s + n.rateCents, 0);
    const nonref = Math.round(sub * 0.12);
    const long = Math.round((sub - nonref) * 0.1);
    expect(q.discountCents).toBe(nonref + long);
    expect(q.taxCents).toBe(Math.round((sub - nonref - long) * 0.1));
    expect(q.totalCents).toBe(sub - q.discountCents + q.taxCents);
    expect(Number.isInteger(q.totalCents)).toBe(true);
  });

  it("uses manager rate overrides for specific nights", () => {
    const q = quote({ ...base, checkIn: "2027-03-09", checkOut: "2027-03-11", overrides: { "2027-03-10": 15000 } });
    expect(q.nights.map((n) => n.rateCents)).toEqual([10000, 15000]);
  });

  it("rejects bad input", () => {
    expect(() => quote({ ...base, checkIn: "2027-03-09", checkOut: "2027-03-09" })).toThrow(PricingError);
    expect(() => quote({ ...base, checkIn: "2027-02-30", checkOut: "2027-03-02" })).toThrow(/YYYY-MM-DD/);
    expect(() => quote({ ...base, checkIn: "2027-03-01", checkOut: "2027-04-15" })).toThrow(/30 nights/);
    expect(() => quote({ ...base, guests: 0, checkIn: "2027-03-01", checkOut: "2027-03-02" })).toThrow(/Guests/);
  });

  it("counts nights across month and DST boundaries without drift", () => {
    expect(nightsBetween("2027-03-27", "2027-03-30")).toEqual(["2027-03-27", "2027-03-28", "2027-03-29"]); // EU DST change on 28 Mar
    expect(nightsBetween("2027-02-27", "2027-03-02")).toHaveLength(3);
  });
});

describe("cancellation fees and timezones", () => {
  const q = quote({ ...base, checkIn: "2027-03-09", checkOut: "2027-03-12" }); // 3 nights
  it("is free before the 48 h window, one night inside it, everything for non-refundable", () => {
    const at = checkInInstant("2027-03-09", "Europe/Lisbon");
    expect(cancellationFee(q, at, new Date(at.getTime() - 49 * 3600e3))).toBe(0);
    expect(cancellationFee(q, at, new Date(at.getTime() - 47 * 3600e3))).toBe(Math.round(q.totalCents / 3));
    const nr = quote({ ...base, ratePlan: "nonref", checkIn: "2027-03-09", checkOut: "2027-03-12" });
    expect(cancellationFee(nr, at, new Date(at.getTime() - 400 * 3600e3))).toBe(nr.totalCents);
  });

  it("computes check-in at 15:00 property time, so the same date is a different instant per city", () => {
    expect(checkInInstant("2027-03-09", "Europe/Lisbon").toISOString()).toBe("2027-03-09T15:00:00.000Z");
    expect(checkInInstant("2027-07-09", "Europe/Lisbon").toISOString()).toBe("2027-07-09T14:00:00.000Z"); // WEST
    expect(checkInInstant("2027-03-09", "Asia/Tokyo").toISOString()).toBe("2027-03-09T06:00:00.000Z");
    expect(checkInInstant("2027-03-09", "Africa/Johannesburg").toISOString()).toBe("2027-03-09T13:00:00.000Z");
  });

  it("knows a property's local date at a UTC instant", () => {
    const t = new Date("2027-03-09T20:00:00Z");
    expect(localToday("Europe/Lisbon", t)).toBe("2027-03-09");
    expect(localToday("Asia/Tokyo", t)).toBe("2027-03-10"); // already tomorrow in Kyoto
  });
});
