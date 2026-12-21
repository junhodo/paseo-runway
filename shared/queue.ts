/**
 * Queue state lives on each agent's plugin metadata, so it survives restarts and every client sees
 * the same queue. The plugin server owns writes; clients ask it through RPC.
 *
 * Order rules:
 *   - A finished turn puts the session at the top of the queue.
 *   - A starting turn (you replied) moves the session to the very back, marked running.
 *   - "Send to back" moves a finished session behind every other finished one.
 *   - Running sessions always sit below finished ones.
 *   - A session waiting for your answer (a question or permission) sits above everything.
 *   - "Later" pins a session at the very bottom of the queue, with a Later tag, until you reply to it,
 *     it asks you something, or you move it. A Later with a date comes back to the top on that date.
 */
/** Named after the plugin's first working title; kept so existing queues carry over. */
export const QUEUE_METADATA_KEY = "homeQueue";

export const QUEUE_STATE = {
  queue: "queue",
  removed: "removed",
} as const;
export type QueueState = (typeof QUEUE_STATE)[keyof typeof QUEUE_STATE];

/** Older versions stored these states. */
const LEGACY_STATE: Readonly<Record<string, QueueState>> = {
  queue: QUEUE_STATE.queue,
  hold: QUEUE_STATE.queue,
  done: QUEUE_STATE.removed,
  removed: QUEUE_STATE.removed,
};

export const QUEUE_REASON = {
  completed: "completed",
  failed: "failed",
  imported: "imported",
} as const;
export type QueueReason = (typeof QUEUE_REASON)[keyof typeof QUEUE_REASON];
const QUEUE_REASONS: readonly string[] = Object.values(QUEUE_REASON);

export interface QueueEntry {
  state: QueueState;
  reason: QueueReason;
  /** When the session last finished a turn (or entered the queue). */
  finishedAt: string;
  /** Sort key inside the queue: smaller is nearer the top. */
  order: number;
  /** When the entry last changed. */
  movedAt: string;
  /** Busy: its own turn, its sub-agents, or its background work. Running entries sit below finished ones. */
  running: boolean;
  /** Waiting for your answer to a question or permission. Waiting entries sit above everything. */
  waiting: boolean;
  /** Pinned at the bottom of the queue: you must come back to it, just not now. */
  later: boolean;
  /** When a Later session returns to the top of the queue on its own. Null: it stays until you move it. */
  laterUntil: string | null;
}

/**
 * Sessions with no stored entry (untouched since the plugin was installed) sort behind every stored
 * one, by last activity. Orders stay well under Number.MAX_SAFE_INTEGER.
 */
const IMPLICIT_ORDER_OFFSET = 1e15;

export interface AgentStatusLike {
  status?: string | null;
  requiresAttention?: boolean | null;
  attentionReason?: string | null;
  lastActivityAt?: string | null;
  updatedAt?: string | null;
  /** Open questions or permission requests. */
  pendingPermissions?: readonly unknown[] | null;
}

/**
 * Where a session with no stored entry belongs, so every session shows in one of the two lists:
 *   running → back of the queue (running); finished and unread → back of the queue;
 *   anything else (already seen) → Sleep.
 */
export function implicitEntry(agent: AgentStatusLike, now: Date = new Date()): QueueEntry {
  const at = agent.lastActivityAt ?? agent.updatedAt ?? now.toISOString();
  const time = Date.parse(at) || now.getTime();
  const unread = !!agent.requiresAttention && (agent.attentionReason === "finished" || agent.attentionReason === "error");
  const waiting = (agent.pendingPermissions?.length ?? 0) > 0;
  const running = agent.status === "running" && !waiting;
  return {
    state: running || unread || waiting ? QUEUE_STATE.queue : QUEUE_STATE.removed,
    reason: agent.attentionReason === "error" ? QUEUE_REASON.failed : QUEUE_REASON.completed,
    finishedAt: at,
    order: IMPLICIT_ORDER_OFFSET + time,
    movedAt: at,
    running,
    waiting,
    later: false,
    laterUntil: null,
  };
}

type JsonRecord = Readonly<Record<string, unknown>>;

export function readQueueEntry(metadata: JsonRecord | null | undefined): QueueEntry | null {
  const raw = metadata?.[QUEUE_METADATA_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const state = typeof value.state === "string" ? LEGACY_STATE[value.state] : undefined;
  if (!state) return null;
  if (typeof value.reason !== "string" || !QUEUE_REASONS.includes(value.reason)) return null;
  if (typeof value.finishedAt !== "string" || typeof value.movedAt !== "string") return null;
  const legacyOrder = Date.parse(typeof value.queuedAt === "string" ? value.queuedAt : value.finishedAt);
  return {
    state,
    reason: value.reason as QueueReason,
    finishedAt: value.finishedAt,
    order: typeof value.order === "number" && Number.isFinite(value.order) ? value.order : legacyOrder,
    movedAt: value.movedAt,
    running: value.running === true,
    waiting: value.waiting === true,
    later: value.later === true,
    laterUntil: value.later === true && typeof value.laterUntil === "string" && Number.isFinite(Date.parse(value.laterUntil)) ? value.laterUntil : null,
  };
}

/** Order values for the top and the back of the queue, given the entries in it now. */
export function topOrder(entries: Iterable<QueueEntry>, now: Date = new Date()): number {
  let min = Infinity;
  for (const entry of entries) if (entry.state === QUEUE_STATE.queue && entry.order < min) min = entry.order;
  return Number.isFinite(min) ? min - 1 : now.getTime();
}

export function backOrder(entries: Iterable<QueueEntry>, now: Date = new Date()): number {
  let max = -Infinity;
  for (const entry of entries) if (entry.state === QUEUE_STATE.queue && entry.order > max) max = entry.order;
  return Math.max(now.getTime(), Number.isFinite(max) ? max + 1 : -Infinity);
}

export function finishedEntry(reason: QueueReason, order: number, now: Date = new Date()): QueueEntry {
  const at = now.toISOString();
  return { state: QUEUE_STATE.queue, reason, finishedAt: at, order, movedAt: at, running: false, waiting: false, later: false, laterUntil: null };
}

/** You replied: the session goes to the back, marked running, even if it was asleep or put off. */
export function runningEntry(previous: QueueEntry | null, order: number, now: Date = new Date()): QueueEntry {
  const at = now.toISOString();
  return {
    state: QUEUE_STATE.queue,
    reason: previous?.reason ?? QUEUE_REASON.completed,
    finishedAt: previous?.finishedAt ?? at,
    order,
    movedAt: at,
    running: true,
    waiting: false,
    later: false,
    laterUntil: null,
  };
}

/** A canceled turn: no longer running, stays where it is. */
export function stoppedEntry(entry: QueueEntry, now: Date = new Date()): QueueEntry {
  return { ...entry, running: false, movedAt: now.toISOString() };
}

/** Behind the others in its band. A Later session stays Later. */
export function sentBackEntry(entry: QueueEntry, order: number, now: Date = new Date()): QueueEntry {
  return { ...entry, state: QUEUE_STATE.queue, order, movedAt: now.toISOString() };
}

export function removedEntry(entry: QueueEntry, now: Date = new Date()): QueueEntry {
  return { ...entry, state: QUEUE_STATE.removed, later: false, laterUntil: null, movedAt: now.toISOString() };
}

/** Pinned at the bottom of the queue, newest last. With `until`, it comes back to the top then. */
export function laterEntry(entry: QueueEntry, order: number, now: Date = new Date(), until: Date | null = null): QueueEntry {
  return { ...entry, state: QUEUE_STATE.queue, later: true, laterUntil: until ? until.toISOString() : null, order, movedAt: now.toISOString() };
}

/** A Later session whose date has come: it goes back to the queue. */
export function isLaterDue(entry: QueueEntry, now: Date = new Date()): boolean {
  if (entry.state !== QUEUE_STATE.queue || !entry.later || !entry.laterUntil) return false;
  return Date.parse(entry.laterUntil) <= now.getTime();
}

/** Back from Sleep or Later: to the top, where you will see it. */
export function restoredEntry(entry: QueueEntry, order: number, now: Date = new Date()): QueueEntry {
  return { ...entry, state: QUEUE_STATE.queue, later: false, laterUntil: null, order, movedAt: now.toISOString() };
}

/** Every session shows in exactly one list: the queue or Sleep (stored as "removed"). */
export function isVisibleIn(entry: QueueEntry, state: QueueState): boolean {
  return entry.state === state;
}

/** Waiting for you, then finished, then running, then Later. */
function band(entry: QueueEntry): number {
  if (entry.waiting) return 0;
  if (entry.later) return 3;
  return entry.running ? 2 : 1;
}

/** Queue: waiting, finished, running, Later, each by order. Sleep: most recently put to sleep first. */
export function compareEntries(state: QueueState, a: QueueEntry, b: QueueEntry): number {
  if (state === QUEUE_STATE.removed) return Date.parse(b.movedAt) - Date.parse(a.movedAt);
  return band(a) - band(b) || a.order - b.order;
}
