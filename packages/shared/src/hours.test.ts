import { describe, expect, it } from "vitest";
import { checkHours, clockTime, hoursLines, HOURS_MAX_EXCEPTIONS, type HoursValue } from "./hours";

const weekdays = { open: "08:30", close: "17:00" };
const week = { mon: weekdays, tue: weekdays, wed: weekdays, thu: weekdays, fri: weekdays, sat: { open: "09:00", close: "12:00" }, sun: null };

describe("checkHours", () => {
  it("keeps a week and puts special dates in date order", () => {
    const r = checkHours({
      week,
      exceptions: [
        { date: "2027-01-01", label: " New Year's Day " },
        { date: "2026-12-24", label: "Christmas Eve", open: "08:30", close: "12:00" },
      ],
    });
    expect(r).toEqual({
      hours: {
        week,
        exceptions: [
          { date: "2026-12-24", label: "Christmas Eve", open: "08:30", close: "12:00" },
          { date: "2027-01-01", label: "New Year's Day" },
        ],
      },
    });
  });

  it("drops anything it does not know", () => {
    const r = checkHours({ week: { ...week, mon: { open: "08:30", close: "17:00", note: "<b>x</b>" }, funday: weekdays }, exceptions: [{ date: "2026-12-25", extra: 1 }], html: "<script>" });
    expect(r).toEqual({ hours: { week, exceptions: [{ date: "2026-12-25" }] } });
  });

  it("is empty when every day is closed and nothing is dated", () => {
    expect(checkHours({ week: {}, exceptions: [] })).toEqual({ hours: null });
  });

  it("says what is wrong in plain words", () => {
    const problem = (raw: unknown) => (checkHours(raw) as { problem: string }).problem;
    expect(problem("9 to 5")).toBe("Set the opening hours.");
    expect(problem({ week: { mon: { open: "17:00", close: "08:30" } }, exceptions: [] })).toBe("On Monday the closing time must be after the opening time.");
    expect(problem({ week: { tue: { open: "8am", close: "17:00" } }, exceptions: [] })).toBe("Enter an opening and a closing time for Tuesday.");
    expect(problem({ week, exceptions: [{ date: "2026-02-30" }] })).toBe("Choose a date for each special date.");
    expect(problem({ week, exceptions: [{ date: "2026-12-25" }, { date: "2026-12-25" }] })).toBe("2026-12-25 is listed twice. Keep one.");
    expect(problem({ week, exceptions: [{ date: "2026-12-24", open: "08:30" }] })).toBe("Enter an opening and a closing time for 2026-12-24.");
    expect(problem({ week, exceptions: [{ date: "2026-12-24", label: "x".repeat(61) }] })).toBe("Keep each special date's name under 60 characters.");
    const many = Array.from({ length: HOURS_MAX_EXCEPTIONS + 1 }, (_, i) => ({ date: `2027-01-${String((i % 28) + 1).padStart(2, "0")}` }));
    expect(problem({ week, exceptions: many })).toContain("special dates");
  });
});

describe("hoursLines", () => {
  it("joins days in a row that keep the same hours", () => {
    expect(hoursLines({ week, exceptions: [] } as HoursValue).map((l) => `${l.days}: ${l.hours}`)).toEqual(["Monday to Friday: 8:30 am to 5 pm", "Saturday: 9 am to 12 pm", "Sunday: Closed"]);
  });

  it("says 'and' for two days", () => {
    const v: HoursValue = { week: { mon: weekdays, tue: weekdays, wed: weekdays, thu: weekdays, fri: weekdays, sat: null, sun: null }, exceptions: [] };
    expect(hoursLines(v).map((l) => `${l.days}: ${l.hours}`)).toEqual(["Monday to Friday: 8:30 am to 5 pm", "Saturday and Sunday: Closed"]);
  });
});

describe("clockTime", () => {
  it("writes a time the way people say it", () => {
    expect(["00:00", "08:05", "12:00", "12:30", "17:00", "23:59"].map(clockTime)).toEqual(["12 am", "8:05 am", "12 pm", "12:30 pm", "5 pm", "11:59 pm"]);
  });
});
