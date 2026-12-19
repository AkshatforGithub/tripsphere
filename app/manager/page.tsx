"use client";
import { useState } from "react";
import { ErrorNote, Field, Shell, dow, shortDate, useAsync } from "@/components/ui";
import { inventory, updateNight } from "@/lib/data";
import { addDays, fmtDate, money } from "@/lib/pricing";

const DAYS = 14;

export default function Manager() {
  const [from, setFrom] = useState(fmtDate(new Date()));
  const inv = useAsync(() => inventory(undefined, from, DAYS), [from]);
  const property = inv.data?.property;
  const rows = inv.data?.rows;
  const [sel, setSel] = useState<{ rt: string; night: string } | null>(null);
  const [edit, setEdit] = useState({ total: "", rate: "" });
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const selRow = rows?.find((r) => r.roomType.id === sel?.rt);
  const selNight = selRow?.nights.find((n) => n.night === sel?.night);

  const pick = (rt: string, night: string, total: number, rateCents: number) => {
    setSel({ rt, night }); setEdit({ total: String(total), rate: String(rateCents / 100) }); setErr(null); setSaved(false);
  };
  const save = async () => {
    if (!sel) return;
    setErr(null); setSaved(false);
    const total = Number(edit.total), rate = Math.round(Number(edit.rate) * 100);
    if (!Number.isInteger(total) || total < 0) return setErr("Rooms must be a whole number.");
    if (!Number.isFinite(rate)) return setErr("Rate must be a number.");
    try { await updateNight(sel.rt, sel.night, { total, rateCents: rate }); setSaved(true); inv.reload(); } catch (e) { setErr((e as Error).message); }
  };

  const nights = rows?.[0]?.nights ?? [];
  return (
    <Shell roles={["manager"]} wide>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <p className="code text-xs text-muted">{property ? `${property.area} · ${property.city}`.toUpperCase() : "\u00a0"}</p>
          <h1 className="text-2xl font-black uppercase tracking-wide">{property?.name ?? "Property"} · Inventory</h1>
        </div>
        <div className="flex gap-1">
          <button className="btn" onClick={() => setFrom(addDays(from, -7))} disabled={from <= fmtDate(new Date())}>← Week</button>
          <button className="btn" onClick={() => setFrom(fmtDate(new Date()))}>Today</button>
          <button className="btn" onClick={() => setFrom(addDays(from, 7))}>Week →</button>
        </div>
      </div>

      <div className="mt-4 rounded-lg bg-board p-3 sm:p-4 overflow-x-auto">
        <div className="flex items-center justify-between mb-3">
          <span className="code text-[11px] tracking-[0.3em] text-amberlit">ROOMS AVAILABLE · {shortDate(from)} – {shortDate(addDays(from, DAYS - 1))}</span>
          <span className="code text-[10px] text-paper/50 hidden sm:block">FREE / TOTAL · NIGHTLY RATE</span>
        </div>
        <table className="border-separate border-spacing-1 min-w-[860px] w-full">
          <thead>
            <tr>
              <th className="text-left code text-[10px] text-paper/60 font-normal w-40">ROOM TYPE</th>
              {nights.map((n) => (
                <th key={n.night} className={`code text-[10px] font-normal ${["SAT", "FRI"].includes(dow(n.night)) ? "text-amberlit" : "text-paper/60"}`}>
                  {dow(n.night)}<br />{shortDate(n.night).slice(0, 2)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows?.map((row) => (
              <tr key={row.roomType.id}>
                <td className="text-paper text-xs font-bold uppercase tracking-wider pr-2">{row.roomType.name}<span className="block code text-[10px] text-paper/50 font-normal normal-case">{row.roomType.beds}</span></td>
                {row.nights.map((n) => {
                  const free = n.total - n.held - n.booked;
                  const active = sel?.rt === row.roomType.id && sel.night === n.night;
                  return (
                    <td key={n.night}>
                      <button onClick={() => pick(row.roomType.id, n.night, n.total, n.rateCents)} aria-label={`${row.roomType.name} ${n.night}: ${free} free of ${n.total}`}
                        className={`board-cell w-full py-1.5 ${active ? "!outline-2 !outline-signal outline" : ""} ${free === 0 ? "!text-stop" : ""}`}>
                        <span className="block text-base leading-tight">{free}<span className="text-paper/40 text-[10px]">/{n.total}</span></span>
                        <span className={`block text-[9px] ${n.override ? "text-signal" : "text-paper/55"}`}>{Math.round(n.rateCents / 100)}</span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 flex flex-wrap gap-4 code text-[10px] text-paper/60">
          <span><span className="text-amberlit">■</span> rooms free</span>
          <span><span className="text-stop">■</span> sold out</span>
          <span><span className="text-signal">■</span> custom rate</span>
          <span>Holds expire after 10 min and return to free.</span>
        </div>
      </div>

      <div className="mt-4 grid md:grid-cols-[1fr_22rem] gap-4">
        <div className="text-sm text-muted">
          {inv.loading && !inv.data ? <span className="code">LOADING BOARD…</span> : "Pick a cell to change that night's room count or rate. Room count can't go below what's already held or booked."}
          <div className="mt-2"><ErrorNote>{inv.error}</ErrorNote></div>
        </div>
        {sel && selNight && selRow && (
          <div className="ticket !grid-cols-1 p-4">
            <p className="label">Edit night</p>
            <p className="font-black uppercase">{selRow.roomType.name} · <span className="code">{dow(sel.night)} {shortDate(sel.night)}</span></p>
            <div className="mt-2 grid grid-cols-3 gap-2 code text-center text-xs">
              <div className="border border-rule rounded py-1"><div className="text-lg font-black">{selNight.booked}</div>BOOKED</div>
              <div className="border border-rule rounded py-1"><div className="text-lg font-black text-signal">{selNight.held}</div>HELD</div>
              <div className="border border-rule rounded py-1"><div className="text-lg font-black text-go">{selNight.total - selNight.held - selNight.booked}</div>FREE</div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Field label="Rooms on sale"><input className="input code" type="number" min={0} value={edit.total} onChange={(e) => setEdit({ ...edit, total: e.target.value })} /></Field>
              <Field label="Base rate €"><input className="input code" type="number" min={10} step="1" value={edit.rate} onChange={(e) => setEdit({ ...edit, rate: e.target.value })} /></Field>
            </div>
            <p className="text-xs text-muted mt-1">Seasonal, weekend and guest surcharges are added on top of the base rate. Current: {money(selNight.rateCents)}.</p>
            <div className="mt-2"><ErrorNote>{err}</ErrorNote></div>
            {saved && <p className="mt-2 text-xs text-go font-bold">Saved.</p>}
            <button className="btn btn-navy w-full mt-3" onClick={save}>Save night</button>
          </div>
        )}
      </div>
    </Shell>
  );
}
