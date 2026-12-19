"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { getDemoUser, setDemoUser } from "@/lib/session";
import type { DemoUser, Role } from "@/lib/types";

const NAV: Record<Role, { href: string; label: string }[]> = {
  traveler: [{ href: "/search", label: "Search" }, { href: "/trips", label: "My trips" }],
  manager: [{ href: "/manager", label: "Inventory" }, { href: "/manager/reservations", label: "Reservations" }],
  support: [{ href: "/support", label: "Lookup" }, { href: "/support/notifications", label: "Notifications" }],
  admin: [{ href: "/admin", label: "Overview" }, { href: "/support", label: "Lookup" }, { href: "/support/notifications", label: "Notifications" }],
};

const subscribe = (cb: () => void) => { window.addEventListener("storage", cb); return () => window.removeEventListener("storage", cb); };
let cached: { raw: string | null; user: DemoUser | null } = { raw: null, user: null };
const snapshot = () => {
  const raw = localStorage.getItem("tripsphere-user");
  if (raw !== cached.raw) cached = { raw, user: getDemoUser() };
  return cached.user;
};

export function useUser() {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

/** Page frame with the boarding-pass header. Redirects to /login when the role doesn't match. */
export function Shell({ roles, children, wide }: { roles?: Role[]; children: ReactNode; wide?: boolean }) {
  const user = useUser();
  const router = useRouter();
  const path = usePathname();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const u = getDemoUser();
    if (!u || (roles && !roles.includes(u.role))) router.replace("/login");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    else setReady(true);
  }, [roles, router]);
  if (!ready || !user) return <div className="p-10 text-center code text-sm text-muted">BOARDING…</div>;
  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-navy text-paper">
        <div className={`mx-auto ${wide ? "max-w-7xl" : "max-w-6xl"} px-4 h-14 flex items-center gap-2 sm:gap-4`}>
          <Link href={NAV[user.role][0].href} className="font-black tracking-[0.2em] text-sm flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline">TRIPSPHERE</span> <span className="text-signal text-lg leading-none">✈</span>
          </Link>
          <nav className="flex gap-1 sm:ml-2 overflow-x-auto">
            {NAV[user.role].map((n) => (
              <Link key={n.href} href={n.href}
                className={`px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.14em] rounded whitespace-nowrap ${path === n.href ? "bg-signal text-white" : "text-paper/75 hover:text-white"}`}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden sm:block text-right leading-tight">
              <span className="block text-xs font-semibold">{user.name}</span>
              <span className="block code text-[10px] text-paper/60 uppercase">{user.role}</span>
            </span>
            <button className="whitespace-nowrap shrink-0 text-[10px] font-bold uppercase tracking-[0.14em] border border-paper/40 rounded px-2 py-1 hover:bg-paper hover:text-navy"
              onClick={() => { setDemoUser(null); window.dispatchEvent(new Event("storage")); router.push("/login"); }}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className={`mx-auto w-full ${wide ? "max-w-7xl" : "max-w-6xl"} px-4 py-6 flex-1`}>{children}</main>
    </div>
  );
}

/** Load-once async helper with loading / error / reload. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });
  const key = JSON.stringify(deps);
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await fnRef.current()); setError(null); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <label className={`block ${className}`}><span className="label">{label}</span>{children}</label>;
}

export function Stamp({ status }: { status: string }) {
  const tone: Record<string, string> = {
    confirmed: "text-go border-go", active: "text-signal border-signal", cancelled: "text-stop border-stop",
    refunded: "text-muted border-muted", released: "text-muted border-muted", expired: "text-stop border-stop",
    succeeded: "text-go border-go", failed: "text-stop border-stop",
  };
  return <span className={`inline-block -rotate-3 border-2 rounded px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] ${tone[status] ?? "border-navy"}`}>{status}</span>;
}

export function Kv({ k, v, accent }: { k: string; v: ReactNode; accent?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">{k}</span>
      <span className={`code text-sm font-semibold truncate min-w-0 ${accent ? "text-signal" : ""}`} title={typeof v === "string" ? v : undefined}>{v}</span>
    </div>
  );
}

/** A colour band standing in for a photo: hue per property, the city code stencilled on it. */
export function Art({ hue, code, className = "" }: { hue: number; code: string; className?: string }) {
  return (
    <div className={`relative overflow-hidden ${className}`}
      style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 58%), hsl(${(hue + 40) % 360} 60% 32%))` }}>
      <div className="absolute inset-0 opacity-25" style={{ backgroundImage: "repeating-linear-gradient(90deg, transparent 0 14px, rgba(255,255,255,.5) 14px 15px)" }} />
      <span className="absolute bottom-1.5 left-2.5 code text-2xl font-black text-white/90 drop-shadow">{code}</span>
    </div>
  );
}

export const cityCode = (city: string) => ({ Lisbon: "LIS", Kyoto: "KYO", "Cape Town": "CPT" } as Record<string, string>)[city] ?? city.slice(0, 3).toUpperCase();

export function Countdown({ until, onExpire }: { until: string; onExpire?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  useEffect(() => { if (left === 0) onExpire?.(); }, [left, onExpire]);
  const mm = String(Math.floor(left / 60000)).padStart(2, "0");
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  return <span className={`code font-black ${left < 120000 ? "text-stop" : "text-signal"}`}>{mm}:{ss}</span>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="border-l-4 border-stop bg-stop/5 text-stop text-sm px-3 py-2 rounded-r">{children}</p> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="border-2 border-dashed border-rule rounded-lg p-8 text-center text-sm text-muted">{children}</div>;
}

export const shortDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }).toUpperCase();
export const dow = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }).toUpperCase();
