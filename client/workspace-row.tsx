import type { WorkspaceIndicator } from "@getpaseo/plugin";
import type { WorkspaceRef } from "@getpaseo/plugin/client";
import { useHosts, usePaseo, useWorkspace } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { TITLE_SOURCE, type ShowItems, type WorkspaceLabel } from "../shared/contracts";
import { CountBadge, LabelChip, formatShort, type ThemeColors } from "./common";
import { ActionMenu, type Anchor } from "./filter-menu";

const RENAME_BLUR_GRACE_MS = 300;

const INDICATOR_TONE: Readonly<Record<WorkspaceIndicator, keyof ThemeColors>> = {
  running: "accent",
  needs_input: "statusWarning",
  attention: "statusSuccess",
  failed: "statusDanger",
  done: "foregroundMuted",
};

interface WorkspaceRowProps {
  workspaceRef: WorkspaceRef;
  /** Title source and row details from the Display menu. */
  display: { titleSource: "title" | "branch"; showItems: ShowItems };
  colors: ThemeColors;
  labels: readonly WorkspaceLabel[];
  now: Date;
  waiting: number;
  active: boolean;
  /** Touch layout: no hover, so long-press opens the menu. */
  compact: boolean;
  onPress(): void;
}

/**
 * A workspace row like Paseo's own: hover shows Archive and a ⋮ menu (Rename, Archive).
 * Rename edits the title in place. Worktrees ask before archiving, because the plugin cannot see
 * unpushed commits and archiving removes the worktree.
 */
export function WorkspaceRow({ workspaceRef, display, colors, labels, now, waiting, active, compact, onPress }: WorkspaceRowProps) {
  const workspace = useWorkspace(workspaceRef);
  const hosts = useHosts();
  const paseo = usePaseo();
  const toast = useToast();
  const rowRef = useRef<View>(null);
  const kebabRef = useRef<View>(null);
  const renaming = useRef(false);
  const renameStartedAt = useRef(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [rowHovered, setRowHovered] = useState(false);
  const [actionsHovered, setActionsHovered] = useState(false);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [archiving, setArchiving] = useState(false);
  if (!workspace) return null;

  const title = workspace.title || workspace.name;
  const show = display.showItems;
  const shownTitle = display.titleSource === TITLE_SOURCE.branch && workspace.branch ? workspace.branch : title;
  const details = [
    show.branch && display.titleSource !== TITLE_SOURCE.branch ? workspace.branch : null,
    show.project ? workspace.projectDisplayName : null,
    show.host ? (hosts.find((host) => host.serverId === workspace.hostId)?.label ?? null) : null,
  ].filter((part): part is string => !!part);
  const diffShown = show.diff && !!workspace.diffStat && (workspace.diffStat.additions > 0 || workspace.diffStat.deletions > 0);
  const chips = show.labels ? workspace.labels : [];
  const handle = () => paseo.workspaces.ref(workspaceRef);

  const startRename = () => {
    renaming.current = true;
    renameStartedAt.current = Date.now();
    setDraft(title);
    setEditing(true);
  };
  const finishRename = (save: boolean) => {
    if (!renaming.current) return;
    renaming.current = false;
    setEditing(false);
    const next = draft.trim();
    if (!save || next === title) return;
    // An empty title goes back to the default name.
    handle()
      .setTitle(next.length > 0 ? next : null)
      .catch((error: unknown) => toast.error(`Could not rename: ${String(error)}`));
  };

  const archive = () => {
    setArchiving(true);
    handle()
      .archive()
      .then((result) => {
        if (result.error) {
          setArchiving(false);
          toast.error(`Could not archive: ${result.error}`);
        }
      })
      .catch((error: unknown) => {
        setArchiving(false);
        toast.error(`Could not archive: ${String(error)}`);
      });
  };
  const requestArchive = () => (workspace.kind === "worktree" ? setConfirming(true) : archive());

  const openMenu = (target: View | null) =>
    target?.measureInWindow((x, y, width, height) => setMenu({ x, y, width, height }));

  const showActions = !compact && !editing && (rowHovered || actionsHovered || !!menu);
  const tone = colors[INDICATOR_TONE[workspace.indicator]];
  const diff = workspace.diffStat;

  return (
    <View ref={rowRef} style={[styles.wrap, archiving && styles.archiving]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={title}
        onPress={editing ? undefined : onPress}
        onLongPress={compact ? () => openMenu(rowRef.current) : undefined}
        onHoverIn={() => setRowHovered(true)}
        onHoverOut={() => setRowHovered(false)}
        style={[styles.row, (active || showActions) && { backgroundColor: colors.surface2 }]}
      >
        <View style={[styles.dot, { backgroundColor: tone }]} />
        <View style={styles.rowText}>
          {editing ? (
            <TextInput
              autoFocus
              selectTextOnFocus
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={() => finishRename(true)}
              onBlur={() => {
                // A focus hand-off right after the input appears is not the user leaving it.
                if (Date.now() - renameStartedAt.current > RENAME_BLUR_GRACE_MS) finishRename(true);
              }}
              onKeyPress={(event) => {
                if (event.nativeEvent.key === "Escape") finishRename(false);
              }}
              accessibilityLabel="Workspace name"
              style={[styles.input, { color: colors.foreground, borderColor: colors.accent, backgroundColor: colors.surface0 }]}
            />
          ) : (
            <Text numberOfLines={1} style={[styles.rowTitle, { color: colors.foreground }]}>
              {shownTitle}
            </Text>
          )}
          {details.length > 0 || diffShown || chips.length > 0 ? (
            <View style={styles.rowMeta}>
              {details.length > 0 ? (
                <Text numberOfLines={1} style={[styles.detail, { color: colors.foregroundMuted }]}>
                  {details.join(" · ")}
                </Text>
              ) : null}
              {diffShown && workspace.diffStat ? (
                <Text style={styles.detail}>
                  <Text style={{ color: colors.statusSuccess }}>+{workspace.diffStat.additions}</Text>{" "}
                  <Text style={{ color: colors.statusDanger }}>−{workspace.diffStat.deletions}</Text>
                </Text>
              ) : null}
              {chips.map((name) => (
                <LabelChip
                  key={name}
                  small
                  colors={colors}
                  label={labels.find((label) => label.name.toLowerCase() === name.toLowerCase()) ?? { name, color: null }}
                />
              ))}
            </View>
          ) : null}
        </View>
        <View style={showActions && styles.hidden}>
          {waiting > 0 ? (
            <CountBadge count={waiting} colors={colors} />
          ) : show.timestamp ? (
            <Text style={[styles.time, { color: colors.foregroundMuted }]}>{formatShort(workspace.lastPromptAt ?? workspace.createdAt, now)}</Text>
          ) : null}
        </View>
      </Pressable>

      {/* Kept mounted: entering a child ends the row's hover on web, so the buttons track their own. */}
      {!compact && !editing ? (
        <View
          style={[styles.actions, !showActions && styles.hidden]}
          pointerEvents={showActions ? "auto" : "none"}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Archive ${title}`}
            onHoverIn={() => setActionsHovered(true)}
            onHoverOut={() => setActionsHovered(false)}
            onPress={requestArchive}
            style={styles.iconButton}
          >
            <Icon name="Archive" size={14} color={colors.foregroundMuted} />
          </Pressable>
          <Pressable
            ref={kebabRef}
            accessibilityRole="button"
            accessibilityLabel={`Actions for ${title}`}
            onHoverIn={() => setActionsHovered(true)}
            onHoverOut={() => setActionsHovered(false)}
            onPress={() => openMenu(kebabRef.current)}
            style={styles.iconButton}
          >
            <Icon name="EllipsisVertical" size={14} color={colors.foregroundMuted} />
          </Pressable>
        </View>
      ) : null}

      <ActionMenu
        anchor={menu}
        colors={colors}
        onClose={() => setMenu(null)}
        items={[
          { id: "rename", label: "Rename workspace", icon: "Pencil", onSelect: startRename },
          { id: "archive", label: "Archive", icon: "Archive", onSelect: requestArchive },
        ]}
      />

      <Modal title={`Archive "${title}"?`} open={confirming} onOpenChange={setConfirming}>
        <Modal.Content>
          <Text style={[styles.confirmText, { color: colors.foreground }]}>
            Archiving removes this worktree. Uncommitted changes and unpushed commits in it can be lost.
          </Text>
          {diff && (diff.additions > 0 || diff.deletions > 0) ? (
            <Text style={[styles.confirmText, { color: colors.statusWarning }]}>
              Uncommitted changes (+{diff.additions} −{diff.deletions})
            </Text>
          ) : null}
          <View style={styles.confirmButtons}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setConfirming(false)}
              style={[styles.button, { borderColor: colors.border }]}
            >
              <Text style={[styles.buttonText, { color: colors.foreground }]}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setConfirming(false);
                archive();
              }}
              style={[styles.button, { borderColor: colors.statusDanger, backgroundColor: colors.statusDanger }]}
            >
              <Text style={[styles.buttonText, { color: "#ffffff" }]}>Archive</Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "relative" },
  archiving: { opacity: 0.45 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  rowText: { flex: 1, minWidth: 0, gap: 3 },
  rowTitle: { fontSize: 14 },
  rowMeta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 },
  time: { fontSize: 12 },
  detail: { fontSize: 12, flexShrink: 1 },
  hidden: { opacity: 0 },
  actions: { position: "absolute", right: 8, top: 0, bottom: 0, flexDirection: "row", alignItems: "center", gap: 2 },
  iconButton: { width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  input: { fontSize: 14, borderWidth: 1, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  confirmText: { fontSize: 14, lineHeight: 20 },
  confirmButtons: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  button: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 6 },
  buttonText: { fontSize: 13, fontWeight: "600" },
});
