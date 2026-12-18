import type { PluginButtonContentProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useAgent, useAgents, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SESSION_STATUS, runwaySettings, sessionInfoRpc, type SessionInfo } from "../shared/contracts";
import { formatAgo, useNow, type ThemeColors } from "./common";
import { isHovered } from "./filter-menu";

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

export function Links(props: { links: SessionInfo["issues"]; icon: string; colors: ThemeColors; inline?: boolean }) {
  const { links, icon, colors, inline } = props;
  return (
    <View style={inline ? styles.linksInline : styles.links}>
      {links.map((link) => (
        <Pressable
          key={link.url}
          accessibilityRole="link"
          accessibilityLabel={`${link.label} on ${link.source}`}
          onPress={() => void openExternalUrl(link.url)}
          style={(state) => [styles.link, isHovered(state) && { backgroundColor: colors.surface2 }]}
        >
          <Icon name={icon} size={13} color={colors.foregroundMuted} />
          <Text numberOfLines={1} style={[styles.linkText, { color: colors.accent }]}>
            {link.label}
          </Text>
          {inline ? null : <Text style={[styles.muted, { color: colors.foregroundMuted }]}>{link.source}</Text>}
        </Pressable>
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
});
