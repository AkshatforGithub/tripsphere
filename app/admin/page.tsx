"use client";
import { useState } from "react";
import { ErrorNote, Shell, cityCode, useAsync } from "@/components/ui";
import { destinationStats, platformStats, reconcile, type ReconcileReport } from "@/lib/data";
import { money } from "@/lib/pricing";

export default function Admin() {
  const s = useAsync(platformStats, []);
  const d = useAsync(destinationStats, []);
  const [report, setReport] = useState<ReconcileReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const max = Math.max(1, ...(d.data?.map((c) => c.bookings) ?? [1]));

  const run = async (fix: boolean) => {
    setBusy(true); setErr(null);
    try { setReport(await reconcile(fix)); if (fix) { s.reload(); d.reload(); } } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const issues = report ? report.inventoryDrift.length + report.stuckPayments.length + report.refundDue.length + report.paidWithoutBooking.length : 0;

  const tiles = s.data ? [
    { k: "Confirmed", v: s.data.confirmed },
    { k: "Cancelled / refunded", v: s.data.cancelled },
    { k: "Active holds", v: s.data.activeHolds },
    { k: "Revenue", v: money(s.data.revenueCents) },
  ] : [];

  return (
    <Shell roles={["admin"]}>
      <h1 className="text-2xl font-black uppercase tracking-wide">Platform overview</h1>
      <div className="mt-3"><ErrorNote>{s.error ?? d.error}</ErrorNote></div>
      {(s.loading || d.loading) && !s.data && <p className="mt-4 code text-sm text-muted">LOADING…</p>}
      <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <div key={t.k} className="bg-board rounded-lg p-4">
            <p className="code text-[10px] tracking-[0.2em] text-paper/60 uppercase">{t.k}</p>
            <p className="code text-2xl sm:text-3xl font-black text-amberlit mt-1">{t.v}</p>
          </div>
        ))}
      </div>

      <section className="mt-6 ticket !grid-cols-1 overflow-x-auto">
        <div className="p-4">
          <p className="label">Destinations · next 30 nights</p>
          <table className="w-full text-sm min-w-[620px] mt-1">
            <thead className="text-[10px] uppercase tracking-[0.14em] text-muted">
              <tr><th className="text-left py-1">City</th><th className="text-left">Bookings</th><th className="text-right">Revenue</th><th className="text-right">Occupancy</th><th className="text-right">Avg stay</th><th className="text-right">Lead time</th></tr>
            </thead>
            <tbody className="code">
              {d.data?.map((c) => (
                <tr key={c.city} className="border-t border-rule">
                  <td className="py-2 font-black">{cityCode(c.city)} <span className="font-sans font-normal text-muted text-xs">{c.city}</span></td>
                  <td className="py-2">
                    <span className="flex items-center gap-2">
                      <span className="h-2.5 w-24 rounded-sm bg-rule overflow-hidden"><span className="block h-full bg-signal" style={{ width: `${(c.bookings / max) * 100}%` }} /></span>
                      {c.bookings}{c.cancellations ? <span className="text-muted text-xs">(+{c.cancellations} cxl)</span> : null}
                    </span>
                  </td>
                  <td className="py-2 text-right">{money(c.revenueCents)}</td>
                  <td className="py-2 text-right">{c.occupancyPct30.toFixed(1)}%</td>
                  <td className="py-2 text-right">{c.avgNights ?? "—"} n</td>
                  <td className="py-2 text-right">{c.avgLeadDays ?? "—"} d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-6 ticket !grid-cols-1 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-56">
            <p className="label">Reconciliation</p>
            <p className="text-sm text-muted">Checks inventory counters against holds and bookings, and payments against bookings.</p>
          </div>
          <button className="btn" disabled={busy} onClick={() => run(false)}>Run check</button>
          <button className="btn btn-signal" disabled={busy || !report || issues === 0} onClick={() => run(true)}>Fix {issues || ""}</button>
        </div>
        <div className="mt-2"><ErrorNote>{err}</ErrorNote></div>
        {report && (
          <div className="mt-3 grid sm:grid-cols-4 gap-2 code text-center text-xs">
            {[
              ["Inventory drift", report.inventoryDrift.length],
              ["Stuck payments", report.stuckPayments.length],
              ["Refunds due", report.refundDue.length],
              ["Paid, no booking", report.paidWithoutBooking.length],
            ].map(([k, v]) => (
              <div key={k} className={`border rounded py-2 ${v ? "border-stop text-stop" : "border-rule"}`}><div className="text-xl font-black">{v}</div>{String(k).toUpperCase()}</div>
            ))}
          </div>
        )}
        {report && report.inventoryDrift.length > 0 && (
          <ul className="mt-3 code text-xs space-y-0.5">
            {report.inventoryDrift.slice(0, 8).map((x) => (
              <li key={x.roomTypeId + x.night}>{x.roomTypeId} {x.night}: held {x.held}→{x.expectedHeld}, booked {x.booked}→{x.expectedBooked}</li>
            ))}
          </ul>
        )}
        {report?.fixed && <p className="mt-2 text-xs font-bold text-go">Fixed. Counters rebuilt from holds and bookings.</p>}
      </section>
    </Shell>
  );
}
