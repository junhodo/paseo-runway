import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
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
  version: 4,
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
    /** Queue tab: the queue itself, or sessions set aside from it. */
    queueView: z.enum([QUEUE_VIEW.queue, QUEUE_VIEW.removed]).default(QUEUE_VIEW.queue),
  }),
  migrate: (values, fromVersion) => {
    if (!values || typeof values !== "object") return values;
    if (fromVersion === 1) {
      const old = values as { queueFilter?: unknown; sidebarFilter?: unknown; showSubAgents?: unknown };
      return { labelFilter: old.sidebarFilter ?? old.queueFilter, showSubAgents: old.showSubAgents };
    }
    // v2 → v3 → v4 only add fields with defaults.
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
    /** Every live session: in the queue or set aside. */
    items: z.array(queueItemSchema),
  }),
});

export const QUEUE_ACTION = { sendBack: "sendBack", remove: "remove", restore: "restore" } as const;

export const queueMoveRpc = defineRpc({
  name: "queue.move",
  input: z.object({ agentId: z.string(), action: z.enum([QUEUE_ACTION.sendBack, QUEUE_ACTION.remove, QUEUE_ACTION.restore]) }),
  output: z.object({ ok: z.boolean() }),
});
