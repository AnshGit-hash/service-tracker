import { describe, expect, it } from "vitest";
import { addDays, dateInZone, lifecycle } from "@/lib/entitlements/lifecycle";

const CONFIG = { graceDays: 5, readOnlyDays: 30 };
/** Stored expiry: end of the day in IST (18:29:59.999Z). */
const endOfDayIst = (date: string) => new Date(`${date}T23:59:59.999+05:30`);
const istMoment = (date: string, time: string) => new Date(`${date}T${time}+05:30`);
const stateAt = (expiry: string, at: Date, config = CONFIG) => lifecycle(endOfDayIst(expiry), config, at).state;

describe("lifecycle", () => {
    it("has no expiry = always active, with no dates", () => {
        expect(lifecycle(undefined, CONFIG, new Date())).toEqual({ state: "active" });
        expect(lifecycle(null, CONFIG, new Date())).toEqual({ state: "active" });
    });

    it("is active through the whole expiry day in IST", () => {
        expect(stateAt("2026-12-05", istMoment("2026-12-05", "00:00:00"))).toBe("active");
        expect(stateAt("2026-12-05", istMoment("2026-12-05", "23:59:59"))).toBe("active");
        expect(stateAt("2026-12-05", istMoment("2026-12-06", "00:00:00"))).toBe("grace");
    });

    it("measures the expiry day in IST even when the stored instant is early morning IST", () => {
        // 2026-12-05 00:30 IST is 2026-12-04 19:00 UTC: the expiry day is still the 5th.
        const expiry = istMoment("2026-12-05", "00:30:00");
        expect(lifecycle(expiry, CONFIG, istMoment("2026-12-05", "20:00:00")).state).toBe("active");
        expect(lifecycle(expiry, CONFIG, istMoment("2026-12-06", "00:01:00")).state).toBe("grace");
    });

    it("matches the API.md example: expiry 2026-12-05 gives grace to 12-10 and read-only to 2027-01-09", () => {
        expect(lifecycle(endOfDayIst("2026-12-05"), CONFIG, istMoment("2026-12-07", "10:00:00"))).toEqual({
            state: "grace",
            expiresOn: "2026-12-05",
            graceEndsOn: "2026-12-10",
            readOnlyEndsOn: "2027-01-09",
        });
    });

    it("walks every boundary: grace ends after day D+5, read-only after D+35, then blocked", () => {
        expect(stateAt("2026-12-05", istMoment("2026-12-10", "23:59:59"))).toBe("grace");
        expect(stateAt("2026-12-05", istMoment("2026-12-11", "00:00:00"))).toBe("readOnly");
        expect(stateAt("2026-12-05", istMoment("2027-01-09", "23:59:59"))).toBe("readOnly");
        expect(stateAt("2026-12-05", istMoment("2027-01-10", "00:00:00"))).toBe("blocked");
    });

    it("handles month and year ends, including a leap year", () => {
        expect(lifecycle(endOfDayIst("2026-12-28"), CONFIG, istMoment("2027-01-02", "12:00:00"))).toMatchObject({
            state: "grace",
            graceEndsOn: "2027-01-02",
            readOnlyEndsOn: "2027-02-01",
        });
        expect(stateAt("2026-12-28", istMoment("2027-01-03", "00:00:00"))).toBe("readOnly");
        expect(lifecycle(endOfDayIst("2027-02-26"), CONFIG, istMoment("2027-02-27", "00:00:00"))).toMatchObject({ graceEndsOn: "2027-03-03" });
        expect(lifecycle(endOfDayIst("2028-02-26"), CONFIG, istMoment("2028-02-27", "00:00:00"))).toMatchObject({ graceEndsOn: "2028-03-02" });
        expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
        expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
        expect(addDays("2026-03-31", 30)).toBe("2026-04-30");
    });

    it("readOnlyDays = 0 keeps the old immediate block after grace; graceDays = 0 starts read-only the next day", () => {
        expect(stateAt("2026-12-05", istMoment("2026-12-11", "00:00:00"), { graceDays: 5, readOnlyDays: 0 })).toBe("blocked");
        expect(stateAt("2026-12-05", istMoment("2026-12-10", "12:00:00"), { graceDays: 5, readOnlyDays: 0 })).toBe("grace");
        expect(stateAt("2026-12-05", istMoment("2026-12-06", "00:00:00"), { graceDays: 0, readOnlyDays: 3 })).toBe("readOnly");
    });

    it("a renewal (future date) returns the firm to active", () => {
        expect(stateAt("2027-03-31", istMoment("2026-12-20", "09:00:00"))).toBe("active");
    });

    it("uses the given timezone", () => {
        const expiry = new Date("2026-12-05T10:00:00Z");
        // 2026-12-05 23:30 UTC is already the 6th in Kolkata but still the 5th in UTC.
        const at = new Date("2026-12-05T23:30:00Z");
        expect(lifecycle(expiry, CONFIG, at, "UTC").state).toBe("active");
        expect(lifecycle(expiry, CONFIG, at, "Asia/Kolkata").state).toBe("grace");
        expect(dateInZone(at, "Asia/Kolkata")).toBe("2026-12-06");
    });
});
