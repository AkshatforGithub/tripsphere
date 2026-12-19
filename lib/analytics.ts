import { audit, pool, q, q1, tx } from "./db";
import { expireHolds } from "./holds";

/** Headline numbers for the admin overview. */
export async function platformStats() {
  await expireHolds(pool);
  const row = await q1<{ properties: number; roomTypes: number; confirmed: number; cancelled: number; activeHolds: number; revenueCents: number; refundDue: number }>(`
    SELECT (SELECT count(*)::int FROM properties) AS properties,
           (SELECT count(*)::int FROM room_types) AS "roomTypes",
           (SELECT count(*)::int FROM reservations WHERE status = 'confirmed') AS confirmed,
           (SELECT count(*)::int FROM reservations WHERE status <> 'confirmed') AS cancelled,
           (SELECT count(*)::int FROM holds WHERE status = 'active') AS "activeHolds",
           (SELECT coalesce(sum(total_cents), 0)::int FROM reservations WHERE status = 'confirmed') +
           (SELECT coalesce(sum(cancel_fee_cents), 0)::int FROM reservations WHERE status <> 'confirmed') AS "revenueCents",
           (SELECT count(*)::int FROM payments WHERE status = 'refund_due') AS "refundDue"`);
  return row!;
}

/**
 * Per-destination analytics: bookings, revenue, occupancy over the next 30 nights, average stay and booking lead time.
 * Occupancy = booked room-nights / room-nights on sale.
 */
export async function destinationAnalytics() {
  return q(`
    WITH occ AS (
      SELECT p.city, sum(i.booked)::int AS booked, sum(i.total)::int AS total
        FROM inventory i JOIN room_types rt ON rt.id = i.room_type_id JOIN properties p ON p.id = rt.property_id
       WHERE i.night >= current_date AND i.night < current_date + 30 GROUP BY p.city
    ), res AS (
      SELECT p.city,
             count(*) FILTER (WHERE r.status = 'confirmed')::int AS bookings,
             count(*) FILTER (WHERE r.status <> 'confirmed')::int AS cancellations,
             coalesce(sum(CASE WHEN r.status = 'confirmed' THEN r.total_cents ELSE r.cancel_fee_cents END), 0)::int AS "revenueCents",
             round(avg(r.check_out - r.check_in), 1)::float AS "avgNights",
             round(avg(r.check_in - r.created_at::date), 1)::float AS "avgLeadDays"
        FROM reservations r JOIN properties p ON p.id = r.property_id GROUP BY p.city
    )
    SELECT o.city, coalesce(r.bookings, 0) AS bookings, coalesce(r.cancellations, 0) AS cancellations, coalesce(r."revenueCents", 0) AS "revenueCents",
           r."avgNights", r."avgLeadDays", o.booked AS "bookedNights30", o.total AS "roomNights30",
           CASE WHEN o.total > 0 THEN round(100.0 * o.booked / o.total, 1)::float ELSE 0 END AS "occupancyPct30"
      FROM occ o LEFT JOIN res r ON r.city = o.city ORDER BY o.city`);
}

export async function notificationLog(limit = 100) {
  return q(`SELECT id::text, to_email AS "to", subject, body, status, created_at AS "createdAt" FROM notifications ORDER BY created_at DESC, id DESC LIMIT $1`, [limit]);
}

/**
 * Reconciliation: compare inventory counters with the holds and bookings that should produce them, and payments with
 * bookings. With fix=true, counters are rebuilt from the source rows and stuck payments are closed.
 */
export async function reconcile(actor: string, fix: boolean) {
  return tx(async (c) => {
    await expireHolds(c);
    const drift = await q<{ roomTypeId: string; night: string; held: number; booked: number; expectedHeld: number; expectedBooked: number }>(`
      WITH h AS (
        SELECT room_type_id, g::date AS night, count(*)::int AS n FROM holds, generate_series(check_in, check_out - 1, interval '1 day') g
         WHERE status = 'active' GROUP BY 1, 2
      ), b AS (
        SELECT room_type_id, g::date AS night, count(*)::int AS n FROM reservations, generate_series(check_in, check_out - 1, interval '1 day') g
         WHERE status = 'confirmed' GROUP BY 1, 2
      )
      SELECT i.room_type_id AS "roomTypeId", to_char(i.night, 'YYYY-MM-DD') AS night, i.held, i.booked,
             coalesce(h.n, 0) AS "expectedHeld", coalesce(b.n, 0) AS "expectedBooked"
        FROM inventory i
        LEFT JOIN h ON h.room_type_id = i.room_type_id AND h.night = i.night
        LEFT JOIN b ON b.room_type_id = i.room_type_id AND b.night = i.night
       WHERE i.held <> coalesce(h.n, 0) OR i.booked <> coalesce(b.n, 0)
       ORDER BY 1, 2 FOR UPDATE OF i`, [], c);
    const stuck = await q<{ id: string; providerRef: string; holdId: string; holdStatus: string }>(`
      SELECT p.id, p.provider_ref AS "providerRef", p.hold_id AS "holdId", h.status AS "holdStatus"
        FROM payments p JOIN holds h ON h.id = p.hold_id
       WHERE p.status = 'pending' AND p.created_at < now() - interval '15 minutes' FOR UPDATE OF p`, [], c);
    const refundDue = await q<{ id: string; providerRef: string; amountCents: number; failure: string }>(
      `SELECT id, provider_ref AS "providerRef", amount_cents AS "amountCents", failure FROM payments WHERE status = 'refund_due' ORDER BY created_at`, [], c);
    const paidNoBooking = await q<{ id: string; providerRef: string }>(`
      SELECT p.id, p.provider_ref AS "providerRef" FROM payments p
       WHERE p.status = 'succeeded' AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.payment_ref = p.provider_ref)`, [], c);

    if (fix) {
      for (const d of drift) {
        // Correct overbooked drift can't be fixed by lowering counters past total; raise total if needed so the constraint holds.
        await c.query(
          "UPDATE inventory SET held = $3::int, booked = $4::int, total = greatest(total, $3::int + $4::int) WHERE room_type_id = $1 AND night = $2",
          [d.roomTypeId, d.night, d.expectedHeld, d.expectedBooked]);
      }
      for (const p of stuck) await c.query("UPDATE payments SET status = 'failed', failure = 'no_provider_answer', updated_at = now() WHERE id = $1", [p.id]);
      for (const p of refundDue) await c.query("UPDATE payments SET status = 'refunded', updated_at = now() WHERE id = $1", [p.id]);
      await audit(c, "system", "reconcile", "fixed", actor, { drift: drift.length, stuck: stuck.length, refunded: refundDue.length });
    }
    return { fixed: fix, inventoryDrift: drift, stuckPayments: stuck, refundDue, paidWithoutBooking: paidNoBooking };
  });
}
