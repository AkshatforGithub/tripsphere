import type { DemoUser } from "./types";

/** Demo accounts shown on the login page. They match the users table seed. */
export const DEMO_USERS: DemoUser[] = [
  { id: "u-maya", name: "Maya Fernandes", role: "traveler" },
  { id: "u-jonas", name: "Jonas Berg", role: "traveler" },
  { id: "u-omar", name: "Omar Haddad", role: "manager", propertyId: "p-alfama" },
  { id: "u-lena", name: "Lena Novak", role: "support" },
  { id: "u-admin", name: "Priya Shah", role: "admin" },
];

export const AMENITIES = ["wifi", "breakfast", "pool", "gym", "terrace", "onsen", "bikes"];
