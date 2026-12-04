// Istanbul calendar helpers. Turkey has used a fixed UTC+3 offset with no DST since 2016,
// but Intl is used so the code stays correct if that ever changes.
export const ISTANBUL_TZ = "Europe/Istanbul";

/** Returns the calendar date (YYYY-MM-DD) in Istanbul for the given instant. */
export function istanbulDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: ISTANBUL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Whole years between a birth date and the Istanbul calendar date of `at`.
 * Someone becomes 18 on their eighteenth birthday. A 29 February birthday
 * counts from 1 March in non-leap years.
 */
export function ageOn(birthDate: string, at: Date): number {
  const [by, bm, bd] = birthDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = istanbulDate(at).split("-").map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

export const MIN_PARTICIPANT_AGE = 18;

/** Hours between two instants, used for the 48-hour refund cutoff. */
export function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / 3_600_000;
}

export const REFUND_CUTOFF_HOURS = 48;

/** UTC bounds of one Istanbul calendar day. Turkey is fixed at UTC+3 (no DST since 2016). */
export function istanbulDayRange(day: string): { start: Date; end: Date } {
  const start = new Date(`${day}T00:00:00+03:00`);
  const end = new Date(start.getTime() + 24 * 3_600_000);
  return { start, end };
}
