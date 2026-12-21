import assert from "node:assert/strict";
import { test } from "node:test";
import { laterTag, parseLaterInput } from "../shared/later-date.ts";

// Local time, like the app: Dec 21 2026, 22:00.
const NOW = new Date(2026, 11, 21, 22, 0);
const local = (y: number, m: number, d: number) => new Date(y, m - 1, d, 9).getTime();
const until = (text: string) => {
  const result = parseLaterInput(text, NOW);
  assert.equal(result.kind, "date", `${text}: ${JSON.stringify(result)}`);
  return result.kind === "date" ? result.until.getTime() : NaN;
};

test("empty means no date", () => {
  assert.deepEqual(parseLaterInput("  ", NOW), { kind: "noDate" });
});

test("days and weeks land at 9:00 on that day, even when set late at night", () => {
  assert.equal(until("1"), local(2026, 12, 22));
  assert.equal(until("5d"), local(2026, 12, 26));
  assert.equal(until("2w"), local(2027, 1, 4));
});

test("a month/day date is this year, or next year once it has passed", () => {
  assert.equal(until("12/30"), local(2026, 12, 30));
  assert.equal(until("1-5"), local(2027, 1, 5));
  assert.equal(until("12/21"), local(2027, 12, 21));
  assert.equal(until("2027-02-01"), local(2027, 2, 1));
});

test("minutes and hours count from now", () => {
  assert.equal(until("30m"), NOW.getTime() + 30 * 60_000);
  assert.equal(until("2h"), NOW.getTime() + 2 * 60 * 60_000);
  assert.equal(until("90 min"), NOW.getTime() + 90 * 60_000);
  const result = parseLaterInput("30m", NOW);
  assert.equal(result.kind === "date" && result.exact, true);
});

test("bad input explains itself", () => {
  for (const text of ["0", "0m", "400", "2/30", "2026-12-01", "soon"]) assert.equal(parseLaterInput(text, NOW).kind, "error", text);
});

test("the tag counts calendar days", () => {
  assert.equal(laterTag(null, NOW), "Later");
  assert.equal(laterTag(new Date(local(2026, 12, 22)).toISOString(), NOW), "Later · 1d");
  assert.equal(laterTag(new Date(NOW.getTime() + 25 * 60_000).toISOString(), NOW), "Later · 25m");
  assert.equal(laterTag(new Date(NOW.getTime() + 90 * 60_000).toISOString(), NOW), "Later · 2h");
  assert.equal(laterTag(new Date(NOW.getTime() - 60_000).toISOString(), NOW), "Later · 1m");
});
