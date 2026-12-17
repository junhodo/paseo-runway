import type { PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import { sessionInfoRpc } from "../shared/contracts";
import { onActiveSession } from "./active-session";
import { STATUS_TEXT, SessionCard } from "./session-card";

const PILL_ID = "session";
/** The pill's label (issue and status) refreshes this often while its session is open. */
const LABEL_REFRESH_MS = 15 * 1000;
const DEFAULT_LABEL = "Session";

/**
 * A pill above the composer of the open session: "SEA-291 · Running". Pressing it opens the
 * session card; pressing outside folds it back into the pill. Paseo 0.17 registers composer pills
 * per agent, so the pill moves with the session the sidebar has open.
 */
export function startSessionPill(client: PluginClientContext): () => void {
  let pill: PluginButtonRegistration | null = null;
  let agentId: string | null = null;

  const refresh = async () => {
    const id = agentId;
    if (!id || !pill) return;
    try {
      const info = await client.rpc(sessionInfoRpc, { agentId: id });
      if (id !== agentId || !pill) return;
      const issue = info.issues[0]?.label ?? DEFAULT_LABEL;
      pill.update({ label: `${issue} · ${STATUS_TEXT[info.status]}` });
    } catch (error) {
      console.warn("[runway] could not refresh the session pill:", error);
    }
  };

  const stopActive = onActiveSession(({ agent, workspace }) => {
    if ((agent?.id ?? null) === agentId) return;
    pill?.remove();
    pill = null;
    agentId = agent?.id ?? null;
    if (!agent || !workspace) return;
    pill = client.addComposerPill({
      id: PILL_ID,
      workspaceId: workspace.id,
      agentId: agent.id,
      button: {
        title: "Session details",
        icon: "Info",
        label: DEFAULT_LABEL,
        behavior: { kind: "popover", Content: SessionCard },
      },
    });
    void refresh();
  });
  const timer = setInterval(() => void refresh(), LABEL_REFRESH_MS);

  return () => {
    clearInterval(timer);
    stopActive();
    pill?.remove();
  };
}
