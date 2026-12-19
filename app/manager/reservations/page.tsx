"use client";
import { useState } from "react";
import { Empty, ErrorNote, Shell, useAsync, useUser } from "@/components/ui";
import { TripTicket } from "@/components/trip-ticket";
import { propertyReservations } from "@/lib/data";
import { PROPERTIES } from "@/lib/fixtures";
import { fmtDate } from "@/lib/pricing";

export default function ManagerReservations() {
  const user = useUser();
  const pid = user?.propertyId ?? "p-alfama";
  const list = useAsync(() => propertyReservations(pid), [pid]);
  const [filter, setFilter] = useState<"upcoming" | "all">("upcoming");
  const today = fmtDate(new Date());
  const shown = (list.data ?? []).filter((t) => filter === "all" || (t.checkOut >= today && t.status === "confirmed"));
  const arriving = (list.data ?? []).filter((t) => t.status === "confirmed" && t.checkIn === today).length;

  return (
    <Shell roles={["manager", "admin"]}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <p className="code text-xs text-muted">{PROPERTIES.find((p) => p.id === pid)?.name.toUpperCase()}</p>
          <h1 className="text-2xl font-black uppercase tracking-wide">Reservations</h1>
        </div>
        <div className="code text-sm">ARRIVING TODAY <b className="text-signal text-lg">{arriving}</b></div>
        <div className="flex gap-1">
          {(["upcoming", "all"] as const).map((f) => (
            <button key={f} className={`btn ${filter === f ? "btn-navy" : ""}`} onClick={() => setFilter(f)}>{f}</button>
          ))}
        </div>
      </div>
      <div className="mt-3"><ErrorNote>{list.error}</ErrorNote></div>
      <div className="mt-4 space-y-4">
        {list.data && shown.length === 0 && <Empty>No reservations here.</Empty>}
        {shown.map((t) => <TripTicket key={t.id} t={t} showGuest />)}
      </div>
    </Shell>
  );
}
