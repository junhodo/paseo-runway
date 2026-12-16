import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { useAgent, useWorkspace, type AgentRef, type WorkspaceRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { QueueItem } from "../shared/contracts";
import { QUEUE_REASON, QUEUE_STATE } from "../shared/queue";
import type { ThemeColors } from "./common";
import type { QueueActions } from "./queue-hooks";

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
}

export function QueueRow(props: QueueRowProps) {
  const { item, colors, actions, open, compact, active, divider } = props;
  const agent = useAgent(props.agentRef ?? "");
  const workspace = useWorkspace(props.workspaceRef ?? "");
  const [waitingForAgent, setWaitingForAgent] = useState(false);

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
  const dimmed = isRemoved || entry.running;

  return (
    <View
      style={[
        compact ? styles.rowCompact : styles.row,
        divider && { borderTopWidth: 1, borderColor: colors.border },
        active && { backgroundColor: colors.surface2 },
      ]}
    >
      <Pressable accessibilityRole="button" onPress={onPress} style={styles.main}>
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
          </View>
          <Text numberOfLines={1} style={[styles.metaText, { color: colors.foregroundMuted }]}>
            {whereLine(workspace)}
          </Text>
        </View>
      </Pressable>
      <View style={styles.actions}>
        {isRemoved ? (
          <ActionButton icon="Undo2" label="Back to queue" colors={colors} compact={compact} onPress={() => actions.restore(item.agentId)} />
        ) : (
          <>
            {entry.running ? null : (
              <ActionButton
                icon="ListEnd"
                label="Send to back"
                colors={colors}
                compact={compact}
                onPress={() => actions.sendBack(item.agentId)}
              />
            )}
            <ActionButton icon="CircleMinus" label="Set aside" colors={colors} compact={compact} onPress={() => actions.remove(item.agentId)} />
          </>
        )}
      </View>
    </View>
  );
}

/** "[project] workspace", nothing else. */
function whereLine(workspace: PluginWorkspaceSnapshot | null): string {
  return workspace ? `[${workspace.projectDisplayName}] ${workspace.title || workspace.name}` : "";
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

interface ActionButtonProps {
  icon: string;
  label: string;
  colors: ThemeColors;
  primary?: boolean;
  compact?: boolean;
  onPress(): void;
}

function ActionButton({ icon, label, colors, primary, compact, onPress }: ActionButtonProps) {
  if (compact) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={[styles.iconButton, primary && { backgroundColor: colors.surface2 }]}
      >
        <Icon name={icon} size={14} color={primary ? colors.foreground : colors.foregroundMuted} />
      </Pressable>
    );
  }
  const foreground = primary ? colors.accentForeground : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        styles.action,
        { borderColor: primary ? colors.accent : colors.border, backgroundColor: primary ? colors.accent : colors.surface1 },
      ]}
    >
      <Icon name={icon} size={13} color={foreground} />
      <Text style={[styles.actionText, { color: foreground }]}>{label}</Text>
    </Pressable>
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
  actions: { flexDirection: "row", gap: 4 },
  iconButton: { width: 26, height: 26, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  action: { flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 },
  actionText: { fontSize: 12, fontWeight: "500" },
});
