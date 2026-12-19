"use client";
import { Suspense, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Art, ErrorNote, Field, Kv, Shell, cityCode, dow, shortDate, useAsync } from "@/components/ui";
import { createHold, propertyDetail } from "@/lib/data";
import { RATE_PLANS, addDays, fmtDate, money } from "@/lib/pricing";
import type { RatePlanCode } from "@/lib/types";

export default function PropertyPage() {
  return <Shell roles={["traveler"]}><Suspense><Detail /></Suspense></Shell>;
}

function Detail() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const fallbackIn = addDays(fmtDate(new Date()), 14);
  const [dates, setDates] = useState({ checkIn: sp.get("in") ?? fallbackIn, checkOut: sp.get("out") ?? addDays(fallbackIn, 3), guests: Number(sp.get("g") ?? 2) });
  const valid = dates.checkOut > dates.checkIn;
  const detail = useAsync(() => (valid ? propertyDetail(id, dates.checkIn, dates.checkOut, dates.guests) : Promise.reject(new Error("Check-out must be after check-in."))), [id, dates.checkIn, dates.checkOut, dates.guests]);
  const [plans, setPlans] = useState<Record<string, RatePlanCode>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const hold = async (roomTypeId: string) => {
    setBusy(roomTypeId); setErr(null);
    try {
      const h = await createHold({ roomTypeId, ...dates, ratePlan: plans[roomTypeId] ?? "flex" });
      router.push(`/checkout/${h.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  };

  const p = detail.data?.property;
  return (
    <>
      {p && (
        <div className="ticket !grid-cols-1 overflow-hidden">
          <Art hue={p.hue} code={cityCode(p.city)} className="h-36 sm:h-44" />
          <div className="p-5 flex flex-wrap items-end gap-4">
            <div className="flex-1 min-w-60">
              <p className="code text-xs text-muted">{p.area.toUpperCase()} · {p.city.toUpperCase()}, {p.country.toUpperCase()}</p>
              <h1 className="text-3xl font-black uppercase tracking-wide mt-1">{p.name}</h1>
              <p className="text-muted mt-1">{p.blurb}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {p.amenities.map((a) => <span key={a} className="text-[10px] font-bold uppercase tracking-wider border border-rule rounded px-1.5 py-0.5">{a}</span>)}
              </div>
            </div>
            <div className="code text-right">
              <div className="text-signal">{"★".repeat(p.stars)}</div>
              <div className="text-2xl font-black">{p.rating.toFixed(1)}</div>
              <div className="text-[10px] text-muted">GUEST RATING</div>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-xl">
        <Field label="Check-in"><input type="date" className="input code" value={dates.checkIn} min={fmtDate(new Date())} onChange={(e) => setDates({ ...dates, checkIn: e.target.value })} /></Field>
        <Field label="Check-out"><input type="date" className="input code" value={dates.checkOut} min={dates.checkIn} onChange={(e) => setDates({ ...dates, checkOut: e.target.value })} /></Field>
        <Field label="Guests"><input type="number" min={1} max={6} className="input code" value={dates.guests} onChange={(e) => setDates({ ...dates, guests: Math.max(1, Number(e.target.value) || 1) })} /></Field>
      </div>

      <div className="mt-4 space-y-2"><ErrorNote>{err ?? detail.error}</ErrorNote></div>
      {detail.loading && !detail.data && <p className="mt-6 code text-sm text-muted">LOADING ROOMS…</p>}

      <div className="mt-4 space-y-4">
        {valid && detail.data?.rooms.map(({ roomType: rt, left, fits, quotes }) => {
          const plan = plans[rt.id] ?? "flex";
          const q = quotes[plan];
          const soldOut = left < 1;
          return (
            <article key={rt.id} className={`ticket ${soldOut || !fits ? "opacity-60" : ""}`}>
              <div className="p-4">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h2 className="text-lg font-black uppercase tracking-wide">{rt.name}</h2>
                  <span className="text-sm text-muted">{rt.beds} · sleeps {rt.maxGuests}</span>
                  <span className={`ml-auto code text-xs font-bold ${soldOut ? "text-stop" : left <= 1 ? "text-signal" : "text-go"}`}>
                    {soldOut ? "SOLD OUT" : `${left} LEFT`}
                  </span>
                </div>
                <div className="mt-3 grid sm:grid-cols-2 gap-2" role="radiogroup" aria-label={`Rate plan for ${rt.name}`}>
                  {(Object.keys(RATE_PLANS) as RatePlanCode[]).map((code) => (
                    <button key={code} role="radio" aria-checked={plan === code} onClick={() => setPlans({ ...plans, [rt.id]: code })}
                      className={`text-left rounded border-[1.5px] p-2.5 ${plan === code ? "border-navy bg-navy/[0.04]" : "border-rule"}`}>
                      <span className="flex justify-between font-bold text-sm">
                        <span>{RATE_PLANS[code].name}</span>
                        <span className="code">{money(quotes[code].totalCents)}</span>
                      </span>
                      <span className="block text-xs text-muted mt-0.5">{RATE_PLANS[code].note}</span>
                    </button>
                  ))}
                </div>
                <button className="mt-3 text-xs font-bold uppercase tracking-wider underline underline-offset-4" onClick={() => setOpen(open === rt.id ? null : rt.id)}>
                  {open === rt.id ? "Hide" : "Show"} nightly breakdown
                </button>
                {open === rt.id && (
                  <table className="mt-2 w-full text-sm code">
                    <tbody>
                      {q.nights.map((n) => (
                        <tr key={n.night} className="border-b border-rule/60">
                          <td className="py-1 w-24">{dow(n.night)} {shortDate(n.night)}</td>
                          <td className="py-1 text-muted text-xs">{n.label}</td>
                          <td className="py-1 text-right">{money(n.rateCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="ticket-stub flex flex-col justify-between gap-3">
                <div>
                  <Kv k="Nights" v={q.nights.length} />
                  <Kv k="Subtotal" v={money(q.subtotalCents)} />
                  {q.discountCents > 0 && <Kv k="Discount" v={`−${money(q.discountCents)}`} />}
                  <Kv k="Tax" v={money(q.taxCents)} />
                  <Kv k="Total" v={money(q.totalCents)} accent />
                </div>
                <button className="btn btn-signal w-full" disabled={soldOut || !fits || busy !== null} onClick={() => hold(rt.id)}>
                  {busy === rt.id ? "Holding…" : !fits ? `Max ${rt.maxGuests} guests` : "Hold 10 min"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
