// Builds docs/TripSphere.postman_collection.json from the OpenAPI document.
import fs from "node:fs";
import { openapi } from "../lib/openapi.ts";

type Op = { summary: string; tags?: readonly string[]; parameters?: readonly { name: string; in: string; required?: boolean; schema?: { example?: unknown } }[]; requestBody?: unknown };
const examples: Record<string, unknown> = {
  "POST /api/holds": { roomTypeId: "r-alfama-dbl", checkIn: "{{checkIn}}", checkOut: "{{checkOut}}", guests: 2, ratePlan: "flex" },
  "POST /api/holds/{id}/pay": { outcome: "succeed", guestName: "Maya Fernandes", guestEmail: "maya@example.com" },
  "POST /api/payments/callback": { eventId: "evt_demo_1", providerRef: "sbx_xxx", status: "succeeded", amountCents: 1000 },
  "PATCH /api/manager/inventory": { roomTypeId: "r-alfama-dbl", night: "{{checkIn}}", total: 5, rateCents: 14000 },
  "POST /api/admin/reconcile": { fix: false },
};
const users: Record<string, string> = { Holds: "u-maya", Payments: "u-maya", Reservations: "u-lena", "Property inventory": "u-omar", Operations: "u-admin" };
const folders = new Map<string, unknown[]>();
for (const [path, ops] of Object.entries(openapi.paths)) {
  for (const [method, op] of Object.entries(ops as Record<string, Op>)) {
    const tag = op.tags?.[0] ?? "Other";
    const key = `${method.toUpperCase()} ${path}`;
    const query = (op.parameters ?? []).filter((p) => p.in === "query" && p.required).map((p) => ({ key: p.name, value: p.name === "checkIn" || p.name === "from" ? "{{checkIn}}" : p.name === "checkOut" ? "{{checkOut}}" : p.name === "guests" ? "2" : "" }));
    const header = [{ key: "content-type", value: "application/json" }];
    if ((op.parameters ?? []).some((p) => p.name === "x-demo-user")) header.push({ key: "x-demo-user", value: users[tag] ?? "u-maya" });
    const raw = path.replace("{id}", path.startsWith("/api/properties") ? "p-alfama" : path.startsWith("/api/holds") ? "{{holdId}}" : "{{reservationId}}");
    folders.set(tag, [...(folders.get(tag) ?? []), {
      name: op.summary,
      request: {
        method: method.toUpperCase(), header,
        url: { raw: `{{baseUrl}}${raw}${query.length ? "?" + query.map((x) => `${x.key}=${x.value}`).join("&") : ""}`, host: ["{{baseUrl}}"], path: raw.split("/").filter(Boolean), query },
        ...(examples[key] ? { body: { mode: "raw", raw: JSON.stringify(examples[key], null, 2) } } : {}),
      },
    }]);
  }
}
const collection = {
  info: { name: "TripSphere API", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: openapi.info.description },
  variable: [
    { key: "baseUrl", value: "http://localhost:3000" }, { key: "checkIn", value: "2027-03-09" }, { key: "checkOut", value: "2027-03-12" },
    { key: "holdId", value: "" }, { key: "reservationId", value: "" },
  ],
  item: [...folders].map(([name, item]) => ({ name, item })),
};
fs.writeFileSync("docs/TripSphere.postman_collection.json", JSON.stringify(collection, null, 2) + "\n");
console.log("wrote docs/TripSphere.postman_collection.json");
