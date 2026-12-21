import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { DEFAULT_SHORTCUTS } from "./shortcuts";
import { EMPTY_LABEL_FILTER } from "./label-filter";

const labelFilterSchema = z.object({
  include: z.array(z.string()).default([]),
  exclude: z.array(z.string()).default([]),
});

export const SIDEBAR_TAB = {
  queue: "queue",
  workspaces: "workspaces",
} as const;
export type SidebarTab = (typeof SIDEBAR_TAB)[keyof typeof SIDEBAR_TAB];

export const GROUP_MODE = { project: "project", status: "status" } as const;
export const WORKSPACE_SORT = { created: "created", lastPrompt: "lastPrompt" } as const;
export const TITLE_SOURCE = { title: "title", branch: "branch" } as const;

/** Row details, like the stock sidebar's Show menu. Pull request, checks, and services have no plugin data. */
const showItemsSchema = z.object({
  branch: z.boolean().default(false),
  project: z.boolean().default(false),
  host: z.boolean().default(false),
  labels: z.boolean().default(true),
  diff: z.boolean().default(false),
  timestamp: z.boolean().default(true),
});
export type ShowItems = z.infer<typeof showItemsSchema>;
export type ShowItemKey = keyof ShowItems;
export const DEFAULT_SHOW_ITEMS: ShowItems = { branch: false, project: false, host: false, labels: true, diff: false, timestamp: true };

export const QUEUE_VIEW = {
  queue: "queue",
  removed: "removed",
} as const;

/** Per device: a phone and a desktop can filter differently. */
export const runwaySettings = defineSettings({
  id: "runway",
  scope: "device",
  version: 7,
  schema: z.object({
    /** One label filter for the queue, the workspace list, and the Home screen. */
    labelFilter: labelFilterSchema.default(EMPTY_LABEL_FILTER),
    /** Project keys to show. Empty shows every project. Shared like the label filter. */
    projectFilter: z.array(z.string()).default([]),
    /** Project keys folded in the Workspaces tab. */
    collapsedProjects: z.array(z.string()).default([]),
    /** Sub-agents (sessions with a parent agent) also show in the queue. */
    showSubAgents: z.boolean().default(false),
    /** Which list the sidebar view shows. */
    sidebarTab: z.enum([SIDEBAR_TAB.queue, SIDEBAR_TAB.workspaces]).default(SIDEBAR_TAB.queue),
    /** Workspaces tab display, matching the stock sidebar's Display menu. */
    groupMode: z.enum([GROUP_MODE.project, GROUP_MODE.status]).default(GROUP_MODE.project),
    workspaceSort: z.enum([WORKSPACE_SORT.created, WORKSPACE_SORT.lastPrompt]).default(WORKSPACE_SORT.created),
    titleSource: z.enum([TITLE_SOURCE.title, TITLE_SOURCE.branch]).default(TITLE_SOURCE.title),
    showItems: showItemsSchema.default(DEFAULT_SHOW_ITEMS),
    /** Background workspaces are hidden unless this is on. */
    showBackground: z.boolean().default(false),
    /** Queue tab: the queue itself, or sleeping sessions. */
    queueView: z.enum([QUEUE_VIEW.queue, QUEUE_VIEW.removed]).default(QUEUE_VIEW.queue),
    /** Task in the session bar is summarized by Claude (sends conversation excerpts). Off until you turn it on. */
    summarizeTasks: z.boolean().default(false),
    /** Runway was picked as the sidebar once on this device (phones have no other way to do it). */
    sidebarPicked: z.boolean().default(false),
    /** Queue shortcuts, as "Alt+Shift+L"; null turns one off. */
    shortcuts: z
      .object({ next: z.string().nullable(), later: z.string().nullable(), sleep: z.string().nullable() })
      .default(DEFAULT_SHORTCUTS),
  }),
  migrate: (values, fromVersion) => {
    if (!values || typeof values !== "object") return values;
    if (fromVersion === 1) {
      const old = values as { queueFilter?: unknown; sidebarFilter?: unknown; showSubAgents?: unknown };
      return { labelFilter: old.sidebarFilter ?? old.queueFilter, showSubAgents: old.showSubAgents };
    }
    // v2 → v3 → … → v7 only add fields with defaults.
    return values;
  },
});

const labelSchema = z.object({ name: z.string(), color: z.string().nullable() });
export type WorkspaceLabel = z.infer<typeof labelSchema>;

/** The host's workspace label registry (names and colors), which the plugin SDK does not expose. */
export const listLabelsRpc = defineRpc({
  name: "labels.list",
  input: z.object({}),
  output: z.object({ labels: z.array(labelSchema) }),
});

const queueEntrySchema = z.object({
  state: z.enum(["queue", "removed"]),
  reason: z.enum(["completed", "failed", "imported"]),
  finishedAt: z.string(),
  order: z.number(),
  movedAt: z.string(),
  running: z.boolean(),
  waiting: z.boolean().default(false),
  later: z.boolean().default(false),
  laterUntil: z.string().nullable().default(null),
});

const queueItemSchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().nullable(),
  title: z.string().nullable(),
  isSubAgent: z.boolean(),
  entry: queueEntrySchema,
});
export type QueueItem = z.infer<typeof queueItemSchema>;

/**
 * The whole queue, pushed on subscribe and after every change. Paseo clients only load agents of
 * workspaces they have opened, so the queue cannot be built from client snapshots.
 */
export const queueWatch = defineSubscription({
  name: "queue.watch",
  input: z.object({}),
  event: z.object({
    /** Every live session: in the queue or asleep. */
    items: z.array(queueItemSchema),
  }),
});

export const QUEUE_ACTION = { sendBack: "sendBack", remove: "remove", restore: "restore", later: "later" } as const;

export const queueMoveRpc = defineRpc({
  name: "queue.move",
  input: z.object({
    agentId: z.string(),
    action: z.enum([QUEUE_ACTION.sendBack, QUEUE_ACTION.remove, QUEUE_ACTION.restore, QUEUE_ACTION.later]),
    /** With `later`: when it comes back to the top of the queue (ISO time). Without it, Later has no date. */
    laterUntil: z.string().datetime({ offset: true }).optional(),
  }),
  output: z.object({ ok: z.boolean() }),
});

/**
 * Moves a Linear issue to its team's first "completed" state (usually Done). The server reads a
 * Linear API key from LINEAR_API_KEY or ~/linear.env; without one it answers with an error.
 */
export const linearMarkDoneRpc = defineRpc({
  name: "linear.mark-done",
  input: z.object({ identifier: z.string().regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,6}$/) }),
  output: z.object({ ok: z.boolean(), state: z.string().nullable(), error: z.string().nullable() }),
});

const linearStateSchema = z.object({
  name: z.string(),
  /** Linear's workflow type: triage, backlog, unstarted, started, completed, or canceled. */
  type: z.string(),
  /** The team's color for this state, as "#rrggbb". */
  color: z.string(),
});
export type LinearState = z.infer<typeof linearStateSchema>;

/**
 * Current workflow state of Linear issues, read with the same key as linear.mark-done. An issue
 * that cannot be read maps to null; `error` explains a failure that hit every issue.
 */
export const linearStatesRpc = defineRpc({
  name: "linear.states",
  input: z.object({ identifiers: z.array(z.string().regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,6}$/)).max(20) }),
  output: z.object({ states: z.record(z.string(), linearStateSchema.nullable()), error: z.string().nullable() }),
});

const sessionLinkSchema = z.object({ label: z.string(), url: z.string(), source: z.string() });

export const SESSION_STATUS = {
  waiting: "waiting",
  running: "running",
  done: "done",
  failed: "failed",
  later: "later",
  sleeping: "sleeping",
  unknown: "unknown",
} as const;

/** What the Session panel shows about one agent, read from its conversation. */
export const sessionInfoRpc = defineRpc({
  name: "session.info",
  input: z.object({ agentId: z.string(), summarize: z.boolean().default(false) }),
  output: z.object({
    found: z.boolean(),
    issues: z.array(sessionLinkSchema),
    threads: z.array(sessionLinkSchema),
    /** What the session is for, in one line. Only present when Claude summarized it. */
    goal: z.string().nullable().default(null),
    /** What the session is doing right now. Claude's line, else the session's own "… 작업입니다" line or your first message. */
    summary: z.string().nullable(),
    summarySource: z.enum(["llm", "agent", "firstMessage"]).nullable(),
    /** A fresher summary is being written; ask again shortly. */
    summaryPending: z.boolean(),
    lastMessage: z.object({ text: z.string(), at: z.string().nullable() }).nullable(),
    status: z.enum([
      SESSION_STATUS.waiting,
      SESSION_STATUS.running,
      SESSION_STATUS.done,
      SESSION_STATUS.failed,
      SESSION_STATUS.later,
      SESSION_STATUS.sleeping,
      SESSION_STATUS.unknown,
    ]),
    /** When the session entered that status. */
    since: z.string().nullable(),
  }),
});
export type SessionInfo = z.infer<(typeof sessionInfoRpc)["output"]>;

const searchDocSchema = z.object({
  agentId: z.string(),
  title: z.string(),
  goal: z.string().nullable(),
  now: z.string().nullable(),
  issues: z.array(z.string()),
  threads: z.array(z.string()),
  lastMessage: z.string().nullable(),
});
export type SearchDoc = z.infer<typeof searchDocSchema>;

/**
 * What ⌘K can match for each session: its summary, issues, threads, and your last message.
 * Pushed on subscribe and whenever a session's entry changes.
 */
export const sessionSearchWatch = defineSubscription({
  name: "sessions.search",
  input: z.object({}),
  event: z.object({ docs: z.array(searchDocSchema) }),
});
