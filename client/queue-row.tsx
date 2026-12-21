import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { useAgent, useWorkspace, type AgentRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { QueueItem } from "../shared/contracts";
import { formatWorkspaceWhere } from "../shared/project";
import { QUEUE_REASON, QUEUE_STATE } from "../shared/queue";
import { labelColor, type ThemeColors } from "./common";
import { ActionMenu, isHovered, type ActionItem, type Anchor } from "./filter-menu";
import type { QueueActions } from "./queue-hooks";
import type { ShortcutAction } from "../shared/shortcuts";
import { laterTag } from "../shared/later-date";
import { LaterPrompt } from "./later-prompt";

/**
 * How a row opens its session. Screens can open any agent by id. Sidebar views need the agent's
 * ref, which exists only once its workspace is loaded: open the workspace first, then the agent.
 */
export type OpenSession =
  | { kind: "byId"; open(agentId: string, hostId: string | undefined): void }
  | { kind: "byRef"; openAgent(agent: PluginAgentSnapshot): void; openWorkspace(workspace: PluginWorkspaceSnapshot): void };

interface QueueRowProps {
  item: QueueItem;
  agentRef: AgentRef | undefined;
  workspaceRef: WorkspaceRef | undefined;
  colors: ThemeColors;
  actions: QueueActions;
  open: OpenSession;
  /** Sidebar rows: icon-only buttons, tighter spacing. */
  compact?: boolean;
  active?: boolean;
  divider?: boolean;
  /** Keyboard shortcuts shown next to menu items (web and desktop). */
  hints?: Partial<Record<ShortcutAction, string>>;
}

export function QueueRow(props: QueueRowProps) {
  const { item, colors, actions, open, compact, active, divider, hints } = props;
  const agent = useAgent(props.agentRef ?? "");
  const workspace = useWorkspace(props.workspaceRef ?? "");
  const [waitingForAgent, setWaitingForAgent] = useState(false);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [laterPrompt, setLaterPrompt] = useState(false);
  const menuButton = useRef<View>(null);
  const rowRef = useRef<View>(null);
  const openMenu = (target: View | null) =>
    target?.measureInWindow((x, y, width, height) => setMenu({ x, y, width, height }));

  useEffect(() => {
    if (!waitingForAgent || !agent || open.kind !== "byRef") return;
    setWaitingForAgent(false);
    open.openAgent(agent);
  }, [waitingForAgent, agent, open]);

  const onPress = () => {
    if (open.kind === "byId") open.open(item.agentId, workspace?.hostId);
    else if (agent) open.openAgent(agent);
    else if (workspace) {
      open.openWorkspace(workspace);
      setWaitingForAgent(true);
    }
  };

  const { entry } = item;
  const reasonColor =
    entry.reason === QUEUE_REASON.failed
      ? colors.statusDanger
      : entry.reason === QUEUE_REASON.completed
        ? colors.statusSuccess
        : colors.foregroundMuted;
  const title = agent?.title || item.title || workspace?.title || workspace?.name || "Untitled session";
  const isRemoved = entry.state === QUEUE_STATE.removed;
  const dimmed = isRemoved || entry.running || entry.later;
  const menuItems = moveOptions(item, actions, hints ?? {}, () => setLaterPrompt(true));

  return (
    <View
      ref={rowRef}
      style={[
        compact ? styles.rowCompact : styles.row,
        divider && { borderTopWidth: 1, borderColor: colors.border },
        active && { backgroundColor: colors.surface2 },
      ]}
    >
      <Pressable accessibilityRole="button" onPress={onPress} onLongPress={() => openMenu(rowRef.current)} style={styles.main}>
        <View
          style={[
            styles.dot,
            { backgroundColor: entry.waiting ? colors.statusWarning : entry.running ? colors.accent : reasonColor },
            isRemoved && { opacity: 0.4 },
          ]}
        />
        <View style={styles.text}>
          <View style={styles.titleRow}>
            <Text
              numberOfLines={1}
              style={[
                styles.titleText,
                compact ? styles.titleCompact : styles.title,
                { color: dimmed ? colors.foregroundMuted : colors.foreground },
              ]}
            >
              {title}
            </Text>
            {entry.waiting ? (
              <View accessibilityLabel="Waiting for you" style={styles.spinner}>
                <Icon name="MessageCircleQuestion" size={13} color={colors.statusWarning} />
              </View>
            ) : entry.running ? (
              <Spinner color={colors.accent} />
            ) : null}
            {entry.later && !isRemoved ? (
              <View style={[styles.tag, { borderColor: labelColor(LATER_COLOR, colors) }]}>
                <Text style={[styles.tagText, { color: labelColor(LATER_COLOR, colors) }]}>{laterTag(entry.laterUntil)}</Text>
              </View>
            ) : null}
          </View>
          <Text numberOfLines={1} style={[styles.metaText, { color: colors.foregroundMuted }]}>
            {whereLine(workspace)}
          </Text>
        </View>
      </Pressable>
      <Pressable
        ref={menuButton}
        accessibilityRole="button"
        accessibilityLabel="Move session"
        onPress={() => openMenu(menuButton.current)}
        style={(state) => [styles.iconButton, (isHovered(state) || !!menu) && { backgroundColor: colors.surface2 }]}
      >
        <Icon name="EllipsisVertical" size={14} color={colors.foregroundMuted} />
      </Pressable>
      <ActionMenu anchor={menu} colors={colors} items={menuItems} onClose={() => setMenu(null)} />
      <LaterPrompt colors={colors} open={laterPrompt} onClose={() => setLaterPrompt(false)} onPick={(until) => actions.later(item.agentId, until)} />
    </View>
  );
}

/**
 * Where a session can go from where it is:
 *   in the queue → Send to back (finished only), Later, Sleep;
 *   Later → Back to queue, Sleep;
 *   Sleep → Back to queue, Later.
 */
function moveOptions(item: QueueItem, actions: QueueActions, hints: Partial<Record<ShortcutAction, string>>, askLater: () => void): ActionItem[] {
  const { entry, agentId } = item;
  const hint = (key: ShortcutAction) => hints[key];
  const back: ActionItem = { id: "restore", label: "Back to queue", icon: "Undo2", onSelect: () => actions.restore(agentId) };
  const later: ActionItem = { id: "later", label: "Later", icon: "Clock", hint: hint("later"), onSelect: askLater };
  const sleep: ActionItem = { id: "sleep", label: "Sleep", icon: "Moon", hint: hint("sleep"), onSelect: () => actions.remove(agentId) };
  if (entry.state === QUEUE_STATE.removed) return [back, later];
  if (entry.later) return [back, sleep];
  const sendBack: ActionItem = { id: "back", label: "Send to back", icon: "ListEnd", hint: hint("next"), onSelect: () => actions.sendBack(agentId) };
  return entry.running ? [later, sleep] : [sendBack, later, sleep];
}

/** The Later tag uses Paseo's purple label color. */
const LATER_COLOR = "purple";



/** "[project] workspace", or just "workspace" when it belongs to no project. */
function whereLine(workspace: PluginWorkspaceSnapshot | null): string {
  return formatWorkspaceWhere(workspace);
}

const SPIN_DURATION_MS = 900;

/** A turning spinner for a running session. */
function Spinner({ color }: { color: string }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: SPIN_DURATION_MS, easing: Easing.linear, useNativeDriver: Platform.OS !== "web" }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn]);
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View accessibilityLabel="Running" style={[styles.spinner, { transform: [{ rotate }] }]}>
      <Icon name="LoaderCircle" size={13} color={color} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 10, gap: 10 },
  rowCompact: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 6, gap: 4, borderRadius: 8 },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { flex: 1, gap: 2, minWidth: 0 },
  title: { fontSize: 14, fontWeight: "500" },
  titleCompact: { fontSize: 14 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  titleText: { flexShrink: 1 },
  spinner: { width: 13, height: 13, alignItems: "center", justifyContent: "center" },
  metaText: { fontSize: 12 },
  tag: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 4 },
  tagText: { fontSize: 9, lineHeight: 12, fontWeight: "500" },
  iconButton: { width: 26, height: 26, borderRadius: 6, alignItems: "center", justifyContent: "center" },
});
