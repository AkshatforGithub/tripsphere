"use client";
import Link from "next/link";
import { useState } from "react";
import { Empty, ErrorNote, Shell, useAsync } from "@/components/ui";
import { TripTicket } from "@/components/trip-ticket";
import { cancelReservation, myTrips, type TripView } from "@/lib/data";
import { fmtDate, money } from "@/lib/pricing";

export default function Trips() {
  const trips = useAsync(myTrips, []);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const today = fmtDate(new Date());
  const upcoming = trips.data?.filter((t) => t.checkOut >= today) ?? [];
  const past = trips.data?.filter((t) => t.checkOut < today) ?? [];

  const cancel = async (t: TripView) => {
    setErr(null);
    try { await cancelReservation(t.id); setConfirming(null); trips.reload(); } catch (e) { setErr((e as Error).message); }
  };

  const actions = (t: TripView) => t.status !== "confirmed" ? null : confirming === t.id ? (
    <div className="space-y-1.5">
      <p className="text-xs">
        {t.feeIfCancelledCents === 0 ? "Free cancellation." : `Fee ${money(t.feeIfCancelledCents)}.`} Refund <b className="code">{money(t.totalCents - t.feeIfCancelledCents)}</b>
      </p>
      <button className="btn w-full !border-stop !text-stop hover:!bg-stop hover:!text-white" onClick={() => cancel(t)}>Confirm cancel</button>
      <button className="text-[11px] font-bold uppercase tracking-wider underline w-full" onClick={() => setConfirming(null)}>Keep booking</button>
    </div>
  ) : (
    <button className="btn w-full" onClick={() => setConfirming(t.id)}>Cancel…</button>
  );

  return (
    <Shell roles={["traveler"]}>
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-black uppercase tracking-[0.15em]">My trips</h1>
        <Link href="/search" className="btn btn-signal">Book a stay</Link>
      </div>
      <div className="mt-3"><ErrorNote>{err ?? trips.error}</ErrorNote></div>
      {trips.loading && !trips.data && <p className="mt-6 code text-sm text-muted">LOADING…</p>}

      <h2 className="mt-6 label">Itinerary · upcoming</h2>
      <div className="space-y-4">
        {trips.data && upcoming.length === 0 && <Empty>No upcoming trips yet.</Empty>}
        {upcoming.map((t) => <TripTicket key={t.id} t={t} actions={actions(t)} />)}
      </div>
      {past.length > 0 && (
        <>
          <h2 className="mt-8 label">Past</h2>
          <div className="space-y-4">{past.map((t) => <TripTicket key={t.id} t={t} />)}</div>
        </>
      )}
    </Shell>
  );
}
