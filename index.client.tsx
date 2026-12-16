import type { PluginClientContext } from "@getpaseo/plugin/client";
import { QueueSidebar } from "./client/sidebar";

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

export default function contribute(client: PluginClientContext) {
  const stops = [
    client.addSidebarView({
      id: SIDEBAR_VIEW_ID,
      title: "Runway",
      description: "A queue of agent sessions to work through, and your workspaces with Paseo's display options.",
      Component: QueueSidebar,
    }),
  ];
  selectRunwaySidebarOnce();
  return () => {
    for (const stop of stops) void stop();
  };
}
