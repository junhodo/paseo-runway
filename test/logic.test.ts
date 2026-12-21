import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_LABEL_FILTER,
  UNLABELLED,
  cycleLabel,
  labelMode,
  matchesLabelFilter,
} from "../shared/label-filter.ts";
import {
  QUEUE_METADATA_KEY,
  backOrder,
  compareEntries,
  finishedEntry,
  isVisibleIn,
  isLaterDue,
  laterEntry,
  readQueueEntry,
  implicitEntry,
  removedEntry,
  restoredEntry,
  runningEntry,
  sentBackEntry,
  stoppedEntry,
  topOrder,
} from "../shared/queue.ts";

test("no filter shows everything", () => {
  assert.equal(matchesLabelFilter([], EMPTY_LABEL_FILTER), true);
  assert.equal(matchesLabelFilter(["idle"], EMPTY_LABEL_FILTER), true);
});

test("exclude hides any workspace carrying the label", () => {
  const filter = { include: [], exclude: ["idle"] };
  assert.equal(matchesLabelFilter(["idle"], filter), false);
  assert.equal(matchesLabelFilter(["docs", "idle"], filter), false);
  assert.equal(matchesLabelFilter(["docs"], filter), true);
  assert.equal(matchesLabelFilter([], filter), true);
});

test("exclude wins over include", () => {
  const filter = { include: ["docs"], exclude: ["idle"] };
  assert.equal(matchesLabelFilter(["docs", "idle"], filter), false);
  assert.equal(matchesLabelFilter(["docs"], filter), true);
  assert.equal(matchesLabelFilter(["fsd"], filter), false);
});

test("unlabelled pseudo label works in both lists", () => {
  assert.equal(matchesLabelFilter([], { include: [], exclude: [UNLABELLED] }), false);
  assert.equal(matchesLabelFilter(["docs"], { include: [], exclude: [UNLABELLED] }), true);
  assert.equal(matchesLabelFilter([], { include: [UNLABELLED], exclude: [] }), true);
});

test("labels compare case-insensitively", () => {
  assert.equal(matchesLabelFilter(["FSD"], { include: [], exclude: ["fsd"] }), false);
});

test("chip cycles off → include → exclude → off", () => {
  const a = cycleLabel(EMPTY_LABEL_FILTER, "FSD");
  assert.equal(labelMode(a, "FSD"), "include");
  const b = cycleLabel(a, "FSD");
  assert.equal(labelMode(b, "fsd"), "exclude");
  const c = cycleLabel(b, "FSD");
  assert.deepEqual(c, EMPTY_LABEL_FILTER);
});

const T0 = new Date("2026-12-16T00:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const sortQueue = (entries: ReturnType<typeof finishedEntry>[]) => [...entries].sort((a, b) => compareEntries("queue", a, b));

test("queue entries round-trip through metadata and reject junk", () => {
  const entry = finishedEntry("completed", 5, T0);
  assert.deepEqual(readQueueEntry({ [QUEUE_METADATA_KEY]: entry }), entry);
  assert.equal(readQueueEntry({ [QUEUE_METADATA_KEY]: { state: "nope" } }), null);
  assert.equal(readQueueEntry({}), null);
  assert.equal(readQueueEntry(null), null);
});

test("older states map to queue/removed and order falls back to queuedAt", () => {
  const iso = T0.toISOString();
  const hold = readQueueEntry({ [QUEUE_METADATA_KEY]: { state: "hold", reason: "completed", finishedAt: iso, movedAt: iso } });
  assert.equal(hold?.state, "queue");
  assert.equal(hold?.order, T0.getTime());
  const done = readQueueEntry({ [QUEUE_METADATA_KEY]: { state: "done", reason: "failed", finishedAt: iso, queuedAt: at(3).toISOString(), movedAt: iso } });
  assert.equal(done?.state, "removed");
  assert.equal(done?.order, at(3).getTime());
});

test("a finished turn goes to the top, a started turn to the very back", () => {
  const a = finishedEntry("completed", 10, T0);
  const b = finishedEntry("completed", 11, T0);
  const running = runningEntry(a, backOrder([a, b], T0), at(1));
  const fresh = finishedEntry("completed", topOrder([running, b], at(2)), at(2));
  const ordered = sortQueue([running, b, fresh]);
  assert.deepEqual(ordered, [fresh, b, running]);
});

test("running sessions stay below finished ones even after send-to-back", () => {
  const running = runningEntry(null, 100, T0);
  const finished = finishedEntry("completed", 50, T0);
  const sentBack = sentBackEntry(finished, backOrder([running, finished], T0), at(1));
  assert.ok(sentBack.order > running.order);
  assert.deepEqual(sortQueue([sentBack, running]), [sentBack, running]);
});

test("send to back puts a session behind other finished sessions", () => {
  const a = finishedEntry("completed", 1, T0);
  const b = finishedEntry("completed", 2, T0);
  const back = sentBackEntry(a, backOrder([a, b], T0), T0);
  assert.deepEqual(sortQueue([back, b]), [b, back]);
});

test("removed sessions leave the queue, restore puts them on top, a new turn brings them back", () => {
  const a = finishedEntry("completed", 5, T0);
  const removed = removedEntry(a, at(1));
  assert.equal(isVisibleIn(removed, "queue"), false);
  assert.equal(isVisibleIn(removed, "removed"), true);
  const b = finishedEntry("completed", 3, T0);
  const restored = restoredEntry(removed, topOrder([removed, b], at(2)), at(2));
  assert.deepEqual(sortQueue([b, restored]), [restored, b]);
  const replied = runningEntry(removed, 99, at(3));
  assert.equal(replied.state, "queue");
  assert.equal(replied.running, true);
});

test("a canceled turn stops running without moving", () => {
  const running = runningEntry(null, 7, T0);
  const stopped = stoppedEntry(running, at(1));
  assert.equal(stopped.running, false);
  assert.equal(stopped.order, 7);
});

test("top and back orders on an empty queue use the clock", () => {
  assert.equal(topOrder([], T0), T0.getTime());
  assert.equal(backOrder([], T0), T0.getTime());
});

test("sessions without an entry: running and unread go to the queue, the rest sleep", () => {
  const iso = T0.toISOString();
  const running = implicitEntry({ status: "running", lastActivityAt: iso }, T0);
  assert.equal(running.state, "queue");
  assert.equal(running.running, true);
  const unread = implicitEntry({ status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: iso }, T0);
  assert.equal(unread.state, "queue");
  assert.equal(unread.running, false);
  const failed = implicitEntry({ status: "error", requiresAttention: true, attentionReason: "error", lastActivityAt: iso }, T0);
  assert.equal(failed.reason, "failed");
  const seen = implicitEntry({ status: "idle", requiresAttention: false, lastActivityAt: iso }, T0);
  assert.equal(seen.state, "removed");
  assert.equal(seen.movedAt, iso);
});

test("implicit queue entries sort behind stored ones, and a fresh finish still goes on top", () => {
  const stored = finishedEntry("completed", T0.getTime(), T0);
  const implicit = implicitEntry({ status: "idle", requiresAttention: true, attentionReason: "finished", lastActivityAt: at(-60).toISOString() }, T0);
  assert.deepEqual(sortQueue([implicit, stored]), [stored, implicit]);
  const fresh = finishedEntry("completed", topOrder([stored, implicit], at(1)), at(1));
  assert.deepEqual(sortQueue([implicit, stored, fresh]), [fresh, stored, implicit]);
  assert.ok(backOrder([stored, implicit], T0) < Number.MAX_SAFE_INTEGER);
});

test("a session waiting for an answer sits above finished and running ones", () => {
  const finished = finishedEntry("completed", 1, T0);
  const running = runningEntry(null, 2, T0);
  const waiting = { ...runningEntry(null, 3, T0), running: false, waiting: true };
  assert.deepEqual(sortQueue([running, finished, waiting]), [waiting, finished, running]);
});

test("open questions place an untouched session in the queue as waiting", () => {
  const entry = implicitEntry({ status: "running", pendingPermissions: [{}], lastActivityAt: T0.toISOString() }, T0);
  assert.equal(entry.state, "queue");
  assert.equal(entry.waiting, true);
  assert.equal(entry.running, false);
});

test("Later pins a session below running ones, stays Later when sent back, and clears on restore or reply", () => {
  const a = finishedEntry("completed", 1, T0);
  const b = finishedEntry("completed", 2, T0);
  const running = runningEntry(null, 3, T0);
  const later = laterEntry(a, backOrder([a, b, running], at(1)), at(1));
  assert.equal(later.later, true);
  assert.equal(isVisibleIn(later, "queue"), true);
  assert.deepEqual(sortQueue([later, running, b]), [b, running, later]);
  // Even a smaller order cannot lift it out of the bottom band.
  assert.deepEqual(sortQueue([{ ...later, order: -10 }, b]), [b, { ...later, order: -10 }]);
  assert.equal(sentBackEntry(later, 99, at(2)).later, true);
  assert.equal(restoredEntry(later, 0, at(2)).later, false);
  assert.equal(runningEntry(later, 99, at(2)).later, false);
  assert.equal(removedEntry(later, at(2)).later, false);
});

test("Later survives a metadata round trip; old entries read as not Later", () => {
  const later = laterEntry(finishedEntry("completed", 1, T0), 2, T0);
  assert.equal(later.laterUntil, null);
  assert.equal(readQueueEntry({ [QUEUE_METADATA_KEY]: later })?.later, true);
  const { later: _drop, ...old } = finishedEntry("completed", 1, T0);
  assert.equal(readQueueEntry({ [QUEUE_METADATA_KEY]: old })?.later, false);
});

test("a Later session with days comes back only once its date has passed", () => {
  const entry = laterEntry(finishedEntry("completed", 1, T0), 2, T0, new Date(T0.getTime() + 3 * 24 * 60 * 60 * 1000));
  assert.equal(entry.later, true);
  assert.equal(entry.laterUntil, new Date(T0.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString());
  assert.equal(isLaterDue(entry, at(3 * 24 * 60 - 1)), false);
  assert.equal(isLaterDue(entry, at(3 * 24 * 60)), true);
  assert.equal(isLaterDue(laterEntry(finishedEntry("completed", 1, T0), 2, T0), at(10 * 24 * 60)), false);
});
