import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";

/**
 * The session open in the main pane, as the Runway sidebar sees it. Panels get no "focused agent"
 * on Paseo 0.17, so the sidebar shares it here; both run in the same client bundle.
 */
export interface ActiveSession {
  agent: AgentRef | null;
  workspace: WorkspaceRef | null;
}

const EMPTY: ActiveSession = { agent: null, workspace: null };
let current: ActiveSession = EMPTY;
const listeners = new Set<(next: ActiveSession) => void>();

export function setActiveSession(next: ActiveSession): void {
  if (next.agent?.id === current.agent?.id && next.workspace?.id === current.workspace?.id) return;
  current = next;
  for (const listener of listeners) listener(current);
}

export function onActiveSession(listener: (next: ActiveSession) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
