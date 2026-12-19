# TripSphere

Travel search, hotel inventory and reservations. Travelers search stays in Lisbon, Kyoto and Cape Town, compare rooms and rate plans, hold a room for ten minutes, pay through a sandbox provider, and cancel or review their trips. Property managers run a per-night inventory board, support agents look up bookings and issue refunds, and admins see destination analytics and run reconciliation.

**Live:** https://tripsphere-iota-eight.vercel.app

## Stack

- Next.js 16 (App Router, TypeScript, Tailwind CSS v4): pages and route handlers in one app
- PostgreSQL on Neon via `pg`, schema in `db/schema.sql`
- Zod for validating every request on the server
- Vitest for tests

## Run locally

```bash
npm install
cp .env.example .env.local      # set DATABASE_URL to a Postgres database
npm run db:setup                # create tables and load demo data (re-run any time to reset)
npm run dev                     # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run db:setup` | Drops and recreates the schema, loads the seed (dates relative to today) |
| `npm test` | Full test suite against the database in `.env.local` |
| `npm run build` | Production build |
| `npm run docs:api` | Regenerates the Postman collection from the OpenAPI document |

Optional settings: `HOLD_MINUTES` (default 10) and `PROVIDER_TIMEOUT_MS` (default 4000).

## Demo accounts

Pick one on `/login`. The chosen user id is sent as the `x-demo-user` header.

| User | Role | Lands on |
|---|---|---|
| Maya Fernandes, Jonas Berg | traveler | Search, My trips |
| Omar Haddad | manager of Casa Alfama | Inventory board, Reservations |
| Lena Novak | support | Booking lookup, Notifications |
| Priya Shah | admin | Overview, analytics, reconciliation |

## Using it

1. **Search** as Maya: choose a city, dates and guests, then filter by stars, price per night and amenities, and sort by best match, price or rating.
2. **Select room**: each room type shows Flexible and Non-refundable quotes with a night-by-night breakdown (season, weekend and extra-guest surcharges, discounts, tax).
3. **Hold 10 min**: the checkout boarding pass counts down. Pay, simulate a decline (the hold is released and the room goes back on sale), simulate a provider timeout (you're not charged and can retry) or release the hold.
4. **My trips** lists upcoming and past stays. Cancel shows the fee and the refund before you confirm.
5. As **Omar**, click any cell on the inventory board to change rooms on sale or the base rate for that night.
6. As **Lena**, look up a ref (e.g. `TS-4MPA`), cancel or refund it, and read the email log.
7. As **Priya**, see bookings, revenue and occupancy per destination, and run reconciliation.

## How booking stays consistent

**Inventory.** `inventory` has one row per room type per night with `total`, `held` and `booked`. The constraint `CHECK (held + booked <= total)` makes overbooking impossible at the database level, whatever the application does.

**Holds.** Creating a hold runs one transaction. It sweeps expired holds, then locks every night's inventory row with `SELECT … FOR UPDATE` in night order, so overlapping requests queue up and can't deadlock. It then checks every night has a free room, increments `held` and stores the hold with its quote and expiry. When several travelers race for the last room, exactly one hold succeeds and the others get `409 sold_out` (tested with six concurrent overlapping stays). An `Idempotency-Key` header replays the same hold. Each traveler can have at most three active holds.

**Expiry.** `expire_holds()` is a single SQL statement that marks overdue holds `expired` and gives their nights back. It runs at the start of search, property, hold, pay and manager requests, so lapsed holds are released before anyone reads availability; there is no background worker to fall behind. Row locks on `holds` keep it safe alongside payment confirmation.

**Payments.** Paying opens a `payments` row while the hold is locked, then calls the sandbox provider with a timeout. The provider's answer goes through the same handler as `POST /api/payments/callback`:

- Events are deduplicated by `eventId` (`payment_events` primary key). Repeats return the current state.
- **Success** on an active hold: the payment becomes `succeeded`, the hold `confirmed`, nights move from held to booked, and the reservation and its confirmation email are written in the same transaction.
- **Failure**: the payment fails and the hold is released. A booking is never confirmed.
- **Amount mismatch** or **success after the hold expired**: no booking. The payment is marked `refund_due` and the guest is emailed.
- **Provider timeout**: `502`, the payment stays pending and the hold stays active. The charge isn't retried blindly; the traveler retries, and the newer attempt supersedes the old one. If the old one later succeeds, it's flagged `refund_due`.
- A partial unique index allows only one successful payment per hold.

**Reservation states.** A trigger allows only `confirmed → cancelled → refunded`. Cancelling returns the nights to inventory. Refunding twice returns the booking unchanged.

**Timezones.** Nights are property-local `DATE`s (parsed as strings, never `Date` objects). "Past check-in" uses the property's local date. Cancellation windows are measured from 15:00 on the check-in date in the property's timezone (Lisbon WET/WEST, Kyoto JST, Cape Town SAST).

## Pricing rules (`lib/pricing.ts`)

All amounts are integer euro cents. Each percentage is applied per line and rounded half-up.

| Rule | Value |
|---|---|
| Weekend nights (Fri, Sat) | +15% of base |
| Summer 15 Jun–31 Aug | +25% of base |
| Holidays 20 Dec–5 Jan | +30% of base |
| Extra guest beyond 2 | +€20 per night each |
| Non-refundable plan | −12% |
| Long stay (7+ nights) | −10% after other discounts |
| Tax | property's rate (6% Lisbon, 10% Kyoto, 15% Cape Town) on the discounted amount |
| Cancellation, Flexible | free until 48 h before check-in, then one night (total ÷ nights) |
| Cancellation, Non-refundable | full amount |

A manager's per-night rate replaces the base rate for that night before surcharges.

## Search ranking

Search runs one aggregate query over `inventory` for every matching room type, so there are no per-property lookups. A room type is offered only if every night of the stay is on sale and has a free room. "Best match" sorts properties by:

```
score = rating × 20 + stars × 4 − (cheapest €/night × 0.08) + min(rooms left, 5)
```

So guest rating matters most, then star class. Price pulls a property down gently (€100/night costs 8 points), and a little availability is rewarded so near-sold-out properties don't top the list. The weights are in `RANK` in `lib/catalog.ts`. Results are paginated (`page`, `pageSize`).

## Access rules

- Travelers see and act on only their own holds and bookings. Anyone else's returns `404`, so ids and refs can't be probed. Booking refs are six random characters (about a billion combinations).
- Managers see only their own property's inventory and bookings, with guest emails masked (`j***@example.com`), and can't cancel guest bookings.
- Support and admins can look up any booking. Only they can refund.
- Only admins see platform stats and run reconciliation.

## API

The OpenAPI 3.1 document is served at `/api/openapi`. A Postman collection is in `docs/TripSphere.postman_collection.json`. Every response carries an `x-request-id` header, and errors look like `{ "error": { "code", "message", "details" }, "requestId" }` with no stack traces. Requests are logged as one JSON line each.

| Method | Path | Who |
|---|---|---|
| GET | `/api/health` | anyone |
| GET | `/api/destinations`, `/api/search`, `/api/properties/:id` | anyone |
| POST | `/api/holds` | traveler |
| GET, DELETE | `/api/holds/:id` | owner |
| POST | `/api/holds/:id/pay` | owner |
| POST | `/api/payments/callback` | payment provider |
| GET | `/api/reservations`, `/api/reservations/:id` | scoped by role |
| POST | `/api/reservations/:id/cancel` | owner, support, admin |
| POST | `/api/reservations/:id/refund` | support, admin |
| GET | `/api/itinerary` | traveler |
| GET, PATCH | `/api/manager/inventory` | manager (own property), admin |
| GET | `/api/notifications` | support, admin |
| GET | `/api/analytics/destinations` | support, admin |
| GET | `/api/admin/stats`, POST `/api/admin/reconcile` | admin |

## Data model

`properties` → `room_types` → `inventory` (one row per night). `users` (managers point at a property). `holds` → `payments` → `payment_events`. `holds` → `reservations` → `notifications`. `audit_log` records hold, payment, reservation and inventory changes with the actor.

## Tests

`npm test` runs five suites (52 tests) against a freshly reset database:

- `pricing.test.ts`: surcharges, season wrap-around, discounts and rounding, overrides, invalid input, DST and month boundaries, cancellation windows, per-city check-in instants
- `search.test.ts`: availability with existing bookings, sold-out room types, filters, sorting, ranking, pagination, validation
- `booking.test.ts`: holds, idempotency, ownership, concurrent race for the last room, the overbooking constraint, hold expiry releasing inventory, payment success, decline, timeout and retry, duplicate callbacks, amount mismatch, late success after expiry
- `reservations.test.ts`: role scoping and masking, cancellation fees by plan and window, finished stays, one-way refunds, itinerary
- `operations.test.ts`: manager inventory rules, notifications, stats and analytics, health, stale-inventory reconciliation, and a cancellation that fails halfway leaving nothing half-done

## Project layout

```
app/                 pages (login, search, property, checkout, trips, manager, support, admin)
app/api/             route handlers
components/          shared UI (ticket cards, countdown, shell)
lib/pricing.ts       pricing engine (shared by server and UI)
lib/catalog.ts       search, availability, ranking
lib/holds.ts         holds and inventory moves
lib/payments.ts      sandbox provider, payment events
lib/reservations.ts  listing, cancel, refund, itinerary
lib/inventory.ts     manager inventory board
lib/analytics.ts     stats, destination analytics, reconciliation
db/                  schema.sql, seed.sql
tests/               vitest suites
docs/                Postman collection, TripSphere.pdf, TripSphere-demo.mp4
```
