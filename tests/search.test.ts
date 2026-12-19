import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db";
import { GET as searchRoute } from "@/app/api/search/route";
import { GET as propertyRoute } from "@/app/api/properties/[id]/route";
import { GET as destinationsRoute } from "@/app/api/destinations/route";
import { score } from "@/lib/catalog";
import { ctx, day, req, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(() => pool.end());

const search = async (qs: Record<string, string | number>) => {
  const r = await searchRoute(req("GET", `/api/search?${new URLSearchParams(Object.entries(qs).map(([k, v]) => [k, String(v)]))}`), undefined);
  return { status: r.status, body: await r.json() };
};

describe("search", () => {
  it("lists destinations", async () => {
    const r = await destinationsRoute(req("GET", "/api/destinations"), undefined);
    expect((await r.json()).destinations.map((d: { city: string }) => d.city)).toEqual(["Cape Town", "Kyoto", "Lisbon"]);
  });

  it("finds available properties in a city with totals and remaining rooms", async () => {
    const { status, body } = await search({ city: "Lisbon", checkIn: day(40), checkOut: day(43), guests: 2 });
    expect(status).toBe(200);
    expect(body.nights).toBe(3);
    expect(body.results.map((r: { property: { id: string } }) => r.property.id).sort()).toEqual(["p-alfama", "p-tejo"]);
    const alfama = body.results.find((r: { property: { id: string } }) => r.property.id === "p-alfama");
    expect(alfama.rooms.find((x: { roomType: { id: string } }) => x.roomType.id === "r-alfama-dbl").left).toBe(4);
    expect(alfama.totalCents).toBe(Math.min(...alfama.rooms.map((x: { totalCents: number }) => x.totalCents)));
  });

  it("counts existing bookings and hides sold-out room types", async () => {
    // TS-Q7RD booked the only River Loft for nights day(9)..day(10).
    const { body } = await search({ city: "Lisbon", checkIn: day(9), checkOut: day(11), guests: 2 });
    const alfama = body.results.find((r: { property: { id: string } }) => r.property.id === "p-alfama");
    expect(alfama.rooms.map((x: { roomType: { id: string } }) => x.roomType.id)).not.toContain("r-alfama-loft");
    const dbl = alfama.rooms.find((x: { roomType: { id: string } }) => x.roomType.id === "r-alfama-dbl");
    expect(dbl.left).toBe(4);
    const { body: b2 } = await search({ city: "Lisbon", checkIn: day(5), checkOut: day(8), guests: 2 });
    expect(b2.results.find((r: { property: { id: string } }) => r.property.id === "p-alfama").rooms.find((x: { roomType: { id: string } }) => x.roomType.id === "r-alfama-dbl").left).toBe(3);
  });

  it("filters by guests, stars, amenities and max price, and sorts", async () => {
    const big = await search({ checkIn: day(40), checkOut: day(42), guests: 4 });
    for (const r of big.body.results) for (const room of r.rooms) expect(room.roomType.maxGuests).toBeGreaterThanOrEqual(4);
    const five = await search({ checkIn: day(40), checkOut: day(42), minStars: 5 });
    expect(five.body.results.map((r: { property: { id: string } }) => r.property.id)).toEqual(["p-camps"]);
    const pool_ = await search({ checkIn: day(40), checkOut: day(42), amenities: "pool,gym" });
    expect(pool_.body.results.map((r: { property: { id: string } }) => r.property.id)).toEqual(["p-camps"]);
    const cheap = await search({ checkIn: day(40), checkOut: day(42), maxPrice: 12000 });
    for (const r of cheap.body.results) expect(r.fromNightlyCents).toBeLessThanOrEqual(12000);
    const byPrice = await search({ checkIn: day(40), checkOut: day(42), sort: "price" });
    const totals = byPrice.body.results.map((r: { totalCents: number }) => r.totalCents);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
  });

  it("ranks best match by the documented score and paginates", async () => {
    const { body } = await search({ checkIn: day(40), checkOut: day(42), pageSize: 2, page: 1 });
    expect(body.total).toBe(6);
    expect(body.results).toHaveLength(2);
    expect(body.results[0].score).toBeGreaterThanOrEqual(body.results[1].score);
    const p2 = await search({ checkIn: day(40), checkOut: day(42), pageSize: 2, page: 3 });
    expect(p2.body.results).toHaveLength(2);
    expect(score(4.8, 4, 16500, 5)).toBe(4.8 * 20 + 16 - 13.2 + 5);
  });

  it("rejects invalid input with a 400 and field details", async () => {
    const bad = await search({ checkIn: day(5), checkOut: day(5) });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("invalid_input");
    expect((await search({ checkIn: "2027-13-01", checkOut: day(5) })).status).toBe(400);
    expect((await search({ checkIn: day(1), checkOut: day(60) })).status).toBe(400);
    expect((await search({ checkIn: day(1), checkOut: day(2), sort: "cheapest" })).status).toBe(400);
  });
});

describe("property detail", () => {
  it("returns every room type with both rate plans quoted", async () => {
    const r = await propertyRoute(req("GET", `/api/properties/p-gion?checkIn=${day(40)}&checkOut=${day(42)}&guests=3`), ctx({ id: "p-gion" }));
    const body = await r.json();
    expect(body.property.timezone).toBe("Asia/Tokyo");
    const tatami = body.rooms.find((x: { roomType: { id: string } }) => x.roomType.id === "r-gion-tatami");
    expect(tatami.fits).toBe(false);
    expect(tatami.quotes.nonref.totalCents).toBeLessThan(tatami.quotes.flex.totalCents);
  });
  it("404s an unknown property", async () => {
    const r = await propertyRoute(req("GET", `/api/properties/nope?checkIn=${day(40)}&checkOut=${day(42)}&guests=2`), ctx({ id: "nope" }));
    expect(r.status).toBe(404);
  });
});
