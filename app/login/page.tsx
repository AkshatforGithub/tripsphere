"use client";
import { useRouter } from "next/navigation";
import { DEMO_USERS } from "@/lib/demo";
import { homeFor, setDemoUser } from "@/lib/session";

const ROLE_COPY: Record<string, string> = {
  traveler: "Search stays, hold a room, pay, cancel",
  manager: "Casa Alfama · inventory, rates, bookings",
  support: "Look up refs, issue refunds",
  admin: "Platform overview",
};

export default function Login() {
  const router = useRouter();
  return (
    <div className="min-h-screen bg-navy text-paper flex flex-col">
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:py-16 flex-1 grid lg:grid-cols-[1fr_26rem] gap-10 items-center">
        <div>
          <p className="code text-xs text-signal tracking-[0.3em]">GATE OPEN · NOW BOARDING</p>
          <h1 className="mt-4 text-5xl sm:text-6xl font-black tracking-tight leading-[0.95]">
            TRIPSPHERE<span className="text-signal">✈</span>
          </h1>
          <p className="mt-5 max-w-md text-paper/75">
            Search stays in Lisbon, Kyoto and Cape Town. Hold a room for ten minutes, pay in the sandbox, and manage the trip afterwards.
          </p>
          <div className="mt-8 hidden sm:flex gap-6 code text-sm text-paper/60">
            <span>LIS 38.71N</span><span>KYO 35.00N</span><span>CPT 33.92S</span>
          </div>
        </div>
        <div className="ticket !grid-cols-1 bg-card text-navy">
          <div className="p-5">
            <p className="label">Choose a demo passenger</p>
            <ul className="mt-2 divide-y divide-rule">
              {DEMO_USERS.map((u) => (
                <li key={u.id}>
                  <button
                    className="w-full text-left py-3 flex items-center gap-3 group"
                    onClick={() => { setDemoUser(u); router.push(homeFor(u)); }}
                  >
                    <span className="code text-[10px] font-bold w-20 shrink-0 uppercase tracking-[0.14em] text-signal">{u.role}</span>
                    <span className="flex-1">
                      <span className="block font-semibold group-hover:underline">{u.name}</span>
                      <span className="block text-xs text-muted">{ROLE_COPY[u.role]}</span>
                    </span>
                    <span className="text-lg group-hover:translate-x-1 transition-transform">→</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="border-t-2 border-dashed border-rule px-5 py-3 code text-[11px] text-muted flex justify-between">
            <span>DEMO ACCOUNTS</span><span>NO PASSWORD</span>
          </div>
        </div>
      </div>
    </div>
  );
}
