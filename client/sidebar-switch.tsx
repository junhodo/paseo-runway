import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useEffect, useSyncExternalStore } from "react";
import { runwaySettings } from "../shared/contracts";

/** Desktop and web already picked Runway once through localStorage (see index.client.tsx). */
const WEB_AUTO_SELECTED_KEY = "paseo-runway:sidebar-auto-selected";

function pickedOnWeb(): boolean {
  try {
    return !!(globalThis as { localStorage?: Storage }).localStorage?.getItem(WEB_AUTO_SELECTED_KEY);
  } catch {
    return false;
  }
}

/** Paseo 0.21 lets a plugin switch among its own sidebar views. The plugin builds against 0.17. */
interface SidebarViewController {
  isActive(viewId: string): boolean;
  select(viewId: string): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export function sidebarController(client: PluginClientContext): SidebarViewController | null {
  return (client as unknown as { sidebarView?: SidebarViewController }).sidebarView ?? null;
}

/**
 * A row in the footer of Paseo's own sidebar that switches to Runway. The first time it renders on
 * a device, it switches by itself, so phones get Runway without a trip to Settings. After that the
 * choice is the user's.
 */
export function makeRunwaySwitch(client: PluginClientContext, viewId: string) {
  const controller = sidebarController(client);
  const subscribe = (listener: () => void) => controller?.subscribe(listener) ?? (() => {});
  const isActive = () => controller?.isActive(viewId) ?? false;

  return function RunwaySwitch(_props: PluginSidebarItemProps) {
    const active = useSyncExternalStore(subscribe, isActive, isActive);
    const settings = useSettings(runwaySettings);
    const ready = settings.status === "ready";
    const picked = ready ? settings.values.sidebarPicked : true;

    useEffect(() => {
      if (!controller || !ready || picked) return;
      void settings.save({ ...settings.values, sidebarPicked: true }, settings.revision);
      if (!pickedOnWeb() && !controller.isActive(viewId)) void controller.select(viewId);
    }, [ready, picked]);

    if (!controller || active) return null;
    return <SidebarRow icon="ListOrdered" label="Runway queue" onPress={() => void controller.select(viewId)} />;
  };
}
