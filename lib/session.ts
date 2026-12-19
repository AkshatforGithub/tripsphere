"use client";
import type { DemoUser } from "./types";

const KEY = "tripsphere-user";

export const getDemoUser = (): DemoUser | null => {
  if (typeof window === "undefined") return null;
  try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; }
};
export const setDemoUser = (u: DemoUser | null) => (u ? localStorage.setItem(KEY, JSON.stringify(u)) : localStorage.removeItem(KEY));

export const homeFor = (u: DemoUser) => (u.role === "traveler" ? "/search" : u.role === "manager" ? "/manager" : u.role === "support" ? "/support" : "/admin");
