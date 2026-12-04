import { describe, expect, it } from "vitest";
import { createEventBody } from "../../src/modules/events/events.schemas.js";
import { isProfileComplete, updateMyProfileBody } from "../../src/modules/profiles/profiles.schemas.js";

const base = {
  type: "hiking",
  title: "Morning hike",
  location: "Belgrad Forest",
  meetingPoint: "Bahçeköy",
  startsAt: "2030-01-01T05:00:00Z",
  endsAt: "2030-01-01T10:00:00Z",
  capacity: 30,
};

describe("event validation", () => {
  it("accepts a hiking event at the 30-person limit", () => {
    expect(createEventBody.safeParse(base).success).toBe(true);
  });

  it("rejects a camping event above 10 people", () => {
    const result = createEventBody.safeParse({ ...base, type: "camping", capacity: 11 });
    expect(result.success).toBe(false);
  });

  it("rejects an end before the start", () => {
    const result = createEventBody.safeParse({ ...base, endsAt: "2029-12-31T00:00:00Z" });
    expect(result.success).toBe(false);
  });

  it("rejects fractional money", () => {
    expect(createEventBody.safeParse({ ...base, feeKurus: 10.5 }).success).toBe(false);
  });

  it("rejects unknown fields such as organizerId", () => {
    expect(createEventBody.safeParse({ ...base, organizerId: "x" }).success).toBe(false);
  });
});

describe("profile validation", () => {
  it("normalises phone numbers", () => {
    const result = updateMyProfileBody.parse({ phone: "+90 (555) 111-22-33" });
    expect(result.phone).toBe("+905551112233");
  });

  it("rejects impossible dates", () => {
    expect(updateMyProfileBody.safeParse({ birthDate: "2001-02-30" }).success).toBe(false);
  });

  it("does not allow setting the role", () => {
    expect(updateMyProfileBody.safeParse({ role: "admin" }).success).toBe(false);
  });

  it("needs name, phone and birth date to be complete", () => {
    expect(isProfileComplete({ fullName: "Ayşe", phone: "+905551112233", birthDate: "1990-01-01" })).toBe(true);
    expect(isProfileComplete({ fullName: "Ayşe", phone: null, birthDate: "1990-01-01" })).toBe(false);
  });
});
