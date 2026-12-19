import type { Db } from "./db";

/**
 * Sandbox email: messages are written to the notifications table in the same transaction as the change that
 * caused them, so a booking and its confirmation email are stored together or not at all.
 */
export async function sendEmail(db: Db, to: string, subject: string, body: string, reservationId: string | null = null) {
  await db.query("INSERT INTO notifications (to_email, subject, body, reservation_id) VALUES ($1, $2, $3, $4)", [to, subject, body, reservationId]);
}

export const eur = (cents: number) => `€${(cents / 100).toFixed(2)}`;
