"use client";
import type { ReactNode } from "react";
import { Kv, Stamp, shortDate } from "./ui";
import type { TripView } from "@/lib/data";
import { RATE_PLANS, money, nightsBetween } from "@/lib/pricing";

/** Reservation shown as a boarding pass; `actions` go in the stub. */
export function TripTicket({ t, actions, showGuest }: { t: TripView; actions?: ReactNode; showGuest?: boolean }) {
  return (
    <article className={`ticket ${t.status !== "confirmed" ? "opacity-75" : ""}`}>
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-black uppercase tracking-wide">{t.property.name}</h3>
            <p className="text-sm text-muted">{t.roomType.name} · {t.property.city} · {t.guests} guest{t.guests > 1 ? "s" : ""}</p>
            {showGuest && <p className="text-sm mt-0.5">{t.guestName} <span className="text-muted">· {t.guestEmail}</span></p>}
          </div>
          <Stamp status={t.status} />
        </div>
        <div className="mt-3 flex items-center gap-4 code">
          <div><p className="label">In</p><p className="text-lg font-black">{shortDate(t.checkIn)}</p></div>
          <div className="flex-1 border-t-2 border-dotted border-rule relative top-2"><span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-card px-1 text-signal">✈</span></div>
          <div className="text-right"><p className="label">Out</p><p className="text-lg font-black">{shortDate(t.checkOut)}</p></div>
        </div>
        <p className="mt-2 text-xs text-muted">{RATE_PLANS[t.ratePlan].name} · {nightsBetween(t.checkIn, t.checkOut).length} nights</p>
      </div>
      <div className="ticket-stub flex flex-col justify-between gap-2">
        <div>
          <Kv k="Ref" v={t.ref} accent />
          <Kv k="Paid" v={money(t.totalCents)} />
          {t.cancelFeeCents !== null && <Kv k="Fee" v={money(t.cancelFeeCents)} />}
          {t.refundCents !== null && <Kv k="Refund" v={money(t.refundCents)} />}
        </div>
        {actions}
      </div>
    </article>
  );
}
