/**
 * When a Later session comes back. Days, weeks, and dates land at RETURN_HOUR local time on their
 * day, so a session put off "for 1 day" in the evening is back at the start of tomorrow, not tomorrow
 * night. Minutes and hours count from now.
 */
export const RETURN_HOUR = 9;
export const MAX_LATER_DAYS = 365;
/** Quick choices in the Later prompt. */
export const LATER_PRESET_DAYS = [1, 3, 7] as const;

/** RETURN_HOUR on the day `days` after today, local time. */
export function laterDateInDays(days: number, now: Date = new Date()): Date {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, RETURN_HOUR);
  return date;
}

export type LaterInput =
  | { kind: "noDate" }
  /** `exact`: minutes or hours from now, shown as a time rather than a day. */
  | { kind: "date"; until: Date; exact?: boolean }
  | { kind: "error"; message: string };

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const FORMAT_HINT = "Type minutes (30m), hours (2h), days (5), weeks (2w), or a date (12/30).";

/**
 * What a typed Later date means:
 *   ""              → no date
 *   "30m"           → in 30 minutes
 *   "2h"            → in 2 hours
 *   "5"  / "5d"     → in 5 days
 *   "2w"            → in 2 weeks
 *   "12/30", "12-30" → that day this year (next year when it has passed)
 *   "2026-12-30"    → that day
 */
export function parseLaterInput(text: string, now: Date = new Date()): LaterInput {
  const value = text.trim().toLowerCase();
  if (!value) return { kind: "noDate" };

  const clock = value.match(/^(\d{1,4})\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)$/);
  if (clock) {
    const count = Number(clock[1]);
    const ms = clock[2].startsWith("h") ? count * HOUR_MS : count * MINUTE_MS;
    if (count < 1) return { kind: "error", message: "Pick at least 1 minute." };
    if (ms > MAX_LATER_DAYS * DAY_MS) return { kind: "error", message: `Pick at most ${MAX_LATER_DAYS} days.` };
    return { kind: "date", until: new Date(now.getTime() + ms), exact: true };
  }

  const relative = value.match(/^(\d{1,3})\s*(d|day|days|w|week|weeks)?$/);
  if (relative) {
    const count = Number(relative[1]);
    const days = relative[2]?.startsWith("w") ? count * 7 : count;
    if (days < 1) return { kind: "error", message: "Pick at least 1 day." };
    if (days > MAX_LATER_DAYS) return { kind: "error", message: `Pick at most ${MAX_LATER_DAYS} days.` };
    return { kind: "date", until: laterDateInDays(days, now) };
  }

  const full = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const short = value.match(/^(\d{1,2})[-/.](\d{1,2})$/);
  if (!full && !short) return { kind: "error", message: FORMAT_HINT };
  const month = Number((full ?? short)![full ? 2 : 1]) - 1;
  const day = Number((full ?? short)![full ? 3 : 2]);
  let year = full ? Number(full[1]) : now.getFullYear();
  let until = new Date(year, month, day, RETURN_HOUR);
  if (until.getMonth() !== month || until.getDate() !== day) return { kind: "error", message: "That date does not exist." };
  // "12/30" typed in January means this year; typed after Dec 30 it means next year.
  if (!full && until.getTime() <= now.getTime()) {
    year += 1;
    until = new Date(year, month, day, RETURN_HOUR);
  }
  if (until.getTime() <= now.getTime()) return { kind: "error", message: "Pick a day after today." };
  if (until.getTime() - now.getTime() > (MAX_LATER_DAYS + 1) * DAY_MS) {
    return { kind: "error", message: `Pick a day within ${MAX_LATER_DAYS} days.` };
  }
  return { kind: "date", until };
}

/** "Later", or "Later · 25m" / "Later · 3h" / "Later · 2d" when it comes back on its own. */
export function laterTag(until: string | null, now: Date = new Date()): string {
  if (!until) return "Later";
  const target = new Date(until);
  const left = target.getTime() - now.getTime();
  if (left < HOUR_MS) return `Later · ${Math.max(1, Math.ceil(left / MINUTE_MS))}m`;
  if (left < DAY_MS && target.getDate() === now.getDate()) return `Later · ${Math.ceil(left / HOUR_MS)}h`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const days = Math.round((startOfTarget - startOfToday) / DAY_MS);
  return `Later · ${Math.max(1, days)}d`;
}
