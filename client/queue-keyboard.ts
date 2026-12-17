import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState } from "react";
import type { QueueItem } from "../shared/contracts";
import type { QueueActions, VisibleQueue } from "./queue-hooks";

/** A session just sent back counts as behind the others until the server's new order arrives. */
const PENDING_BACK_MS = 3000;

interface KeyEventLike {
  key: string;
  /** Physical key ("KeyL"). Option changes `key` on macOS ("Ò"), so letters match on `code`. */
  code?: string;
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

const SHORTCUT = { next: "next", later: "later", sleep: "sleep" } as const;
type Shortcut = (typeof SHORTCUT)[keyof typeof SHORTCUT];

/** Shortcut labels shown next to menu items. */
export const SHORTCUT_HINT = { next: "⌥⇧Tab", later: "⌥⇧L", sleep: "⌥⇧S" } as const;

/**
 * Option(Alt)+Shift+Tab / L / S, anywhere, including text fields. Paseo's only Option+Shift
 * binding is W, so these are free.
 */
function queueShortcut(event: KeyEventLike): Shortcut | null {
  if (!event.shiftKey || !event.altKey || event.ctrlKey || event.metaKey) return null;
  if (event.key === "Tab") return SHORTCUT.next;
  const letter = event.code?.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
  if (letter === "l") return SHORTCUT.later;
  if (letter === "s") return SHORTCUT.sleep;
  return null;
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
 * Option+Shift+L (Later) and Option+Shift+S (Sleep) move the open session, or the top one when
 * the open session is not listed; when it was open, the next session opens.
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
      const shortcut = queueShortcut(event);
      if (!shortcut) return;
      event.preventDefault();
      event.stopPropagation();
      const { visible: current, active: now, actions: act } = latest.current;
      const time = Date.now();
      for (const [id, at] of pendingBack.current) if (time - at > PENDING_BACK_MS) pendingBack.current.delete(id);
      const pending = pendingBack.current;
      const queue = [...current.queue.filter((item) => !pending.has(item.agentId)), ...current.queue.filter((item) => pending.has(item.agentId))];
      const top = queue[0];

      if (shortcut !== SHORTCUT.next) {
        const openId = now.agent?.id;
        const opened = openId ? [...current.queue, ...current.removed].find((item) => item.agentId === openId) : undefined;
        const target = opened ?? top;
        if (!target) return;
        if (shortcut === SHORTCUT.later) act.later(target.agentId);
        else act.remove(target.agentId);
        pending.set(target.agentId, time);
        if (target.agentId !== openId) return;
        const next = queue.find((item) => item.agentId !== target.agentId && !pending.has(item.agentId));
        if (next) open(next);
        return;
      }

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
