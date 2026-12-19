export type Role = "traveler" | "manager" | "support" | "admin";
export type DemoUser = { id: string; name: string; role: Role; propertyId?: string };

export type RatePlanCode = "flex" | "nonref";
export type RatePlan = { code: RatePlanCode; name: string; discountPct: number; freeCancelHours: number | null; note: string };

export type Property = {
  id: string; name: string; city: string; country: string; area: string;
  stars: number; rating: number; amenities: string[]; blurb: string;
  lat: number; lng: number; hue: number; taxPct: number;
};

export type RoomType = {
  id: string; propertyId: string; name: string; beds: string; maxGuests: number; baseRateCents: number; total: number;
};

export type NightQuote = { night: string; rateCents: number; label: string };
export type Quote = {
  nights: NightQuote[]; subtotalCents: number; discountCents: number; taxCents: number; totalCents: number;
  currency: "EUR"; ratePlan: RatePlanCode; notes: string[];
};

export type SearchResult = {
  property: Property; fromNightlyCents: number; totalCents: number; roomsLeft: number; score: number;
  rooms: { roomType: RoomType; left: number; totalCents: number }[];
};

export type HoldStatus = "active" | "confirmed" | "released" | "expired";
export type Hold = {
  id: string; roomTypeId: string; propertyId: string; checkIn: string; checkOut: string; guests: number;
  ratePlan: RatePlanCode; quote: Quote; status: HoldStatus; expiresAt: string; userId: string;
};

export type ReservationStatus = "confirmed" | "cancelled" | "refunded";
export type Reservation = {
  id: string; ref: string; holdId: string; userId: string; guestName: string; guestEmail: string;
  propertyId: string; roomTypeId: string; checkIn: string; checkOut: string; guests: number;
  ratePlan: RatePlanCode; totalCents: number; status: ReservationStatus;
  cancelFeeCents: number | null; refundCents: number | null; createdAt: string; paymentRef: string;
};

export type Payment = { id: string; holdId: string; providerRef: string; status: "succeeded" | "failed"; amountCents: number; createdAt: string };
export type Notification = { id: string; to: string; subject: string; body: string; createdAt: string };

export type InventoryNight = { night: string; total: number; held: number; booked: number; rateCents: number; override?: boolean };
export type InventoryRow = { roomType: RoomType; nights: InventoryNight[] };
