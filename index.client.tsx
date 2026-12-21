import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { ComponentType } from "react";
import { SessionBar, type ChatFooterItemProps } from "./client/session-footer";
import { startSessionPill } from "./client/session-pill";
import { QueueSidebar } from "./client/sidebar";
import { makeRunwaySwitch } from "./client/sidebar-switch";
import { NEXT_SCREEN_ID, NextSessionScreen, startMobilePills } from "./client/mobile-pills";
import { startSessionSearch } from "./client/session-search";

const SIDEBAR_VIEW_ID = "runway";
/** Paseo stores the chosen sidebar view per device under this key, as "<plugin id>/<view id>". */
const SIDEBAR_SELECTION_KEY = "sidebar.view";
const RUNWAY_SELECTION = `paseo-runway/${SIDEBAR_VIEW_ID}`;
/** Set once per device, so switching back to Paseo's sidebar in Settings sticks. */
const AUTO_SELECTED_KEY = "paseo-runway:sidebar-auto-selected";
const STOCK_SELECTION = "default";
/** The plugin's earlier id; a device that picked it gets Runway instead. */
const EARLIER_SELECTION_PREFIX = "paseo-home-queue/";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * The first time Runway runs on a desktop or web client, make it the sidebar so enabling the
 * plugin is enough. Only replaces Paseo's own sidebar (or this plugin's earlier id), never another
 * plugin's view, and only once per device. Paseo reads the choice at startup, so the app reloads
 * once. Phones keep their choice: the plugin cannot reach their app storage.
 */
function selectRunwaySidebarOnce(): void {
  const scope = globalThis as unknown as { localStorage?: StorageLike; location?: { reload(): void } };
  const storage = scope.localStorage;
  if (!storage || !scope.location) return;
  try {
    if (storage.getItem(AUTO_SELECTED_KEY)) return;
    storage.setItem(AUTO_SELECTED_KEY, new Date().toISOString());
    const current = storage.getItem(SIDEBAR_SELECTION_KEY);
    const replaceable = !current || current === STOCK_SELECTION || current.startsWith(EARLIER_SELECTION_PREFIX);
    if (!replaceable || current === RUNWAY_SELECTION) return;
    storage.setItem(SIDEBAR_SELECTION_KEY, RUNWAY_SELECTION);
    scope.location.reload();
  } catch {
    // Storage can be unavailable (private mode, locked down clients); Settings still works.
  }
}

/** Paseo 0.21 adds chat footer items; the plugin builds against 0.17, so look for it at runtime. */
interface ChatFooterCapable {
  addChatFooterItem?: (contribution: { id: string; Component: ComponentType<ChatFooterItemProps> }) => () => void;
}

/**
 * Session details as a bar as wide as the chat, above the composer, where the app supports it.
 * Older apps get a pill above the composer that opens the same details.
 */
function startSessionDetails(client: PluginClientContext): () => void {
  const footer = (client as unknown as ChatFooterCapable).addChatFooterItem;
  if (footer) return footer.call(client, { id: "session", Component: SessionBar });
  return startSessionPill(client);
}

export default function contribute(client: PluginClientContext) {
  const stops = [
    client.addSidebarView({
      id: SIDEBAR_VIEW_ID,
      title: "Runway",
      description: "A queue of agent sessions to work through, and your workspaces with Paseo's display options.",
      Component: QueueSidebar,
    }),
  ];
  stops.push(startSessionDetails(client));
  stops.push(client.addScreen({ id: NEXT_SCREEN_ID, title: "Next session", Component: NextSessionScreen }));
  stops.push(startMobilePills(client));
  stops.push(startSessionSearch(client));
  stops.push(client.addSidebarFooterItem({ id: "runway-switch", title: "Runway queue", Component: makeRunwaySwitch(client, SIDEBAR_VIEW_ID) }));
  selectRunwaySidebarOnce();
  return () => {
    for (const stop of stops) void stop();
  };
}
