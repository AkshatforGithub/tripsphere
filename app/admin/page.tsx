"use client";
import { ErrorNote, Shell, cityCode, useAsync } from "@/components/ui";
import { platformStats } from "@/lib/data";
import { PROPERTIES, ROOM_TYPES } from "@/lib/fixtures";
import { money } from "@/lib/pricing";

export default function Admin() {
  const s = useAsync(platformStats, []);
  const max = Math.max(1, ...(s.data?.byCity.map((c) => c.bookings) ?? [1]));
  const tiles = s.data ? [
    { k: "Confirmed", v: s.data.confirmed },
    { k: "Cancelled / refunded", v: s.data.cancelled },
    { k: "Active holds", v: s.data.activeHolds },
    { k: "Booked revenue", v: money(s.data.revenueCents) },
  ] : [];

  return (
    <Shell roles={["admin"]}>
      <h1 className="text-2xl font-black uppercase tracking-wide">Platform overview</h1>
      <div className="mt-3"><ErrorNote>{s.error}</ErrorNote></div>
      <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <div key={t.k} className="bg-board rounded-lg p-4">
            <p className="code text-[10px] tracking-[0.2em] text-paper/60 uppercase">{t.k}</p>
            <p className="code text-3xl font-black text-amberlit mt-1">{t.v}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid md:grid-cols-2 gap-4">
        <section className="ticket !grid-cols-1 p-4">
          <p className="label">Confirmed bookings by destination</p>
          <ul className="mt-2 space-y-2">
            {s.data?.byCity.map((c) => (
              <li key={c.city} className="grid grid-cols-[4rem_1fr_2rem] items-center gap-2">
                <span className="code font-black">{cityCode(c.city)}</span>
                <span className="h-3 rounded-sm bg-rule overflow-hidden"><span className="block h-full bg-signal" style={{ width: `${(c.bookings / max) * 100}%` }} /></span>
                <span className="code text-right">{c.bookings}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="ticket !grid-cols-1 p-4">
          <p className="label">Properties</p>
          <ul className="mt-1 divide-y divide-rule text-sm">
            {PROPERTIES.map((p) => (
              <li key={p.id} className="py-1.5 flex gap-2">
                <span className="code text-xs w-10 text-muted">{cityCode(p.city)}</span>
                <span className="flex-1 font-medium">{p.name}</span>
                <span className="code text-xs">{ROOM_TYPES.filter((r) => r.propertyId === p.id).reduce((a, r) => a + r.total, 0)} rooms</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </Shell>
  );
}
