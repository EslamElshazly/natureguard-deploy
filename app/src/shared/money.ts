// Money is always an integer number of kuruş (1 TRY = 100 kuruş).
export const CURRENCY = "TRY";

/** Splits a total across people, rounding each share up so the sum never falls short. */
export function shareRoundedUp(totalKurus: number, people: number): number | null {
  if (people <= 0) return null;
  return Math.ceil(totalKurus / people);
}
