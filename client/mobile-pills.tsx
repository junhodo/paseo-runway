import type { PluginClientContext, PluginHostProps, PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import * as ui from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { StyleSheet, Text, View } from "react-native";
import { QUEUE_ACTION, queueMoveRpc, runwaySettings, type QueueItem } from "../shared/contracts";
import { LaterPrompt } from "./later-prompt";
import { scopeOf, useVisibleQueue } from "./queue-hooks";

/** The screen that opens the session now on top of the queue, then gets out of the way. */
export const NEXT_SCREEN_ID = "next";
/** The session just moved; skip it even if the queue has not caught up yet. */
const SKIP_PARAM = "skip";
/** Open this exact session instead of the top of the queue (⌘K search results). */
export const OPEN_PARAM = "open";
/** Give the server's queue push a moment to reflect the move before picking the top. */
const SETTLE_MS = 400;

/** Paseo 0.21 composer pill items. The plugin builds against 0.17, so they are declared here. */
interface PillItemProps extends PluginHostProps {
  workspaceId: string;
  agentId: string;
  openScreen(input: PluginOpenScreenInput): void;
}
interface ComposerPillProps {
  icon: string;
  label: string;
  title?: string;
  onPress(): void | Promise<void>;
}
interface PillCapable {
  addComposerPillItem?: (contribution: { id: string; title: string; Component: ComponentType<PillItemProps> }) => () => void;
}

const ComposerPill = (ui as unknown as { ComposerPill?: ComponentType<ComposerPillProps> }).ComposerPill;

/** Phones and narrow windows get the pills; desktop has Option+Shift+L / S. */
function wantsPills(layout: PluginHostProps["layout"]): boolean {
  return layout.compact || layout.platform !== "web";
}

function makePill(action: typeof QUEUE_ACTION.later | typeof QUEUE_ACTION.remove, label: string, icon: string, title: string) {
  return function QueuePill({ agentId, layout, theme, openScreen }: PillItemProps) {
    const move = useRpc(queueMoveRpc);
    const [picking, setPicking] = useState(false);
    if (!ComposerPill || !wantsPills(layout)) return null;
    const send = async (until?: Date | null) => {
      await move({ agentId, action, laterUntil: until ? until.toISOString() : undefined });
      openScreen({ screenId: NEXT_SCREEN_ID, params: { [SKIP_PARAM]: agentId } });
    };
    const isLater = action === QUEUE_ACTION.later;
    return (
      <>
        <ComposerPill icon={icon} label={label} title={title} onPress={() => (isLater ? setPicking(true) : send())} />
        {isLater ? <LaterPrompt colors={theme.colors} open={picking} onClose={() => setPicking(false)} onPick={(until) => void send(until)} /> : null}
      </>
    );
  };
}

/** The session the queue would have you look at next: the first one not put off as Later. */
function topOf(queue: readonly QueueItem[]): QueueItem | undefined {
  return queue.find((item) => !item.entry.later) ?? queue[0];
}

/**
 * Opens the session on top of the queue without moving this one. When this session is already
 * the top (or the queue is empty), it stays and says so.
 */
function TopPill({ agentId, layout, openScreen }: PillItemProps) {
  const settings = useSettings(runwaySettings);
  const values = settings.status === "ready" ? settings.values : null;
  const scope = useMemo(() => scopeOf(values), [values]);
  const now = useMemo(() => new Date(), []);
  const visible = useVisibleQueue(scope, now);
  const toast = ui.useToast();
  if (!ComposerPill || !wantsPills(layout)) return null;
  return (
    <ComposerPill
      icon="ArrowUpToLine"
      label="Top"
      title="Open the session on top of the queue"
      onPress={() => {
        const top = topOf(visible.queue);
        if (!top || top.agentId === agentId) {
          toast.show(top ? "Already at the top of the queue." : "The queue is empty.");
          return;
        }
        openScreen({ screenId: NEXT_SCREEN_ID });
      }}
    />
  );
}

/** Later and Sleep pills above the composer, on phones. Pressing one moves the session and opens the top of the queue. */
export function startMobilePills(client: PluginClientContext): () => void {
  const add = (client as unknown as PillCapable).addComposerPillItem;
  if (!add || !ComposerPill) return () => {};
  const stops = [
    add.call(client, { id: "runway-top", title: "Top", Component: TopPill }),
    add.call(client, { id: "runway-later", title: "Later", Component: makePill(QUEUE_ACTION.later, "Later", "Clock", "Later: pin to the bottom and open the next session") }),
    add.call(client, { id: "runway-sleep", title: "Sleep", Component: makePill(QUEUE_ACTION.remove, "Sleep", "Moon", "Sleep: take out of the queue and open the next session") }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

/** Opens the session on top of the queue (with the sidebar's filters), skipping the one just moved. */
export function NextSessionScreen({ params, navigation, theme }: PluginScreenProps) {
  const colors = theme.colors;
  const settings = useSettings(runwaySettings);
  const values = settings.status === "ready" ? settings.values : null;
  const scope = useMemo(() => scopeOf(values), [values]);
  const now = useMemo(() => new Date(), []);
  const visible = useVisibleQueue(scope, now);
  const [settled, setSettled] = useState(false);
  const opened = useRef(false);
  const skip = params[SKIP_PARAM];
  const target = params[OPEN_PARAM];

  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  const next = topOf(visible.queue.filter((item) => item.agentId !== skip));

  useEffect(() => {
    if (!target || opened.current || !navigation) return;
    opened.current = true;
    navigation.openAgent({ agentId: target });
  }, [target, navigation]);

  useEffect(() => {
    if (target || opened.current || !settled || !visible.ready || !next || !navigation) return;
    opened.current = true;
    navigation.openAgent({ agentId: next.agentId });
  }, [settled, visible.ready, next, navigation]);

  const message = target ? "Opening the session…" : !visible.ready || !settled ? "Opening the next session…" : next ? "Opening the next session…" : "The queue is empty.";
  return (
    <View style={[styles.screen, { backgroundColor: colors.surface0 }]}>
      <Text style={[styles.text, { color: colors.foregroundMuted }]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  text: { fontSize: 14 },
});
