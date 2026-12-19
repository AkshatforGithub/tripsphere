"use client";
import Link from "next/link";
import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { Countdown, ErrorNote, Field, Kv, Shell, Stamp, shortDate, useAsync, useUser } from "@/components/ui";
import { getHold, pay, releaseHold } from "@/lib/data";
import { RATE_PLANS, money } from "@/lib/pricing";

export default function Checkout() {
  const { id } = useParams<{ id: string }>();
  const user = useUser();
  const h = useAsync(() => getHold(id), [id]);
  const [guest, setGuest] = useState<{ name: string; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lastFail, setLastFail] = useState(false);
  const { reload } = h;
  const onExpire = useCallback(() => { reload(); }, [reload]);

  const name = guest?.name ?? user?.name ?? "";
  const email = guest?.email ?? (user ? `${user.name.split(" ")[0].toLowerCase()}@example.com` : "");

  const submit = async (outcome: "succeed" | "fail" | "timeout") => {
    setErr(null);
    if (name.trim().length < 2) return setErr("Enter the lead guest's name.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setErr("Enter a valid email for the confirmation.");
    setBusy(true);
    try {
      const r = await pay(id, { outcome, guestName: name.trim(), guestEmail: email.trim() });
      setLastFail(r.payment.status === "failed");
      await h.reload();
    } catch (e) { setErr((e as Error).message); await h.reload(); } finally { setBusy(false); }
  };

  const d = h.data;
  return (
    <Shell roles={["traveler"]}>
      <ErrorNote>{h.error}</ErrorNote>
      {d && (
        <div className="max-w-3xl mx-auto">
          <p className="code text-xs text-muted tracking-[0.2em]">
            {d.hold.status === "active" ? "ROOM ON HOLD · COMPLETE PAYMENT BEFORE THE TIMER ENDS" : d.reservation ? "BOARDING PASS ISSUED" : "HOLD CLOSED"}
          </p>
          <div className="ticket mt-2">
            <div className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="label">Property</p>
                  <h1 className="text-2xl font-black uppercase tracking-wide">{d.property.name}</h1>
                  <p className="text-sm text-muted">{d.roomType.name} · {d.property.area}, {d.property.city}</p>
                </div>
                <Stamp status={d.reservation ? "confirmed" : d.hold.status} />
              </div>
              <div className="mt-5 grid grid-cols-3 gap-3 code">
                <div><p className="label">Check-in</p><p className="text-xl font-black">{shortDate(d.hold.checkIn)}</p></div>
                <div className="text-center self-end text-signal text-xl">✈</div>
                <div className="text-right"><p className="label">Check-out</p><p className="text-xl font-black">{shortDate(d.hold.checkOut)}</p></div>
              </div>
              <div className="mt-5 border-t border-dashed border-rule pt-3 grid sm:grid-cols-2 gap-x-6">
                <Kv k="Guests" v={d.hold.guests} />
                <Kv k="Nights" v={d.hold.quote.nights.length} />
                <Kv k="Rate plan" v={RATE_PLANS[d.hold.ratePlan].name} />
                <Kv k="Subtotal" v={money(d.hold.quote.subtotalCents)} />
                {d.hold.quote.discountCents > 0 && <Kv k="Discount" v={`−${money(d.hold.quote.discountCents)}`} />}
                <Kv k="Tax" v={money(d.hold.quote.taxCents)} />
              </div>
              <p className="mt-2 text-xs text-muted">{RATE_PLANS[d.hold.ratePlan].note}</p>
            </div>
            <div className="ticket-stub flex flex-col gap-2">
              {d.reservation ? (
                <>
                  <Kv k="Ref" v={d.reservation.ref} accent />
                  <Kv k="Payment" v={d.reservation.paymentRef} />
                  <Kv k="Paid" v={money(d.reservation.totalCents)} />
                  <div aria-hidden className="mt-2 h-10 rounded" style={{ background: "repeating-linear-gradient(90deg,#10213f 0 2px,transparent 2px 4px,#10213f 4px 7px,transparent 7px 9px)" }} />
                </>
              ) : (
                <>
                  <Kv k="Hold" v={d.hold.id.slice(-6).toUpperCase()} />
                  {d.hold.status === "active" && <div className="flex items-baseline justify-between"><span className="label !mb-0">Time left</span><span className="text-3xl"><Countdown until={d.hold.expiresAt} onExpire={onExpire} /></span></div>}
                  <Kv k="Total" v={money(d.hold.quote.totalCents)} accent />
                </>
              )}
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {lastFail && !d.reservation && <ErrorNote>Payment declined by the sandbox. Nothing was charged, the hold was released and the room is back on sale.</ErrorNote>}
            <ErrorNote>{err}</ErrorNote>

            {d.hold.status === "active" && (
              <div className="border-[1.5px] border-navy rounded-lg p-4 bg-card">
                <p className="label">Lead guest</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Full name"><input className="input" value={name} onChange={(e) => setGuest({ name: e.target.value, email })} /></Field>
                  <Field label="Email"><input className="input" type="email" value={email} onChange={(e) => setGuest({ name, email: e.target.value })} /></Field>
                </div>
                <div className="mt-4 rounded border border-dashed border-rule p-3">
                  <p className="label">Sandbox card</p>
                  <p className="code text-sm">4242 4242 4242 4242 · 12/29 · 123</p>
                  <p className="text-xs text-muted mt-1">Choose how the sandbox provider responds.</p>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="btn btn-signal" disabled={busy} onClick={() => submit("succeed")}>{busy ? "Processing…" : `Pay ${money(d.hold.quote.totalCents)}`}</button>
                  <button className="btn" disabled={busy} onClick={() => submit("fail")}>Simulate decline</button>
                  <button className="btn" disabled={busy} onClick={() => submit("timeout")}>Simulate timeout</button>
                  <button className="btn ml-auto !border-stop !text-stop hover:!bg-stop hover:!text-white" disabled={busy}
                    onClick={async () => { await releaseHold(id); await h.reload(); }}>Release hold</button>
                </div>
              </div>
            )}

            {d.reservation && (
              <div className="flex flex-wrap gap-2">
                <Link href="/trips" className="btn btn-navy">View my trips</Link>
                <Link href="/search" className="btn">Search again</Link>
              </div>
            )}
            {!d.reservation && d.hold.status !== "active" && (
              <div className="flex flex-wrap gap-2 items-center">
                <p className="text-sm text-muted flex-1">This hold is {d.hold.status}. The room has been released back to inventory.</p>
                <Link href={`/property/${d.property.id}?in=${d.hold.checkIn}&out=${d.hold.checkOut}&g=${d.hold.guests}`} className="btn btn-navy">Try again</Link>
              </div>
            )}
          </div>
        </div>
      )}
    </Shell>
  );
}
