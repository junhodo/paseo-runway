import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatAgo, useNow } from "./common";
import { isHovered } from "./filter-menu";
import { Links, STATUS_TEXT, statusColor, useSessionInfo } from "./session-card";

/** Props Paseo 0.21 passes a chat footer item. Declared here so the plugin still builds against 0.17. */
export interface ChatFooterItemProps extends PluginHostProps {
  agentId: string;
}

/** Paseo's web chat (0.21) puts plugin footers in this box, before the turn footer. */
const FOOTER_BOX_SELECTOR = '[data-testid="plugin-chat-footer-items"]';
const TURN_FOOTER_SELECTOR = '[data-testid="turn-footer"]';
/** Flex `order` for the box's children: the turn footer, then this bar, then the rest. */
const ORDER = { turnFooter: "1", bar: "2", rest: "3" } as const;

interface ObserverLike {
  observe(target: unknown, options: { childList: boolean; subtree: boolean }): void;
  disconnect(): void;
}
type ObserverConstructor = new (callback: () => void) => ObserverLike;

interface ElementLike {
  closest(selector: string): ElementLike | null;
  matches(selector: string): boolean;
  querySelector(selector: string): ElementLike | null;
  parentElement: ElementLike | null;
  children: ArrayLike<ElementLike>;
  style: { order: string };
}

/**
 * Paseo draws plugin footers above "작업 시간" (the turn footer). On web its parent is a flex
 * column, so reordering with CSS `order` puts the bar under it, right above the composer.
 * Pending permission cards and the composer clearance stay last. Native apps keep Paseo's order.
 */
function useBelowTurnFooter(ref: React.RefObject<unknown>, enabled: boolean): void {
  useEffect(() => {
    const node = ref.current as ElementLike | null;
    const Observer = (globalThis as { MutationObserver?: ObserverConstructor }).MutationObserver;
    if (!enabled || !node?.closest || !Observer) return;
    const box = node.closest(FOOTER_BOX_SELECTOR);
    const parent = box?.parentElement;
    if (!box || !parent) return;
    const apply = () => {
      for (const child of Array.from(parent.children)) {
        const isTurnFooter = child.matches(TURN_FOOTER_SELECTOR) || child.querySelector(TURN_FOOTER_SELECTOR) !== null;
        const order = child === box ? ORDER.bar : isTurnFooter ? ORDER.turnFooter : ORDER.rest;
        if (child.style.order !== order) child.style.order = order;
      }
    };
    apply();
    const observer = new Observer(apply);
    observer.observe(parent, { childList: true, subtree: false });
    return () => {
      observer.disconnect();
      for (const child of Array.from(parent.children)) child.style.order = "";
    };
  }, [ref, enabled]);
}

/** Open or folded, the same for every chat on this device. */
const OPEN_KEY = "paseo-runway:session-bar-open";
const listeners = new Set<() => void>();

function readOpen(): boolean {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage?.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

let open = readOpen();

function setOpen(next: boolean): void {
  open = next;
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(OPEN_KEY, next ? "1" : "0");
  } catch {
    // Not persisted; the bar still toggles for this session.
  }
  for (const listener of listeners) listener();
}

function useOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => open,
  );
}

/**
 * A bar as wide as the chat, right above the composer. Folded, it is one line: status, issue,
 * and the task. Unfolded, it adds the issue and thread links and your last message.
 */
export function SessionBar({ agentId, theme, layout }: ChatFooterItemProps) {
  const colors = theme.colors;
  const expanded = useOpen();
  const { info } = useSessionInfo(agentId);
  const now = useNow();
  const root = useRef<View>(null);
  const visible = !!info?.found;
  useBelowTurnFooter(root, layout.platform === "web" && visible);
  if (!info || !visible) return null;

  const issue = info.issues[0]?.label;
  const since = info.since ? formatAgo(info.since, now) : "";

  return (
    <View ref={root} style={[styles.bar, { borderColor: colors.border, backgroundColor: colors.surface1 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? "Fold session details" : "Show session details"}
        accessibilityState={{ expanded }}
        onPress={() => setOpen(!expanded)}
        style={(state) => [styles.header, isHovered(state) && { backgroundColor: colors.surface2 }]}
      >
        <View style={[styles.dot, { backgroundColor: statusColor(info.status, colors) }]} />
        <Text style={[styles.status, { color: colors.foreground }]}>
          {STATUS_TEXT[info.status]}
          {since ? <Text style={{ color: colors.foregroundMuted }}>{` ${since}`}</Text> : null}
        </Text>
        {issue ? <Text style={[styles.issue, { color: colors.accent }]}>{issue}</Text> : null}
        <Text numberOfLines={1} style={[styles.summary, { color: colors.foregroundMuted }]}>
          {info.goal ?? info.summary ?? ""}
        </Text>
        <Icon name={expanded ? "ChevronDown" : "ChevronUp"} size={14} color={colors.foregroundMuted} />
      </Pressable>

      {expanded ? (
        <View style={[styles.body, { borderColor: colors.border }]}>
          {info.goal ? <Row label="Goal" colors={colors}><Text style={[styles.text, { color: colors.foreground }]}>{info.goal}</Text></Row> : null}
          {info.summary ? <Row label="Now" colors={colors}><Text style={[styles.text, { color: colors.foreground }]}>{info.summary}</Text></Row> : null}
          {info.issues.length ? (
            <Row label="Issues" colors={colors}>
              <Links links={info.issues} icon="SquareCheck" colors={colors} inline />
            </Row>
          ) : null}
          {info.threads.length ? (
            <Row label="Threads" colors={colors}>
              <Links links={info.threads} icon="MessageSquare" colors={colors} inline />
            </Row>
          ) : null}
          {info.lastMessage ? (
            <Row label="You said" colors={colors}>
              <Text numberOfLines={3} style={[styles.text, { color: colors.foreground }]}>
                {info.lastMessage.text}
                {info.lastMessage.at ? <Text style={{ color: colors.foregroundMuted }}>{`  ${formatAgo(info.lastMessage.at, now)}`}</Text> : null}
              </Text>
            </Row>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Row({ label, colors, children }: { label: string; colors: PluginHostProps["theme"]["colors"]; children: React.ReactNode }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.label, { color: colors.foregroundMuted }]}>{label}</Text>
      <View style={styles.value}>{children}</View>
    </View>
  );
}

const LABEL_WIDTH = 64;

const styles = StyleSheet.create({
  bar: { borderWidth: 1, borderRadius: 10, overflow: "hidden", marginTop: 4, marginBottom: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 7 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  status: { fontSize: 12, fontWeight: "500" },
  issue: { fontSize: 12, fontWeight: "500" },
  summary: { flex: 1, fontSize: 12 },
  body: { borderTopWidth: 1, paddingHorizontal: 12, paddingVertical: 8, gap: 6 },
  row: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  label: { width: LABEL_WIDTH, fontSize: 12, lineHeight: 22 },
  value: { flex: 1, minWidth: 0, justifyContent: "center", minHeight: 22 },
  text: { fontSize: 12, lineHeight: 18, paddingTop: 2 },
});
