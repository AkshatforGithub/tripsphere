"use client";
import { useState } from "react";
import { ErrorNote, Field, Shell, Stamp, shortDate, useAsync } from "@/components/ui";
import { TripTicket } from "@/components/trip-ticket";
import { allReservations, cancelReservation, lookup, refund, type TripView } from "@/lib/data";
import { money } from "@/lib/pricing";

export default function Support() {
  const [ref, setRef] = useState("");
  const [found, setFound] = useState<TripView | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const recent = useAsync(allReservations, []);

  const find = async (value = ref) => {
    setErr(null);
    if (!/^TS-[A-Z0-9]{4,8}$/i.test(value.trim())) { setFound(undefined); return setErr("Refs look like TS-8K2Q."); }
    setFound(await lookup(value));
  };
  const act = async (fn: () => Promise<TripView>) => {
    setBusy(true); setErr(null);
    try { setFound(await fn()); recent.reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Shell roles={["support", "admin"]}>
      <h1 className="text-2xl font-black uppercase tracking-wide">Booking lookup</h1>
      <form className="mt-3 flex gap-2 max-w-md items-end" onSubmit={(e) => { e.preventDefault(); find(); }}>
        <Field label="Booking ref" className="flex-1"><input className="input code uppercase" placeholder="TS-8K2Q" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <button className="btn btn-navy">Find</button>
      </form>
      <div className="mt-3 max-w-3xl space-y-3">
        <ErrorNote>{err}</ErrorNote>
        {found === null && <p className="text-sm text-muted">No booking with that ref.</p>}
        {found && (
          <TripTicket t={found} showGuest actions={
            found.status === "confirmed" ? (
              <button className="btn w-full !border-stop !text-stop hover:!bg-stop hover:!text-white" disabled={busy} onClick={() => act(() => cancelReservation(found.id))}>
                Cancel · fee {money(found.feeIfCancelledCents)}
              </button>
            ) : found.status === "cancelled" ? (
              <button className="btn btn-signal w-full" disabled={busy} onClick={() => act(() => refund(found.id))}>Refund {money(found.refundCents ?? 0)}</button>
            ) : null
          } />
        )}
      </div>

      <h2 className="mt-8 label">Recent bookings</h2>
      <div className="overflow-x-auto border-[1.5px] border-navy rounded-lg bg-card">
        <table className="w-full text-sm min-w-[640px]">
          <thead className="bg-navy text-paper text-[10px] uppercase tracking-[0.14em]">
            <tr><th className="text-left p-2">Ref</th><th className="text-left p-2">Guest</th><th className="text-left p-2">Stay</th><th className="text-left p-2">Dates</th><th className="text-right p-2">Total</th><th className="p-2">Status</th></tr>
          </thead>
          <tbody>
            {recent.data?.map((t) => (
              <tr key={t.id} className="border-t border-rule hover:bg-paper cursor-pointer" onClick={() => { setRef(t.ref); find(t.ref); }}>
                <td className="p-2 code font-bold text-signal">{t.ref}</td>
                <td className="p-2">{t.guestName}</td>
                <td className="p-2">{t.property.name} <span className="text-muted text-xs">· {t.roomType.name}</span></td>
                <td className="p-2 code text-xs">{shortDate(t.checkIn)} → {shortDate(t.checkOut)}</td>
                <td className="p-2 code text-right">{money(t.totalCents)}</td>
                <td className="p-2 text-center"><Stamp status={t.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
