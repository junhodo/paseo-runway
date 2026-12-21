import { useAgents, useRpc, useSubscription, useWorkspaces, type AgentRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, useState } from "react";
import {
  QUEUE_ACTION,
  queueMoveRpc,
  queueWatch,
  type QueueItem,
} from "../shared/contracts";
import { EMPTY_LABEL_FILTER, matchesLabelFilter, type LabelFilter } from "../shared/label-filter";
import { QUEUE_STATE, compareEntries, isVisibleIn } from "../shared/queue";

export interface QueueScope {
  /** Undefined means every host (sidebar views are not tied to one host). */
  hostId?: string;
  filter: LabelFilter;
  /** Project keys to show; empty shows all. */
  projects: readonly string[];
  showSubAgents: boolean;
}

/** Scope from the saved settings; before they load, nothing is filtered. */
export function scopeOf(
  values: { labelFilter: LabelFilter; projectFilter: string[]; showSubAgents: boolean } | null,
  hostId?: string,
): QueueScope {
  return {
    hostId,
    filter: values?.labelFilter ?? EMPTY_LABEL_FILTER,
    projects: values?.projectFilter ?? [],
    showSubAgents: values?.showSubAgents ?? false,
  };
}

/** The shared workspace filter: project selection plus label include/exclude. */
export function workspacePasses(
  workspace: { labels: readonly string[]; project: { key: string } },
  filter: LabelFilter,
  projects: readonly string[],
): boolean {
  if (projects.length > 0 && !projects.includes(workspace.project.key)) return false;
  return matchesLabelFilter(workspace.labels, filter);
}

export interface VisibleQueue {
  ready: boolean;
  /** Finished sessions first, running ones at the back. */
  queue: QueueItem[];
  /** Finished (not running, not Later) sessions in the queue: what is waiting for you. */
  waiting: number;
  removed: QueueItem[];
  /** Waiting (finished, not running) items per workspace id, after filtering. */
  queuedByWorkspace: ReadonlyMap<string, number>;
  /** The client hooks take refs, not ids. Agents appear here once their workspace is loaded. */
  workspaceRefs: ReadonlyMap<string, WorkspaceRef>;
  agentRefs: ReadonlyMap<string, AgentRef>;
}

/**
 * The queue comes from the plugin server: Paseo clients only load agents of workspaces they have
 * opened, so a queue built from client snapshots would miss sessions.
 */
export function useVisibleQueue(scope: QueueScope, now: Date): VisibleQueue {
  const [data, setData] = useState<{ items: QueueItem[] } | null>(null);
  useSubscription(queueWatch, {}, setData);
  const hosts = scope.hostId ? [scope.hostId] : undefined;
  const known = useWorkspaces({ hosts });
  const allowed = useWorkspaces({ hosts, where: (workspace) => workspacePasses(workspace, scope.filter, scope.projects) });
  const loadedAgents = useAgents({ hosts });

  return useMemo(() => {
    const workspaceRefs = new Map(known.map((ref) => [ref.id, ref] as const));
    const agentRefs = new Map(loadedAgents.map((ref) => [ref.id, ref] as const));
    const knownIds = new Set(workspaceRefs.keys());
    const allowedIds = new Set(allowed.map((ref) => ref.id));
    const unknownPasses = scope.projects.length === 0 && matchesLabelFilter([], scope.filter);
    const visible = (workspaceId: string | null, isSubAgent: boolean) => {
      if (isSubAgent && !scope.showSubAgents) return false;
      // Clients hold every live workspace, so an unknown id means the workspace was archived.
      if (workspaceId) return knownIds.has(workspaceId) && allowedIds.has(workspaceId);
      return unknownPasses;
    };
    const items = (data?.items ?? []).filter((item) => visible(item.workspaceId, item.isSubAgent));
    const pick = (state: typeof QUEUE_STATE.queue | typeof QUEUE_STATE.removed) =>
      items.filter((item) => isVisibleIn(item.entry, state)).sort((a, b) => compareEntries(state, a.entry, b.entry));
    const queue = pick(QUEUE_STATE.queue);
    const queuedByWorkspace = new Map<string, number>();
    for (const item of queue) {
      if (item.workspaceId && !item.entry.running && !item.entry.later) queuedByWorkspace.set(item.workspaceId, (queuedByWorkspace.get(item.workspaceId) ?? 0) + 1);
    }
    return {
      ready: data !== null,
      queue,
      waiting: queue.filter((item) => !item.entry.running && !item.entry.later).length,
      removed: pick(QUEUE_STATE.removed),
      queuedByWorkspace,
      workspaceRefs,
      agentRefs,
    };
  }, [data, known, allowed, loadedAgents, scope.filter, scope.projects, scope.showSubAgents, now]);
}

/** Label names on live workspaces, read as groups because the list hooks return refs, not snapshots. */
export function useSeenLabels(hostId?: string): string[] {
  const groups = useWorkspaces({
    hosts: hostId ? [hostId] : undefined,
    where: (workspace) => workspace.labels.length > 0,
    groupBy: (workspace) => [...workspace.labels],
  });
  return groups.map((group) => group.key);
}

export interface QueueActions {
  sendBack(agentId: string): void;
  remove(agentId: string): void;
  restore(agentId: string): void;
  /** With `until`, the session comes back to the top of the queue then. */
  later(agentId: string, until?: Date | null): void;
}

export function useQueueActions(): QueueActions {
  const move = useRpc(queueMoveRpc);
  const toast = useToast();
  const run = useCallback(
    (agentId: string, action: (typeof QUEUE_ACTION)[keyof typeof QUEUE_ACTION], until?: Date | null) => {
      move({ agentId, action, laterUntil: until ? until.toISOString() : undefined })
        .then((result) => {
          if (!result.ok) toast.error("This session is no longer in the queue.");
        })
        .catch((error: unknown) => toast.error(`Could not update the queue: ${String(error)}`));
    },
    [move, toast],
  );
  return useMemo(
    () => ({
      sendBack: (agentId) => run(agentId, QUEUE_ACTION.sendBack),
      remove: (agentId) => run(agentId, QUEUE_ACTION.remove),
      restore: (agentId) => run(agentId, QUEUE_ACTION.restore),
      later: (agentId, until) => run(agentId, QUEUE_ACTION.later, until),
    }),
    [run],
  );
}

export interface ProjectOption {
  key: string;
  title: string;
  /** Set when two projects share a name: the folder that tells them apart. */
  detail?: string;
}

const PROJECT_TITLE_SEPARATOR = "\u0000";

function parentFolder(rootPath: string): string {
  const parts = rootPath.replace(/\/+$/, "").split("/");
  return parts.slice(-2, -1)[0] ?? rootPath;
}

/** Projects that have live workspaces, by name. */
export function useProjectOptions(hostId?: string): ProjectOption[] {
  const groups = useWorkspaces({
    hosts: hostId ? [hostId] : undefined,
    where: (workspace) => !workspace.background && !workspace.archivingAt,
    // Group titles carry the root path too, to tell same-named projects apart.
    groupBy: (workspace) => ({
      key: workspace.project.key,
      title: `${workspace.projectDisplayName}${PROJECT_TITLE_SEPARATOR}${workspace.projectRootPath}`,
    }),
  });
  return useMemo(() => {
    const options = groups.map((group) => {
      const [title = group.key, rootPath = ""] = (group.title ?? group.key).split(PROJECT_TITLE_SEPARATOR);
      return { key: group.key, title, rootPath };
    });
    const counts = new Map<string, number>();
    for (const option of options) counts.set(option.title, (counts.get(option.title) ?? 0) + 1);
    return options
      .map(({ key, title, rootPath }) => ({
        key,
        title,
        ...((counts.get(title) ?? 0) > 1 && rootPath ? { detail: parentFolder(rootPath) } : {}),
      }))
      .sort((a, b) => a.title.localeCompare(b.title) || (a.detail ?? "").localeCompare(b.detail ?? ""));
  }, [groups]);
}
