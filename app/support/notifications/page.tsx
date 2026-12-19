"use client";
import { Empty, ErrorNote, Shell, useAsync } from "@/components/ui";
import { notifications } from "@/lib/data";

export default function Notifications() {
  const list = useAsync(notifications, []);
  return (
    <Shell roles={["support", "admin"]}>
      <h1 className="text-2xl font-black uppercase tracking-wide">Notifications</h1>
      <p className="text-sm text-muted">Emails sent to guests, newest first.</p>
      <div className="mt-3"><ErrorNote>{list.error}</ErrorNote></div>
      <ul className="mt-4 space-y-2">
        {list.data?.length === 0 && <Empty>No emails sent yet.</Empty>}
        {list.data?.map((n) => (
          <li key={n.id} className="bg-card border-[1.5px] border-rule rounded-lg p-3 flex flex-wrap gap-x-4 gap-y-1">
            <span className="code text-xs text-muted w-36 shrink-0">{new Date(n.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
            <span className="flex-1 min-w-48">
              <span className="block font-bold">{n.subject}</span>
              <span className="block text-sm text-muted">{n.body}</span>
            </span>
            <span className="code text-xs">→ {n.to}</span>
          </li>
        ))}
      </ul>
    </Shell>
  );
}
