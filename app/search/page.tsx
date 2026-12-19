"use client";
import Link from "next/link";
import { useState } from "react";
import { Art, Empty, ErrorNote, Field, Kv, Shell, cityCode, shortDate, useAsync } from "@/components/ui";
import { cities, search, type SearchParams } from "@/lib/data";
import { AMENITIES } from "@/lib/fixtures";
import { addDays, fmtDate, money, nightsBetween } from "@/lib/pricing";

const start = addDays(fmtDate(new Date()), 14);
const DEFAULT: SearchParams = { city: "", checkIn: start, checkOut: addDays(start, 3), guests: 2, minStars: 0, maxPriceCents: 0, amenities: [], sort: "best" };

export default function SearchPage() {
  const [form, setForm] = useState<SearchParams>(DEFAULT);
  const [q, setQ] = useState<SearchParams>(DEFAULT);
  const [formError, setFormError] = useState<string | null>(null);
  const cityList = useAsync(cities, []);
  const results = useAsync(() => search(q), [q]);
  const nights = nightsBetween(q.checkIn, q.checkOut).length;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (form.checkOut <= form.checkIn) return setFormError("Check-out must be after check-in.");
    if (form.checkIn < fmtDate(new Date())) return setFormError("Check-in can't be in the past.");
    setFormError(null);
    setQ({ ...form });
  };
  const setFilter = (patch: Partial<SearchParams>) => { const next = { ...form, ...patch }; setForm(next); setQ({ ...q, ...patch }); };
  const qs = new URLSearchParams({ in: q.checkIn, out: q.checkOut, g: String(q.guests) }).toString();

  return (
    <Shell roles={["traveler"]}>
      <form onSubmit={submit} className="ticket">
        <div className="p-4 grid grid-cols-2 md:grid-cols-[1.4fr_1fr_1fr_.6fr] gap-3">
          <Field label="Destination" className="col-span-2 md:col-span-1">
            <select className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>
              <option value="">Anywhere</option>
              {cityList.data?.map((c) => <option key={c} value={c}>{c} · {cityCode(c)}</option>)}
            </select>
          </Field>
          <Field label="Check-in"><input type="date" className="input code" value={form.checkIn} min={fmtDate(new Date())} onChange={(e) => setForm({ ...form, checkIn: e.target.value })} /></Field>
          <Field label="Check-out"><input type="date" className="input code" value={form.checkOut} min={form.checkIn} onChange={(e) => setForm({ ...form, checkOut: e.target.value })} /></Field>
          <Field label="Guests" className="col-span-2 md:col-span-1"><input type="number" min={1} max={6} className="input code" value={form.guests} onChange={(e) => setForm({ ...form, guests: Math.max(1, Number(e.target.value) || 1) })} /></Field>
        </div>
        <div className="ticket-stub flex flex-col justify-center gap-2">
          <button className="btn btn-signal w-full">Search stays</button>
          <p className="code text-[11px] text-center text-muted">{nights} NIGHT{nights === 1 ? "" : "S"} · {shortDate(q.checkIn)} → {shortDate(q.checkOut)}</p>
        </div>
      </form>
      <div className="mt-3"><ErrorNote>{formError}</ErrorNote></div>

      <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-3">
        <Field label="Stars">
          <div className="flex gap-1">
            {[0, 3, 4, 5].map((s) => (
              <button key={s} type="button" onClick={() => setFilter({ minStars: s })}
                className={`code text-xs px-2.5 py-1.5 rounded border-[1.5px] ${form.minStars === s ? "bg-navy text-paper border-navy" : "border-rule"}`}>
                {s ? `${s}★+` : "ANY"}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Max / night">
          <select className="input code !w-32" value={form.maxPriceCents} onChange={(e) => setFilter({ maxPriceCents: Number(e.target.value) })}>
            <option value={0}>No limit</option>
            {[10000, 15000, 20000, 30000].map((c) => <option key={c} value={c}>{money(c)}</option>)}
          </select>
        </Field>
        <Field label="Amenities">
          <div className="flex flex-wrap gap-1">
            {AMENITIES.map((a) => {
              const on = form.amenities?.includes(a);
              return (
                <button key={a} type="button" aria-pressed={on}
                  onClick={() => setFilter({ amenities: on ? form.amenities!.filter((x) => x !== a) : [...(form.amenities ?? []), a] })}
                  className={`text-[11px] font-semibold uppercase tracking-wider px-2 py-1.5 rounded border-[1.5px] ${on ? "bg-signal border-signal text-white" : "border-rule"}`}>
                  {a}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Sort" className="ml-auto">
          <select className="input !w-36" value={form.sort} onChange={(e) => setFilter({ sort: e.target.value as SearchParams["sort"] })}>
            <option value="best">Best match</option><option value="price">Lowest price</option><option value="rating">Top rated</option>
          </select>
        </Field>
      </div>

      <div className="mt-6 flex items-baseline justify-between">
        <h2 className="text-xs font-black uppercase tracking-[0.2em]">{q.city || "All destinations"}</h2>
        <span className="code text-xs text-muted">{results.loading ? "SEARCHING…" : `${results.data?.length ?? 0} STAYS`}</span>
      </div>
      <div className="mt-3 space-y-4">
        <ErrorNote>{results.error}</ErrorNote>
        {results.data?.length === 0 && <Empty>No rooms left for those dates and filters. Try other dates or fewer filters.</Empty>}
        {results.data?.map((r) => (
          <article key={r.property.id} className="ticket">
            <div className="grid sm:grid-cols-[9rem_1fr]">
              <Art hue={r.property.hue} code={cityCode(r.property.city)} className="h-28 sm:h-full" />
              <div className="p-4">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h3 className="text-lg font-black uppercase tracking-wide">{r.property.name}</h3>
                  <span className="text-signal text-sm">{"★".repeat(r.property.stars)}</span>
                  <span className="code text-xs text-muted">{r.property.area}, {r.property.city}</span>
                </div>
                <p className="text-sm text-muted mt-1">{r.property.blurb}</p>
                <ul className="mt-3 text-sm divide-y divide-rule/70">
                  {r.rooms.map((room) => (
                    <li key={room.roomType.id} className="flex items-center gap-3 py-1.5">
                      <span className="flex-1 font-medium">{room.roomType.name} <span className="text-muted text-xs">· {room.roomType.beds}</span></span>
                      <span className={`code text-xs ${room.left <= 1 ? "text-stop font-bold" : "text-muted"}`}>{room.left} LEFT</span>
                      <span className="code text-sm font-semibold w-24 text-right">{money(room.totalCents)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="ticket-stub flex flex-col justify-between gap-3">
              <div>
                <Kv k="Rating" v={`${r.property.rating.toFixed(1)} / 5`} />
                <Kv k="From / night" v={money(r.fromNightlyCents)} />
                <Kv k={`Total · ${nights}N`} v={money(r.totalCents)} accent />
              </div>
              <Link href={`/property/${r.property.id}?${qs}`} className="btn btn-navy w-full">Select room</Link>
            </div>
          </article>
        ))}
      </div>
    </Shell>
  );
}
