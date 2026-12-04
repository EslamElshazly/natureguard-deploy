import { describe, expect, it } from "vitest";
import { ageOn, istanbulDate, istanbulDayRange } from "../../src/shared/time.js";
import { shareRoundedUp } from "../../src/shared/money.js";

describe("Istanbul calendar", () => {
  it("rolls over to the next day at 21:00 UTC", () => {
    expect(istanbulDate(new Date("2026-03-09T20:59:59Z"))).toBe("2026-03-09");
    expect(istanbulDate(new Date("2026-03-09T21:00:00Z"))).toBe("2026-03-10");
  });

  it("makes someone 18 on their eighteenth birthday in Istanbul", () => {
    expect(ageOn("2008-03-10", new Date("2026-03-09T20:59:59Z"))).toBe(17);
    expect(ageOn("2008-03-10", new Date("2026-03-09T21:00:00Z"))).toBe(18);
  });

  it("treats a 29 February birthday as reached on 1 March in a non-leap year", () => {
    expect(ageOn("2008-02-29", new Date("2026-02-28T12:00:00Z"))).toBe(17);
    expect(ageOn("2008-02-29", new Date("2026-03-01T12:00:00Z"))).toBe(18);
  });

  it("gives the UTC bounds of an Istanbul day", () => {
    const { start, end } = istanbulDayRange("2026-06-15");
    expect(start.toISOString()).toBe("2026-06-14T21:00:00.000Z");
    expect(end.toISOString()).toBe("2026-06-15T21:00:00.000Z");
  });
});

describe("shared cost estimates", () => {
  it("rounds each share up so the total is never short", () => {
    expect(shareRoundedUp(10_000, 3)).toBe(3_334);
    expect(shareRoundedUp(9_000, 3)).toBe(3_000);
  });

  it("returns null instead of zero when nobody has joined", () => {
    expect(shareRoundedUp(10_000, 0)).toBeNull();
  });
});
