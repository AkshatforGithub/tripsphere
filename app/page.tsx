"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getDemoUser, homeFor } from "@/lib/session";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    const u = getDemoUser();
    router.replace(u ? homeFor(u) : "/login");
  }, [router]);
  return <div className="p-10 text-center code text-sm text-muted">BOARDING…</div>;
}
