import type { PaseoApi } from "./paseo-api";
import { SESSION_STATUS, type SessionInfo } from "../shared/contracts";
import { QUEUE_REASON, QUEUE_STATE, type QueueEntry } from "../shared/queue";
import type { TaskSummarizer } from "./task-summary";
import {
  MESSAGE_PREVIEW_CHARS,
  FIRST_MESSAGE_CHARS,
  clip,
  findLinks,
  findTaskSummary,
  stripMarkdown,
  type ConversationMessage,
} from "../shared/session-info";

/** Recent history read per request. Links and the task line live near the end. */
const TAIL_LIMIT = 400;
/** The opening of the conversation, for the first message. */
const HEAD_LIMIT = 10;
/** Answers for the same agent within this window come from cache. */
const CACHE_MS = 4000;

interface TimelineRow {
  item: { type?: string; text?: unknown };
  timestamp: string | null;
}

/** Timeline pages carry rows as `{ item, timestamp }` or bare items, depending on the host version. */
function rowsOf(payload: unknown): TimelineRow[] {
  const record = payload as { entries?: unknown; items?: unknown } | null;
  const list = Array.isArray(record?.entries) ? record.entries : Array.isArray(record?.items) ? record.items : [];
  return list.map((raw: unknown) => {
    const row = raw as { item?: unknown; timestamp?: unknown; createdAt?: unknown };
    const item = (row.item && typeof row.item === "object" ? row.item : raw) as TimelineRow["item"];
    const time = typeof row.timestamp === "string" ? row.timestamp : typeof row.createdAt === "string" ? row.createdAt : null;
    return { item, timestamp: time };
  });
}

function messagesOf(rows: readonly TimelineRow[]): (ConversationMessage & { timestamp: string | null })[] {
  const out: (ConversationMessage & { timestamp: string | null })[] = [];
  for (const { item, timestamp } of rows) {
    if (typeof item.text !== "string" || !item.text.trim()) continue;
    if (item.type === "user_message") out.push({ role: "user", text: item.text, timestamp });
    else if (item.type === "assistant_message") {
      // Streaming splits an answer into chunks; join consecutive ones.
      const last = out[out.length - 1];
      if (last?.role === "assistant") last.text += item.text;
      else out.push({ role: "assistant", text: item.text, timestamp });
    }
  }
  return out;
}

function statusOf(entry: QueueEntry | null): Pick<SessionInfo, "status" | "since"> {
  if (!entry) return { status: SESSION_STATUS.unknown, since: null };
  if (entry.waiting) return { status: SESSION_STATUS.waiting, since: entry.movedAt };
  if (entry.state === QUEUE_STATE.removed) return { status: SESSION_STATUS.sleeping, since: entry.movedAt };
  if (entry.running) return { status: SESSION_STATUS.running, since: entry.movedAt };
  if (entry.later) return { status: SESSION_STATUS.later, since: entry.movedAt };
  return { status: entry.reason === QUEUE_REASON.failed ? SESSION_STATUS.failed : SESSION_STATUS.done, since: entry.finishedAt };
}

export type Conversation = Omit<SessionInfo, "status" | "since" | "summary" | "goal" | "summarySource" | "summaryPending"> & {
  fallbackSummary: string | null;
  fallbackSource: "agent" | "firstMessage" | null;
  messages: ConversationMessage[];
};

export class SessionInfoReader {
  private readonly cache = new Map<string, { at: number; value: Promise<Conversation> }>();

  constructor(
    private readonly summarizer: TaskSummarizer,
    private readonly log: (...args: unknown[]) => void,
  ) {}

  /** Called with every conversation read, so the search index stays current for sessions you open. */
  onConversation: ((agentId: string, conversation: Conversation) => void) | null = null;

  /** The session's recent conversation, read at most once per few seconds. */
  conversation(paseo: PaseoApi, agentId: string): Promise<Conversation> {
    const now = Date.now();
    let cached = this.cache.get(agentId);
    if (!cached || now - cached.at > CACHE_MS) {
      cached = { at: now, value: this.load(paseo, agentId) };
      this.cache.set(agentId, cached);
      cached.value.then((value) => this.onConversation?.(agentId, value)).catch(() => this.cache.delete(agentId));
    }
    return cached.value;
  }

  async read(paseo: PaseoApi, agentId: string, entry: QueueEntry | null, summarize: boolean): Promise<SessionInfo> {
    const { messages, fallbackSummary, fallbackSource, ...rest } = await this.conversation(paseo, agentId);
    const llm = summarize ? await this.summarizer.get(agentId, messages) : { summary: null, pending: false, changed: false };
    return {
      ...rest,
      summary: llm.summary?.now ?? fallbackSummary,
      goal: llm.summary?.goal ?? null,
      summarySource: llm.summary ? "llm" : fallbackSource,
      summaryPending: llm.pending || llm.changed,
      ...statusOf(entry),
    };
  }

  forget(agentId: string): void {
    this.cache.delete(agentId);
  }

  private async load(paseo: PaseoApi, agentId: string): Promise<Conversation> {
    const timeline = paseo.agents.ref(agentId).timeline;
    const tail = await timeline.refetch({ direction: "tail", limit: TAIL_LIMIT });
    const tailRows = rowsOf(tail);
    // The opening of a long conversation: read forward from the first row of this epoch.
    const epoch = (tail as { epoch?: unknown }).epoch;
    const head =
      typeof epoch === "string"
        ? await timeline.refetch({ direction: "after", cursor: { epoch, seq: 0 }, limit: HEAD_LIMIT }).catch((error: unknown) => {
            this.log("could not read the opening of", agentId, error);
            return null;
          })
        : null;
    const recent = messagesOf(tailRows);
    const opening = messagesOf(rowsOf(head));
    const { issues, threads } = findLinks(recent);
    const agentSummary = findTaskSummary(recent);
    const firstUser = opening.find((message) => message.role === "user") ?? recent.find((message) => message.role === "user");
    const lastUser = [...recent].reverse().find((message) => message.role === "user");
    return {
      found: recent.length > 0,
      issues,
      threads,
      fallbackSummary: agentSummary ?? (firstUser ? clip(stripMarkdown(firstUser.text), FIRST_MESSAGE_CHARS) : null),
      fallbackSource: agentSummary ? "agent" : firstUser ? "firstMessage" : null,
      messages: opening.length && recent.length && opening[0].text !== recent[0].text ? [...opening.slice(0, 1), ...recent] : recent,
      lastMessage: lastUser ? { text: clip(lastUser.text, MESSAGE_PREVIEW_CHARS), at: lastUser.timestamp } : null,
    };
  }
}
