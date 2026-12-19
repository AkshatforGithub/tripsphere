/** Timezone helpers. Nights are property-local calendar dates; check-in is 15:00 local time. */
export const CHECK_IN_HOUR = 15;

/** Today's date at a property, as YYYY-MM-DD. */
export function localToday(tz: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Offset of `tz` from UTC in minutes at the given instant. */
function offsetMinutes(tz: string, at: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** The UTC instant of check-in (15:00 local) on `date` at a property in `tz`. */
export function checkInInstant(date: string, tz: string) {
  const guess = new Date(`${date}T${String(CHECK_IN_HOUR).padStart(2, "0")}:00:00Z`);
  const first = new Date(guess.getTime() - offsetMinutes(tz, guess) * 60000);
  return new Date(guess.getTime() - offsetMinutes(tz, first) * 60000);
}
