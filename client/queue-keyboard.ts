import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import type { QueueItem } from "../shared/contracts";
import type { QueueActions, VisibleQueue } from "./queue-hooks";

/** A session just sent back counts as behind the others until the server's new order arrives. */
const PENDING_BACK_MS = 3000;

interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface KeyTarget {
  addEventListener?(type: "keydown", listener: (event: KeyEventLike) => void, capture: boolean): void;
  removeEventListener?(type: "keydown", listener: (event: KeyEventLike) => void, capture: boolean): void;
}

/** Option(Alt)+Shift+Tab, anywhere, including text fields. Paseo binds nothing to it. */
function isQueueShortcut(event: KeyEventLike): boolean {
  return event.key === "Tab" && event.shiftKey && event.altKey && !event.ctrlKey && !event.metaKey;
}

interface Options {
  enabled: boolean;
  visible: VisibleQueue;
  actions: QueueActions;
  active: PluginSidebarViewProps["active"];
  navigation: PluginSidebarViewProps["navigation"];
}

/**
 * Option+Shift+Tab in the queue:
 *   - the top session is not open → open it;
 *   - the top session is open → send it to the back and open the next one.
 * Web and desktop only: phones have no keyboard events to listen to.
 */
export function useQueueShortcut({ enabled, visible, actions, active, navigation }: Options): void {
  const latest = useRef({ visible, actions, active, navigation });
  latest.current = { visible, actions, active, navigation };
  const pendingBack = useRef(new Map<string, number>());
  // An agent can be opened only once its workspace is loaded: open the workspace, then the agent.
  const [waitingFor, setWaitingFor] = useState<string | null>(null);

  useEffect(() => {
    if (!waitingFor) return;
    const ref = visible.agentRefs.get(waitingFor);
    if (!ref) return;
    setWaitingFor(null);
    navigation.openAgent(ref);
  }, [waitingFor, visible.agentRefs, navigation]);

  useEffect(() => {
    const target = globalThis as unknown as KeyTarget;
    if (!enabled || !target.addEventListener || !target.removeEventListener) return;

    const open = (item: QueueItem) => {
      const { visible: current, navigation: nav } = latest.current;
      const agentRef = current.agentRefs.get(item.agentId);
      if (agentRef) {
        nav.openAgent(agentRef);
        return;
      }
      const workspaceRef = current.workspaceRefs.get(item.workspaceId ?? "");
      if (!workspaceRef) return;
      nav.openWorkspace(workspaceRef);
      setWaitingFor(item.agentId);
    };

    const onKeyDown = (event: KeyEventLike) => {
      if (!isQueueShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const { visible: current, active: now, actions: act } = latest.current;
      const time = Date.now();
      for (const [id, at] of pendingBack.current) if (time - at > PENDING_BACK_MS) pendingBack.current.delete(id);
      const pending = pendingBack.current;
      const queue = [...current.queue.filter((item) => !pending.has(item.agentId)), ...current.queue.filter((item) => pending.has(item.agentId))];
      const top = queue[0];
      if (!top) return;
      if (now.agent?.id !== top.agentId) {
        open(top);
        return;
      }
      act.sendBack(top.agentId);
      pending.set(top.agentId, time);
      open(queue[1] ?? top);
    };

    target.addEventListener("keydown", onKeyDown, true);
    return () => target.removeEventListener?.("keydown", onKeyDown, true);
  }, [enabled]);
}
