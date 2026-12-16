import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { listLabelsRpc, type WorkspaceLabel } from "../shared/contracts";
import { normalizeLabel } from "../shared/label-filter";

export type ThemeColors = PluginTheme["colors"];

/** Paseo's label color names → hex. Unknown names fall back to the muted foreground. */
const LABEL_COLORS: Readonly<Record<string, string>> = {
  red: "#ef4444",
  orange: "#f97316",
  amber: "#f59e0b",
  yellow: "#eab308",
  lime: "#84cc16",
  green: "#22c55e",
  emerald: "#10b981",
  teal: "#14b8a6",
  cyan: "#06b6d4",
  sky: "#0ea5e9",
  blue: "#3b82f6",
  indigo: "#6366f1",
  violet: "#8b5cf6",
  purple: "#a855f7",
  fuchsia: "#d946ef",
  pink: "#ec4899",
  rose: "#f43f5e",
  gray: "#9ca3af",
  slate: "#94a3b8",
};

export function labelColor(color: string | null | undefined, colors: ThemeColors): string {
  return (color && LABEL_COLORS[color]) || colors.foregroundMuted;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function formatAgo(iso: string | null | undefined, now: Date): string {
  if (!iso) return "";
  const diff = Math.max(0, now.getTime() - Date.parse(iso));
  if (diff < MINUTE_MS) return "now";
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)}m ago`;
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)}h ago`;
  return `${Math.floor(diff / DAY_MS)}d ago`;
}

const WEEK_MS = 7 * DAY_MS;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Sidebar-style time: "now", "6m", "4h", "2d", then "Dec 9". */
export function formatShort(iso: string | null | undefined, now: Date): string {
  if (!iso) return "";
  const time = Date.parse(iso);
  const diff = Math.max(0, now.getTime() - time);
  if (diff < MINUTE_MS) return "now";
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)}m`;
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)}h`;
  if (diff < WEEK_MS) return `${Math.floor(diff / DAY_MS)}d`;
  const date = new Date(time);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** Re-renders every minute so "5m ago" and the Done-tab cutoff stay current. */
export function useNow(intervalMs: number = MINUTE_MS): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Label registry from the host, merged with labels seen on workspaces that the registry misses. */
export function useLabels(seen: readonly string[]): WorkspaceLabel[] {
  const listLabels = useRpc(listLabelsRpc);
  const [registry, setRegistry] = useState<WorkspaceLabel[]>([]);
  useEffect(() => {
    let alive = true;
    listLabels({})
      .then((result) => alive && setRegistry(result.labels))
      .catch(() => alive && setRegistry([]));
    return () => {
      alive = false;
    };
  }, [listLabels]);
  const seenKey = seen.join("\u0000");
  return useMemo(() => {
    const byKey = new Map<string, WorkspaceLabel>();
    for (const label of registry) byKey.set(normalizeLabel(label.name), label);
    for (const name of seen) if (!byKey.has(normalizeLabel(name))) byKey.set(normalizeLabel(name), { name, color: null });
    return [...byKey.values()];
    // seenKey stands in for `seen`, which callers rebuild every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registry, seenKey]);
}

interface LabelChipProps {
  label: WorkspaceLabel;
  colors: ThemeColors;
  small?: boolean;
}

export function LabelChip({ label, colors, small }: LabelChipProps) {
  const tint = labelColor(label.color, colors);
  return (
    <View style={[styles.chip, small && styles.chipSmall, { borderColor: tint }]}>
      <View style={[styles.dot, { backgroundColor: tint }]} />
      <Text style={[styles.chipText, small && styles.chipTextSmall, { color: colors.foreground }]}>{label.name}</Text>
    </View>
  );
}

/** A small pill with a number; renders nothing for zero. */
export function CountBadge({ count, colors }: { count: number; colors: ThemeColors }) {
  if (count === 0) return null;
  return (
    <View style={[styles.badge, { backgroundColor: colors.accent }]}>
      <Text style={[styles.badgeText, { color: colors.accentForeground }]}>{count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { minWidth: 18, paddingHorizontal: 5, borderRadius: 999, alignItems: "center" },
  badgeText: { fontSize: 11, fontWeight: "700", lineHeight: 16 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  chipSmall: { paddingHorizontal: 5, paddingVertical: 0 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  chipText: { fontSize: 12 },
  chipTextSmall: { fontSize: 11 },
});
