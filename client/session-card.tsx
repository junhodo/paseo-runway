import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useAgent, useAgents, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  SESSION_STATUS,
  linearMarkDoneRpc,
  linearStatesRpc,
  runwaySettings,
  sessionInfoRpc,
  type LinearState,
  type SessionInfo,
} from "../shared/contracts";
import { formatAgo, useNow, type ThemeColors } from "./common";
import { isHovered, type ActionItem, type Anchor } from "./filter-menu";

/** Wait for a burst of activity (a streaming answer) to settle before reading the conversation again. */
const REFRESH_DELAY_MS = 1200;
/** While Claude writes the Task summary, ask again this often. */
const SUMMARY_POLL_MS = 2500;
/** Stop polling when a summary never arrives. */
const SUMMARY_GIVE_UP_MS = 90 * 1000;
/** The Later tag's purple, so the status matches the queue. */
const LATER_COLOR = "#a855f7";

type StatusKey = SessionInfo["status"];

export const STATUS_TEXT: Readonly<Record<StatusKey, string>> = {
  [SESSION_STATUS.waiting]: "Waiting for you",
  [SESSION_STATUS.running]: "Running",
  [SESSION_STATUS.done]: "Done",
  [SESSION_STATUS.failed]: "Failed",
  [SESSION_STATUS.later]: "Later",
  [SESSION_STATUS.sleeping]: "Sleeping",
  [SESSION_STATUS.unknown]: "Unknown",
};

export function statusColor(status: StatusKey, colors: ThemeColors): string {
  switch (status) {
    case SESSION_STATUS.waiting:
      return colors.statusWarning;
    case SESSION_STATUS.running:
      return colors.accent;
    case SESSION_STATUS.done:
      return colors.statusSuccess;
    case SESSION_STATUS.failed:
      return colors.statusDanger;
    case SESSION_STATUS.later:
      return LATER_COLOR;
    default:
      return colors.foregroundMuted;
  }
}

export interface SessionInfoState {
  title: string | null;
  info: SessionInfo | null;
  error: string | null;
}

/** The session's facts from the plugin server, read again when the session's activity changes. */
export function useSessionInfo(agentId: string | null): SessionInfoState {
  const [ref] = useAgents({ where: (snapshot) => snapshot.id === agentId });
  const agent = useAgent(ref ?? "");
  const fetchInfo = useRpc(sessionInfoRpc);
  const [info, setInfo] = useState<{ agentId: string; value: SessionInfo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  const [poll, setPoll] = useState(0);
  const pendingSince = useRef<number | null>(null);
  const settings = useSettings(runwaySettings);
  const summarize = settings.status === "ready" && settings.values.summarizeTasks;
  const activity = agent ? `${agent.lastActivityAt}|${agent.status}|${agent.attentionReason ?? ""}` : "";

  useEffect(() => {
    if (!agentId) return;
    let live = true;
    const delay = loadedFor.current === agentId ? REFRESH_DELAY_MS : 0;
    const timer = setTimeout(() => {
      fetchInfo({ agentId, summarize })
        .then((value) => {
          if (!live) return;
          loadedFor.current = agentId;
          setInfo({ agentId, value });
          setError(null);
        })
        .catch((reason: unknown) => {
          if (live) setError(String(reason));
        });
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [agentId, activity, poll, summarize, fetchInfo]);

  const pending = info?.agentId === agentId && info.value.summaryPending;
  useEffect(() => {
    if (!pending) {
      pendingSince.current = null;
      return;
    }
    pendingSince.current ??= Date.now();
    // A summary can hang (a timed-out CLI call); stop asking after a while instead of forever.
    if (Date.now() - pendingSince.current > SUMMARY_GIVE_UP_MS) return;
    const timer = setTimeout(() => setPoll((count) => count + 1), SUMMARY_POLL_MS);
    return () => clearTimeout(timer);
  }, [pending, info]);

  return { title: agent?.title ?? null, info: info?.agentId === agentId ? info.value : null, error };
}

type SessionLinkItem = SessionInfo["issues"][number];

/** Width given to a menu opened at the pointer, so it opens to the right of the click. */
const POINTER_MENU_WIDTH = 210;
/** Linear ids such as "SEA-753". */
const LINEAR_ID = /^[A-Z][A-Z0-9]{0,9}-\d{1,6}$/;

/** Links without a menu skip the right-click listener. */
const NO_MENU = (_anchor: Anchor) => undefined;

type MarkState = { kind: "pending" } | { kind: "done"; state: string } | { kind: "error"; message: string };

interface ContextTarget {
  addEventListener(type: "contextmenu", listener: (event: { preventDefault(): void; clientX: number; clientY: number }) => void): void;
  removeEventListener(type: "contextmenu", listener: (event: { preventDefault(): void; clientX: number; clientY: number }) => void): void;
}

/** Right-click (web) or long press (touch) on a link opens its menu. */
function useContextMenu(ref: React.RefObject<unknown>, onOpen: (anchor: Anchor) => void): void {
  useEffect(() => {
    const node = ref.current as Partial<ContextTarget> | null;
    if (!node?.addEventListener || !node.removeEventListener) return;
    const listener = (event: { preventDefault(): void; clientX: number; clientY: number }) => {
      event.preventDefault();
      onOpen({ x: event.clientX, y: event.clientY, width: POINTER_MENU_WIDTH, height: 0 });
    };
    node.addEventListener("contextmenu", listener);
    return () => node.removeEventListener?.("contextmenu", listener);
  }, [ref, onOpen]);
}

/** Linear's workflow types and the icon each one shows, like Linear's own status icons. */
const LINEAR_STATE_ICONS: Readonly<Record<string, string>> = {
  triage: "CircleDotDashed",
  backlog: "CircleDashed",
  unstarted: "Circle",
  started: "CircleDot",
  completed: "CircleCheck",
  canceled: "CircleX",
};
/** How often an open session bar asks for fresh Linear states. The server caches for a minute. */
const LINEAR_STATE_REFRESH_MS = 60 * 1000;

function LinkChip(props: {
  link: SessionLinkItem;
  icon: string;
  colors: ThemeColors;
  inline?: boolean;
  mark: MarkState | undefined;
  state: LinearState | null | undefined;
  onMarkDone(link: SessionLinkItem): void;
}) {
  const { link, icon, colors, inline, mark, state, onMarkDone } = props;
  const ref = useRef<View>(null);
  // Actions show inline under the link, not in a Modal: a Modal opened inside Paseo's pill popover
  // fights the popover over focus and freezes the page.
  const [actionsOpen, setActionsOpen] = useState(false);
  const isLinear = link.source === "Linear" && LINEAR_ID.test(link.label);
  const toggleActions = useRef((_anchor: Anchor) => setActionsOpen((open) => !open)).current;
  useContextMenu(ref, isLinear ? toggleActions : NO_MENU);

  const marked = mark?.kind === "done";
  const completed = marked || state?.type === "completed";
  const closed = completed || state?.type === "canceled";
  const items: ActionItem[] = [
    ...(!completed ? [{ id: "done", label: "Mark as done", icon: "CircleCheck", onSelect: () => onMarkDone(link) }] : []),
    { id: "open", label: `Open in ${link.source}`, icon: "ExternalLink", onSelect: () => void openExternalUrl(link.url) },
  ];
  const note = mark?.kind === "pending" ? "Marking…" : mark?.kind === "error" ? mark.message : null;
  const stateName = marked ? mark.state : state?.name;
  const statusIcon = marked ? "CircleCheck" : state ? LINEAR_STATE_ICONS[state.type] ?? "Circle" : icon;
  const statusTint = marked ? colors.statusSuccess : state?.color || colors.foregroundMuted;

  const label = (
    <Text numberOfLines={1} style={[styles.linkText, { color: closed ? colors.foregroundMuted : colors.accent }, closed && styles.struck]}>
      {link.label}
    </Text>
  );
  const detail = note ? (
    <Text numberOfLines={1} style={[styles.muted, { color: mark?.kind === "error" ? colors.statusDanger : colors.foregroundMuted }]}>
      {note}
    </Text>
  ) : inline ? null : (
    <Text numberOfLines={1} style={[styles.muted, { color: colors.foregroundMuted }]}>
      {stateName ?? link.source}
    </Text>
  );

  if (!isLinear) {
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${link.label} on ${link.source}`}
        onPress={() => void openExternalUrl(link.url)}
        style={(pressState) => [styles.link, isHovered(pressState) && { backgroundColor: colors.surface2 }]}
      >
        <Icon name={icon} size={13} color={colors.foregroundMuted} />
        {label}
        {detail}
      </Pressable>
    );
  }

  return (
    <>
      <View ref={ref} style={styles.linkRow}>
        {/* The status icon is its own button: clicking it shows Mark as done, no right-click needed. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${link.label} status: ${stateName ?? "unknown"}. ${actionsOpen ? "Hide" : "Show"} actions`}
          accessibilityState={{ expanded: actionsOpen }}
          onPress={() => setActionsOpen((open) => !open)}
          style={(pressState) => [styles.statusButton, (isHovered(pressState) || actionsOpen) && { backgroundColor: colors.surface2 }]}
        >
          <Icon name={statusIcon} size={14} color={statusTint} />
        </Pressable>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${link.label} on ${link.source}`}
          onPress={() => void openExternalUrl(link.url)}
          onLongPress={() => setActionsOpen(true)}
          style={(pressState) => [styles.linkLabel, isHovered(pressState) && { backgroundColor: colors.surface2 }]}
        >
          {label}
          {detail}
        </Pressable>
      </View>
      {actionsOpen ? (
        <View style={[styles.actions, { borderColor: colors.border, backgroundColor: colors.surface1 }]}>
          {items.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.label}: ${link.label}`}
              onPress={() => {
                setActionsOpen(false);
                item.onSelect();
              }}
              style={(pressState) => [styles.action, isHovered(pressState) && { backgroundColor: colors.surface2 }]}
            >
              <Icon name={item.icon} size={13} color={item.id === "done" ? colors.statusSuccess : colors.foregroundMuted} />
              <Text style={[styles.actionText, { color: colors.foreground }]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </>
  );
}

/** Linear states for the Linear links shown, refreshed while the links stay on screen. */
function useLinearStates(links: SessionInfo["issues"]): { states: Record<string, LinearState | null>; refresh(): void } {
  const readStates = useRpc(linearStatesRpc);
  const ids = links.filter((link) => link.source === "Linear" && LINEAR_ID.test(link.label)).map((link) => link.label);
  const key = ids.join(",");
  const [states, setStates] = useState<Record<string, LinearState | null>>({});
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!key) return;
    let live = true;
    readStates({ identifiers: key.split(",") })
      .then((result) => live && setStates((all) => ({ ...all, ...result.states })))
      .catch(() => undefined);
    const timer = setTimeout(() => setTick((count) => count + 1), LINEAR_STATE_REFRESH_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` stands for the ids; readStates is the same function for the contract.
  }, [key, tick]);

  return { states, refresh: () => setTick((count) => count + 1) };
}

export function Links(props: { links: SessionInfo["issues"]; icon: string; colors: ThemeColors; inline?: boolean }) {
  const { links, icon, colors, inline } = props;
  const markDone = useRpc(linearMarkDoneRpc);
  const { states, refresh } = useLinearStates(links);
  const [marks, setMarks] = useState<Record<string, MarkState>>({});
  const onMarkDone = (link: SessionLinkItem) => {
    setMarks((all) => ({ ...all, [link.label]: { kind: "pending" } }));
    markDone({ identifier: link.label })
      .then((result) => {
        setMarks((all) => ({
          ...all,
          [link.label]: result.ok ? { kind: "done", state: result.state ?? "Done" } : { kind: "error", message: result.error ?? "Failed" },
        }));
        if (result.ok) refresh();
      })
      .catch((error: unknown) =>
        setMarks((all) => ({ ...all, [link.label]: { kind: "error", message: error instanceof Error ? error.message : String(error) } })),
      );
  };
  return (
    <View style={inline ? styles.linksInline : styles.links}>
      {links.map((link) => (
        <LinkChip
          key={link.url}
          link={link}
          icon={icon}
          colors={colors}
          inline={inline}
          mark={marks[link.label]}
          state={states[link.label]}
          onMarkDone={onMarkDone}
        />
      ))}
    </View>
  );
}

/** Width of the card that opens above the session pill (Paseo 0.17, which has no chat footer). */
const CARD_WIDTH = 380;
const CARD_MAX_HEIGHT = 520;

/** The session pill's popover: every fact, one section each. */
export function SessionCard({ theme, ...context }: PluginButtonContentProps) {
  const colors = theme.colors;
  const agentId = context.context === "agent" ? context.agentId : null;
  const { title, info, error } = useSessionInfo(agentId);
  const now = useNow();

  if (!info) {
    return (
      <View style={[styles.card, styles.empty, { backgroundColor: colors.surface1 }]}>
        <Text style={[styles.muted, { color: colors.foregroundMuted }]}>
          {error ? `Could not read this session: ${error}` : "Reading the session…"}
        </Text>
      </View>
    );
  }

  return (
    <ScrollView style={[styles.card, { backgroundColor: colors.surface1 }]} contentContainerStyle={styles.content}>
      <Text numberOfLines={2} style={[styles.title, { color: colors.foreground }]}>
        {title || "Untitled session"}
      </Text>
      <Section title="Status" colors={colors}>
        <View style={styles.statusRow}>
          <View style={[styles.dot, { backgroundColor: statusColor(info.status, colors) }]} />
          <Text style={[styles.body, { color: colors.foreground }]}>{STATUS_TEXT[info.status]}</Text>
          {info.since ? <Text style={[styles.muted, { color: colors.foregroundMuted }]}>{formatAgo(info.since, now)}</Text> : null}
        </View>
      </Section>
      <Section title="Goal" colors={colors}>
        <Text style={[styles.body, { color: info.goal ? colors.foreground : colors.foregroundMuted }]}>{info.goal ?? "No goal yet."}</Text>
      </Section>
      <Section title="Now" colors={colors}>
        <Text style={[styles.body, { color: info.summary ? colors.foreground : colors.foregroundMuted }]}>{info.summary ?? "No summary yet."}</Text>
      </Section>
      <Section title="Issues" colors={colors}>
        {info.issues.length ? <Links links={info.issues} icon="SquareCheck" colors={colors} /> : <Muted colors={colors} text="No linked issue." />}
      </Section>
      <Section title="Threads" colors={colors}>
        {info.threads.length ? <Links links={info.threads} icon="MessageSquare" colors={colors} /> : <Muted colors={colors} text="No chat thread." />}
      </Section>
      <Section title="Your last message" colors={colors}>
        {info.lastMessage ? (
          <Text style={[styles.body, { color: colors.foreground }]}>{info.lastMessage.text}</Text>
        ) : (
          <Muted colors={colors} text="None yet." />
        )}
      </Section>
    </ScrollView>
  );
}

function Muted({ colors, text }: { colors: ThemeColors; text: string }) {
  return <Text style={[styles.muted, { color: colors.foregroundMuted }]}>{text}</Text>;
}

function Section({ title, colors, children }: { title: string; colors: ThemeColors; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: colors.foregroundMuted }]}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: CARD_WIDTH, maxHeight: CARD_MAX_HEIGHT },
  content: { padding: 14, gap: 14 },
  empty: { alignItems: "center", justifyContent: "center", padding: 24 },
  title: { fontSize: 15, fontWeight: "600" },
  section: { gap: 6 },
  sectionTitle: { fontSize: 11, fontWeight: "600", letterSpacing: 0.3, textTransform: "uppercase" },
  body: { fontSize: 13, lineHeight: 19 },
  muted: { fontSize: 12 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  links: { gap: 2 },
  linksInline: { flexDirection: "row", flexWrap: "wrap", columnGap: 4 },
  link: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 3, paddingHorizontal: 6, marginHorizontal: -6, borderRadius: 6 },
  linkText: { flexShrink: 1, fontSize: 13, fontWeight: "500" },
  struck: { textDecorationLine: "line-through" },
  linkRow: { flexDirection: "row", alignItems: "center", marginHorizontal: -4, minWidth: 0 },
  statusButton: { width: 22, height: 22, borderRadius: 5, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", alignSelf: "flex-start", gap: 2, padding: 2, marginLeft: 18, marginVertical: 2, borderWidth: 1, borderRadius: 7 },
  action: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 3, paddingHorizontal: 7, borderRadius: 5 },
  actionText: { fontSize: 12 },
  linkLabel: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, paddingVertical: 3, paddingHorizontal: 4, borderRadius: 6 },
});
