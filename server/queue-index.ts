import type { PaseoApi } from "./paseo-api";
import type { QueueItem } from "../shared/contracts";
import {
  QUEUE_METADATA_KEY,
  QUEUE_REASON,
  QUEUE_STATE,
  backOrder,
  implicitEntry,
  readQueueEntry,
  topOrder,
  type QueueEntry,
  type QueueReason,
} from "../shared/queue";

const LOG_PREFIX = "[runway]";
const PAGE_LIMIT = 200;
const MAX_PAGES = 50;
/** Labels that point a session at the session that started it: Paseo sub-agents and hq-mode workers. */
const PARENT_LABELS = ["paseo.parent-agent-id", "hq.hq-agent"] as const;

/** The fields this index reads from a daemon agent snapshot or a hook payload. */
export interface AgentLike {
  id: string;
  workspaceId?: string | null;
  title?: string | null;
  parentAgentId?: string | null;
  labels?: Record<string, string> | null;
  metadata?: Record<string, unknown> | null;
  background?: boolean | null;
  archivedAt?: string | null;
  status?: string | null;
  requiresAttention?: boolean | null;
  attentionReason?: string | null;
  lastActivityAt?: string | null;
  updatedAt?: string | null;
  pendingPermissions?: readonly unknown[] | null;
}

export interface QueueSnapshot {
  items: QueueItem[];
}

/** What is known about a session right now, apart from its stored queue entry. */
export interface Facts {
  /** Its own turn is in progress. */
  ownTurn: boolean;
  /** It is waiting for an answer to a question or permission. */
  waiting: boolean;
  /** Sessions this one was started by. */
  parents: string[];
  /** How its last turn ended. */
  lastReason: QueueReason;
}

interface Effective {
  busy: boolean;
  waiting: boolean;
}

/**
 * A Paseo sub-agent: hidden from the queue unless "Show sub-agents" is on. hq-mode work sessions
 * clear Paseo's parent so you can talk to them, and stay visible; their hq.hq-agent label only
 * counts toward the HQ being busy.
 */
function isSubAgent(agent: AgentLike): boolean {
  return !!agent.parentAgentId || !!agent.labels?.["paseo.parent-agent-id"];
}

function parentsOf(agent: AgentLike): string[] {
  const ids = [agent.parentAgentId, ...PARENT_LABELS.map((label) => agent.labels?.[label])];
  return [...new Set(ids.filter((id): id is string => !!id && id !== agent.id))];
}

function factsFrom(agent: AgentLike, previous?: Facts): Facts {
  const parents = parentsOf(agent);
  return {
    ownTurn: agent.status === "running",
    waiting: (agent.pendingPermissions?.length ?? 0) > 0,
    parents: parents.length > 0 ? parents : previous?.parents ?? [],
    lastReason: previous?.lastReason ?? (agent.attentionReason === "error" ? QUEUE_REASON.failed : QUEUE_REASON.completed),
  };
}

function toItem(agent: { id: string; workspaceId?: string | null; title?: string | null }, isSubAgent: boolean, entry: QueueEntry): QueueItem {
  return { agentId: agent.id, workspaceId: agent.workspaceId ?? null, title: agent.title ?? null, isSubAgent, entry: { ...entry } };
}

/**
 * Every live session on the host, each in the queue or asleep, with its real state:
 *   waiting  — it asked you something (its own question or permission request);
 *   busy     — its own turn, or a busy (or waiting) sub-agent or hq-mode worker;
 *   finished — none of the above.
 * Changes between these move the session: waiting → top, busy → back, finished → top.
 */
export class QueueIndex {
  private readonly items = new Map<string, QueueItem>();
  private readonly facts = new Map<string, Facts>();
  private effective = new Map<string, Effective>();
  private readonly listeners = new Set<(snapshot: QueueSnapshot) => void>();
  private syncing: Promise<void> | null = null;
  /** Writes made while a sync runs; replayed over its result so the sync cannot undo them. */
  private readonly writesDuringSync = new Map<string, QueueItem | null>();
  private synced = false;
  private settling: Promise<void> = Promise.resolve();

  snapshot(): QueueSnapshot {
    return {
      items: [...this.items.values()].map((item) => {
        const state = this.effective.get(item.agentId);
        if (!state) return item;
        return { ...item, entry: { ...item.entry, running: state.busy && !state.waiting, waiting: state.waiting } };
      }),
    };
  }

  get hasSynced(): boolean {
    return this.synced;
  }

  subscribe(listener: (snapshot: QueueSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  /** Reads every live agent from the daemon. Concurrent calls share one run. */
  sync(paseo: PaseoApi): Promise<void> {
    this.syncing ??= this.runSync(paseo).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async runSync(paseo: PaseoApi): Promise<void> {
    const items = new Map<string, QueueItem>();
    const facts = new Map<string, Facts>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      // The same query as `paseo ls`. created_at never changes, so sessions cannot move between pages.
      const result = await paseo.agents.list({
        scope: "active",
        sort: [{ key: "created_at", direction: "desc" }],
        page: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
      });
      for (const raw of result.entries as unknown[]) {
        const agent = ((raw as { agent?: AgentLike }).agent ?? raw) as AgentLike;
        if (!agent?.id || agent.archivedAt || agent.background) continue;
        facts.set(agent.id, factsFrom(agent, this.facts.get(agent.id)));
        items.set(agent.id, toItem(agent, isSubAgent(agent), readQueueEntry(agent.metadata) ?? implicitEntry(agent)));
      }
      const info = result.pageInfo as { hasMore?: boolean; nextCursor?: string | null } | undefined;
      if (!info?.hasMore || !info.nextCursor) break;
      cursor = info.nextCursor;
    }
    for (const [id, item] of this.writesDuringSync) {
      if (item) items.set(id, item);
      else items.delete(id);
    }
    this.writesDuringSync.clear();
    this.items.clear();
    for (const [id, item] of items) this.items.set(id, item);
    this.facts.clear();
    for (const [id, fact] of facts) this.facts.set(id, fact);
    const first = !this.synced;
    this.synced = true;
    if (first) {
      // Nothing to compare against yet: take the current states as they are.
      this.effective = this.computeEffective();
      this.emit();
    } else {
      await this.settle(paseo);
    }
  }

  /** Recomputes states, for changes outside one session (a worker archived). */
  recheck(paseo: PaseoApi): Promise<void> {
    return this.settle(paseo);
  }

  /** Updates what is known about one session, then moves whatever changed state. */
  async update(paseo: PaseoApi, agentId: string, change: (facts: Facts) => Partial<Facts>): Promise<void> {
    const current = this.facts.get(agentId);
    if (!current) return;
    this.facts.set(agentId, { ...current, ...change(current) });
    await this.settle(paseo);
  }

  /** Refreshes one session's facts from the daemon: labels and open questions. */
  async refresh(paseo: PaseoApi, agentId: string, keepTurn: boolean): Promise<void> {
    const handle = paseo.agents.ref(agentId);
    await handle.refresh();
    const agent = handle.current() as AgentLike | null;
    if (!agent) return;
    const current = this.facts.get(agentId);
    const fresh = factsFrom(agent, current);
    // The hook knows best whether its own turn is running; the snapshot can lag a turn that just ended.
    this.facts.set(agentId, keepTurn && current ? { ...fresh, ownTurn: current.ownTurn } : fresh);
    const item = this.items.get(agentId);
    if (item && isSubAgent(agent) && !item.isSubAgent) this.items.set(agentId, { ...item, isSubAgent: true });
    await this.settle(paseo);
  }

  private computeEffective(): Map<string, Effective> {
    const children = new Map<string, string[]>();
    for (const [id, fact] of this.facts) {
      for (const parent of fact.parents) children.set(parent, [...(children.get(parent) ?? []), id]);
    }
    const busy = new Map<string, boolean>();
    const visiting = new Set<string>();
    const isBusy = (id: string): boolean => {
      const known = busy.get(id);
      if (known !== undefined) return known;
      if (visiting.has(id)) return false;
      visiting.add(id);
      const fact = this.facts.get(id);
      const result =
        !!fact &&
        // Background work is not counted: a review page or dev server left running is the
        // session waiting for you, and hq-mode's own monitors are covered by its busy workers.
        (fact.ownTurn || (children.get(id) ?? []).some((child) => isBusy(child) || !!this.facts.get(child)?.waiting));
      visiting.delete(id);
      busy.set(id, result);
      return result;
    };
    const effective = new Map<string, Effective>();
    for (const [id, fact] of this.facts) effective.set(id, { busy: isBusy(id), waiting: fact.waiting });
    return effective;
  }

  /** Recomputes real states and moves sessions whose state changed. Runs one at a time. */
  private settle(paseo: PaseoApi): Promise<void> {
    this.settling = this.settling.then(() => this.runSettle(paseo)).catch((error) => this.logError("settle failed:", error));
    return this.settling;
  }

  private async runSettle(paseo: PaseoApi): Promise<void> {
    const before = this.effective;
    const after = this.computeEffective();
    this.effective = after;
    for (const [id, now] of after) {
      const was = before.get(id);
      const item = this.items.get(id);
      const fact = this.facts.get(id);
      if (!was || !item || !fact) continue;
      const entry = item.entry;
      const at = new Date().toISOString();
      let next: QueueEntry | null = null;
      if (now.waiting && !was.waiting) {
        // It asked you something: to the top, even from Sleep or Later.
        next = { ...entry, state: QUEUE_STATE.queue, waiting: true, running: false, later: false, laterUntil: null, order: this.topOrder(), movedAt: at };
      } else if (!now.waiting && now.busy && (was.waiting || !was.busy)) {
        // Started, or answered and carrying on: to the back. Only its own turn brings it back from Sleep or Later.
        const state = fact.ownTurn ? QUEUE_STATE.queue : entry.state;
        const later = fact.ownTurn ? false : entry.later;
        next = { ...entry, state, later, laterUntil: later ? entry.laterUntil : null, waiting: false, running: true, order: this.backOrder(), movedAt: at };
      } else if (!now.waiting && !now.busy && (was.busy || was.waiting)) {
        // Finished, including the last of its workers: to the top (a Later session stays pinned at the bottom).
        next = { ...entry, waiting: false, running: false, reason: fact.lastReason, finishedAt: at, order: this.topOrder(), movedAt: at };
      }
      if (next) await this.write(paseo, item, next).catch((error) => this.logError(`could not move ${id}:`, error));
    }
    this.emit();
  }

  /** Stores the entry on the agent's metadata, then updates the index. */
  async write(paseo: PaseoApi, item: Pick<QueueItem, "agentId" | "workspaceId" | "title" | "isSubAgent">, entry: QueueEntry): Promise<void> {
    await paseo.agents.ref(item.agentId).setMetadata({ [QUEUE_METADATA_KEY]: { ...entry } });
    this.set(item.agentId, toItem({ id: item.agentId, workspaceId: item.workspaceId, title: item.title }, item.isSubAgent, entry));
  }

  /** A new session: listed right away and placed like an untouched one; its labels arrive with `refresh`. */
  add(agent: AgentLike): void {
    if (agent.background || this.items.has(agent.id)) return;
    this.facts.set(agent.id, factsFrom(agent));
    this.effective.set(agent.id, { busy: false, waiting: false });
    this.set(agent.id, toItem(agent, isSubAgent(agent), readQueueEntry(agent.metadata) ?? implicitEntry(agent)));
  }

  /** Keeps the title current from hook payloads. */
  rename(agentId: string, title: string | null | undefined): void {
    const item = this.items.get(agentId);
    if (item && title && item.title !== title) this.items.set(agentId, { ...item, title });
  }

  private set(agentId: string, item: QueueItem | null): void {
    if (item) this.items.set(agentId, item);
    else this.items.delete(agentId);
    if (this.syncing) this.writesDuringSync.set(agentId, item);
    this.emit();
  }

  /** Order values for the top and the back of the queue as it is now. */
  topOrder(): number {
    return topOrder([...this.items.values()].map((item) => item.entry));
  }

  backOrder(): number {
    return backOrder([...this.items.values()].map((item) => item.entry));
  }

  get(agentId: string): QueueItem | undefined {
    return this.items.get(agentId);
  }

  forget(agentId: string): void {
    this.facts.delete(agentId);
    this.effective.delete(agentId);
    if (this.items.has(agentId)) this.set(agentId, null);
  }

  logError(message: string, error: unknown): void {
    console.error(LOG_PREFIX, message, error);
  }
}
