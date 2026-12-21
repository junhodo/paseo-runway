import type { PaseoApi } from "./paseo-api";
import type { SearchDoc } from "../shared/contracts";
import { MESSAGE_PREVIEW_CHARS, clip } from "../shared/session-info";
import type { QueueIndex } from "./queue-index";
import type { Conversation, SessionInfoReader } from "./session-info";
import type { TaskSummarizer } from "./task-summary";

/** A session's conversation is read for search at most this often. */
const RECRAWL_MS = 10 * 60 * 1000;
/** Sessions read per tick, so a host with many sessions fills the index gradually. */
const PER_TICK = 3;
/** Batches change notifications into one push. */
const PUSH_DELAY_MS = 500;

/**
 * Search documents for ⌘K: one per live, top-level session. Filled from conversations the panel
 * reads anyway, plus a slow background crawl. Uses stored Claude summaries but never asks for new
 * ones, so search costs no model calls.
 */
export class SessionSearch {
  private readonly docs = new Map<string, SearchDoc>();
  private readonly crawledAt = new Map<string, number>();
  private readonly listeners = new Set<(docs: SearchDoc[]) => void>();
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private crawling = false;

  constructor(
    private readonly index: QueueIndex,
    private readonly reader: SessionInfoReader,
    private readonly summarizer: TaskSummarizer,
    private readonly log: (...args: unknown[]) => void,
  ) {
    reader.onConversation = (agentId, conversation) => void this.update(agentId, conversation);
  }

  snapshot(): SearchDoc[] {
    const live = new Set(this.index.snapshot().items.filter((item) => !item.isSubAgent).map((item) => item.agentId));
    return [...this.docs.values()].filter((doc) => live.has(doc.agentId));
  }

  subscribe(listener: (docs: SearchDoc[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  forget(agentId: string): void {
    this.docs.delete(agentId);
    this.crawledAt.delete(agentId);
    this.schedulePush();
  }

  /** Reads a few sessions that have not been read lately. */
  async crawl(paseo: PaseoApi): Promise<void> {
    if (this.crawling) return;
    this.crawling = true;
    try {
      const now = Date.now();
      const due = this.index
        .snapshot()
        .items.filter((item) => !item.isSubAgent && now - (this.crawledAt.get(item.agentId) ?? 0) > RECRAWL_MS)
        .slice(0, PER_TICK);
      for (const item of due) {
        this.crawledAt.set(item.agentId, now);
        await this.reader.conversation(paseo, item.agentId).catch((error: unknown) => this.log("search read failed for", item.agentId, error));
      }
    } finally {
      this.crawling = false;
    }
  }

  private async update(agentId: string, conversation: Conversation): Promise<void> {
    this.crawledAt.set(agentId, Date.now());
    const item = this.index.get(agentId);
    if (!item || item.isSubAgent) return;
    const summary = await this.summarizer.peek(agentId);
    const doc: SearchDoc = {
      agentId,
      title: item.title ?? "Untitled session",
      goal: summary?.goal ?? null,
      now: summary?.now ?? conversation.fallbackSummary,
      issues: conversation.issues.map((link) => link.label),
      threads: conversation.threads.map((link) => link.label),
      lastMessage: conversation.lastMessage ? clip(conversation.lastMessage.text, MESSAGE_PREVIEW_CHARS) : null,
    };
    const before = this.docs.get(agentId);
    if (before && JSON.stringify(before) === JSON.stringify(doc)) return;
    this.docs.set(agentId, doc);
    this.schedulePush();
  }

  private schedulePush(): void {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      const docs = this.snapshot();
      for (const listener of this.listeners) listener(docs);
    }, PUSH_DELAY_MS);
  }
}
