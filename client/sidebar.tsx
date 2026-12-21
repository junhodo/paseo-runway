import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { useSettings, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from "react-native";
import {
  DEFAULT_SHOW_ITEMS,
  GROUP_MODE,
  QUEUE_VIEW,
  SIDEBAR_TAB,
  TITLE_SOURCE,
  WORKSPACE_SORT,
  runwaySettings,
  type QueueItem,
  type ShowItems,
  type WorkspaceLabel,
} from "../shared/contracts";
import type { LabelFilter } from "../shared/label-filter";
import { NO_PROJECT_KEY, projectKeyOf, projectTitleOf } from "../shared/project";
import { CountBadge, useLabels, useNow, type ThemeColors } from "./common";
import { FilterMenuButton } from "./filter-menu";
import {
  scopeOf,
  useProjectOptions,
  useQueueActions,
  useSeenLabels,
  useVisibleQueue,
  workspacePasses,
  type VisibleQueue,
} from "./queue-hooks";
import { shortcutHints, useQueueShortcut } from "./queue-keyboard";
import { LaterPrompt } from "./later-prompt";
import { DEFAULT_SHORTCUTS } from "../shared/shortcuts";
import { setActiveSession } from "./active-session";
import { QueueRow, type OpenSession } from "./queue-row";
import { WorkspaceRow } from "./workspace-row";

type Values = Extract<ReturnType<typeof useSettings<typeof runwaySettings.schema>>, { status: "ready" }>["values"];



interface TabButtonProps {
  title: string;
  count?: number;
  active: boolean;
  colors: ThemeColors;
  small?: boolean;
  onPress(): void;
}

export function TabButton({ title, count, active, colors, small, onPress }: TabButtonProps) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.tab, { borderColor: active ? colors.foreground : "transparent" }]}
    >
      <Text style={[small ? styles.tabTextSmall : styles.tabText, { color: active ? colors.foreground : colors.foregroundMuted }]}>
        {title}
      </Text>
      {count !== undefined && count > 0 ? (
        <View style={[styles.count, { backgroundColor: active ? colors.foreground : colors.surface2 }]}>
          <Text style={[styles.countText, { color: active ? colors.surface0 : colors.foregroundMuted }]}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const isLive = (workspace: PluginWorkspaceSnapshot) => !workspace.background && !workspace.archivingAt;

/**
 * Replaces Paseo's workspace list with two tabs: the queue, and workspaces by project.
 * One filter (projects + labels) applies to both. Chosen in Settings → Appearance → Sidebar.
 */
export function QueueSidebar(props: PluginSidebarViewProps) {
  const colors = props.theme.colors;
  const settings = useSettings(runwaySettings);
  const now = useNow();
  const values = settings.status === "ready" ? settings.values : null;
  const scope = scopeOf(values);
  const labels = useLabels(useSeenLabels());
  const projects = useProjectOptions();
  const visible = useVisibleQueue(scope, now);
  const { agent: activeAgent, workspace: activeWorkspace } = props.active;
  useEffect(() => setActiveSession({ agent: activeAgent, workspace: activeWorkspace }), [activeAgent, activeWorkspace]);

  const save = (patch: Partial<Values>) => {
    if (values && settings.status === "ready") void settings.save({ ...values, ...patch }, settings.revision);
  };
  const tab = values?.sidebarTab ?? SIDEBAR_TAB.queue;

  return (
    <View style={styles.sidebar}>
      <View style={styles.header}>
        <TabButton
          small
          title="Queue"
          count={visible.waiting}
          active={tab === SIDEBAR_TAB.queue}
          colors={colors}
          onPress={() => save({ sidebarTab: SIDEBAR_TAB.queue })}
        />
        <TabButton
          small
          title="Workspaces"
          active={tab === SIDEBAR_TAB.workspaces}
          colors={colors}
          onPress={() => save({ sidebarTab: SIDEBAR_TAB.workspaces })}
        />
        <View style={styles.spacer} />
        <View style={styles.filterSlot}>
          <FilterMenuButton colors={colors} values={values} projects={projects} labels={labels} keyboard={props.layout.platform === "web"} onChange={save} />
        </View>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {tab === SIDEBAR_TAB.queue ? (
          <QueueTab visible={visible} values={values} save={save} now={now} labels={labels} {...props} />
        ) : (
          <WorkspacesTab
            display={{
              groupMode: values?.groupMode ?? GROUP_MODE.project,
              workspaceSort: values?.workspaceSort ?? WORKSPACE_SORT.created,
              titleSource: values?.titleSource ?? TITLE_SOURCE.title,
              showItems: values?.showItems ?? DEFAULT_SHOW_ITEMS,
              showBackground: values?.showBackground ?? false,
            }}
            filter={scope.filter}
            projects={scope.projects}
            collapsed={values?.collapsedProjects ?? []}
            onToggleProject={(key) => {
              const collapsed = values?.collapsedProjects ?? [];
              save({ collapsedProjects: collapsed.includes(key) ? collapsed.filter((item) => item !== key) : [...collapsed, key] });
            }}
            waiting={visible.queuedByWorkspace}
            labels={labels}
            now={now}
            {...props}
          />
        )}
      </ScrollView>
    </View>
  );
}

interface QueueTabProps extends PluginSidebarViewProps {
  visible: VisibleQueue;
  values: Values | null;
  save(patch: Partial<Values>): void;
  now: Date;
  labels: readonly WorkspaceLabel[];
}

function QueueTab({ visible, values, save, now, labels, theme, layout, active, navigation }: QueueTabProps) {
  const colors = theme.colors;
  const actions = useQueueActions();
  const keyboard = layout.platform === "web";
  const bindings = values?.shortcuts ?? DEFAULT_SHORTCUTS;
  const [laterAsk, setLaterAsk] = useState<{ agentId: string; then: () => void } | null>(null);
  const askLater = useCallback((agentId: string, then: () => void) => setLaterAsk({ agentId, then }), []);
  useQueueShortcut({ enabled: keyboard && (values?.queueView ?? QUEUE_VIEW.queue) === QUEUE_VIEW.queue, bindings, askLater, visible, actions, active, navigation });
  const hints = useMemo(() => shortcutHints(bindings, keyboard), [bindings, keyboard]);
  const open = useMemo<OpenSession>(
    () => ({
      kind: "byRef",
      openAgent: (agent) => navigation.openAgent(agent.ref),
      openWorkspace: (workspace) => navigation.openWorkspace(workspace.ref),
    }),
    [navigation],
  );
  const view = values?.queueView ?? QUEUE_VIEW.queue;
  const rows = view === QUEUE_VIEW.queue ? visible.queue : visible.removed;
  const row = (item: QueueItem) => (
    <QueueRow
      key={item.agentId}
      compact
      item={item}
      agentRef={visible.agentRefs.get(item.agentId)}
      workspaceRef={visible.workspaceRefs.get(item.workspaceId ?? "")}
      colors={colors}
      actions={actions}
      open={open}
      active={active.agent?.id === item.agentId}
      hints={hints}
    />
  );
  const options = [
    { key: QUEUE_VIEW.queue, title: "In queue", count: visible.queue.length },
    { key: QUEUE_VIEW.removed, title: "Sleep", count: visible.removed.length },
  ] as const;

  return (
    <>
      <View style={styles.segment}>
        {options.map((option) => {
          const on = option.key === view;
          return (
            <Pressable
              key={option.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              onPress={() => save({ queueView: option.key })}
              style={[styles.segmentItem, on && { backgroundColor: colors.surface2 }]}
            >
              <Text style={[styles.segmentText, { color: on ? colors.foreground : colors.foregroundMuted }]}>
                {option.title} {option.count}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {!visible.ready ? (
        <Text style={[styles.empty, { color: colors.foregroundMuted }]}>Loading the queue…</Text>
      ) : rows.length === 0 ? (
        <Text style={[styles.empty, { color: colors.foregroundMuted }]}>
          {view === QUEUE_VIEW.queue ? "Queue is empty. Finished sessions land on top." : "No sleeping sessions."}
        </Text>
      ) : (
        rows.map(row)
      )}

      <LaterPrompt
        colors={colors}
        open={!!laterAsk}
        laterCombo={bindings.later}
        onClose={() => setLaterAsk(null)}
        onPick={(until) => {
          if (!laterAsk) return;
          actions.later(laterAsk.agentId, until);
          laterAsk.then();
        }}
      />
    </>
  );
}



/** Status groups in the stock sidebar's order. */
const STATUS_GROUPS: readonly { indicator: WorkspaceIndicator; title: string; tone: keyof ThemeColors }[] = [
  { indicator: "needs_input", title: "Needs input", tone: "statusWarning" },
  { indicator: "failed", title: "Failed", tone: "statusDanger" },
  { indicator: "attention", title: "Ready to review", tone: "statusSuccess" },
  { indicator: "running", title: "Working", tone: "accent" },
  { indicator: "done", title: "Done", tone: "foregroundMuted" },
];
const STATUS_KEY_PREFIX = "status:";

export interface WorkspaceDisplay {
  groupMode: (typeof GROUP_MODE)[keyof typeof GROUP_MODE];
  workspaceSort: (typeof WORKSPACE_SORT)[keyof typeof WORKSPACE_SORT];
  titleSource: (typeof TITLE_SOURCE)[keyof typeof TITLE_SOURCE];
  showItems: ShowItems;
  showBackground: boolean;
}

interface WorkspacesTabProps extends PluginSidebarViewProps {
  display: WorkspaceDisplay;
  filter: LabelFilter;
  projects: readonly string[];
  collapsed: readonly string[];
  onToggleProject(key: string): void;
  waiting: ReadonlyMap<string, number>;
  labels: readonly WorkspaceLabel[];
  now: Date;
}

function WorkspacesTab(props: WorkspacesTabProps) {
  const { display, filter, projects, collapsed, onToggleProject, waiting, labels, now, theme, layout, active, navigation } = props;
  const colors = theme.colors;
  const byStatus = display.groupMode === GROUP_MODE.status;
  const sortTime = (workspace: PluginWorkspaceSnapshot) =>
    Date.parse(
      (display.workspaceSort === WORKSPACE_SORT.lastPrompt ? workspace.lastPromptAt ?? workspace.createdAt : workspace.createdAt) ?? "",
    ) || 0;
  const unordered = useWorkspaces({
    where: (workspace) =>
      (display.showBackground || !workspace.background) && !workspace.archivingAt && workspacePasses(workspace, filter, projects),
    groupBy: (workspace) =>
      byStatus
        ? { key: `${STATUS_KEY_PREFIX}${workspace.indicator}`, title: workspace.indicator }
        : { key: projectKeyOf(workspace), title: projectTitleOf(workspace) },
    orderBy: (a, b) => {
      if (!!a.pinnedAt !== !!b.pinnedAt) return a.pinnedAt ? -1 : 1;
      return sortTime(b) - sortTime(a);
    },
  });
  const statusOf = (key: string) => STATUS_GROUPS.find((group) => `${STATUS_KEY_PREFIX}${group.indicator}` === key);
  const groups = byStatus
    ? [...unordered].sort((a, b) => STATUS_GROUPS.indexOf(statusOf(a.key)!) - STATUS_GROUPS.indexOf(statusOf(b.key)!))
    : unordered;
  if (groups.length === 0) {
    return <Text style={[styles.empty, { color: colors.foregroundMuted }]}>No workspaces match the filter.</Text>;
  }
  return (
    <>
      {groups.map((group) => {
        const status = byStatus ? statusOf(group.key) : undefined;
        const title = status?.title ?? group.title ?? "Project";
        const folded = collapsed.includes(group.key);
        const waitingInProject = group.items.reduce((sum, ref) => sum + (waiting.get(ref.id) ?? 0), 0);
        return (
          <View key={group.key} style={styles.group}>
            <ProjectHeader
              title={title}
              folded={folded}
              waiting={waitingInProject}
              workspaceCount={group.items.length}
              firstWorkspace={group.items[0]}
              colors={colors}
              alwaysShowAdd={layout.compact}
              isNoProject={!byStatus && group.key === NO_PROJECT_KEY}
              statusTone={status ? colors[status.tone] : undefined}
              onToggle={() => onToggleProject(group.key)}
              onAdd={(project) => navigation.openProject(project)}
            />
            {folded
              ? null
              : group.items.map((ref) => (
                  <WorkspaceRow
                    key={ref.key}
                    workspaceRef={ref}
                    colors={colors}
                    labels={labels}
                    now={now}
                    waiting={waiting.get(ref.id) ?? 0}
                    display={display}
                    compact={layout.compact}
                    active={active.workspace?.key === ref.key}
                    onPress={() => navigation.openWorkspace(ref)}
                  />
                ))}
          </View>
        );
      })}
    </>
  );
}

interface ProjectHeaderProps {
  title: string;
  folded: boolean;
  waiting: number;
  workspaceCount: number;
  /** Any workspace of the project: the project ref comes from its snapshot. */
  firstWorkspace: WorkspaceRef | undefined;
  colors: ThemeColors;
  /** Touch layouts have no hover, so the add button always shows. */
  alwaysShowAdd: boolean;
  /** True for the synthetic "No project" group: renders a folder icon instead of an initial. */
  isNoProject?: boolean;
  /** Set for a status group: a colored dot instead of the project initial, and no "+". */
  statusTone?: string;
  onToggle(): void;
  onAdd(project: ProjectRef): void;
}

/** Project row: tap to fold; "+" opens Paseo's New workspace screen for the project, like the stock sidebar. */
function ProjectHeader(props: ProjectHeaderProps) {
  const { title, folded, waiting, workspaceCount, colors, alwaysShowAdd } = props;
  const workspaceProject = useWorkspace(props.firstWorkspace ?? "")?.project ?? null;
  const project = props.statusTone ? null : workspaceProject;
  // Entering the nested button ends the row's hover on web, so the button tracks its own hover too.
  const [addHovered, setAddHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !folded }}
      accessibilityLabel={`${title}: ${folded ? "folded" : "open"}`}
      onPress={props.onToggle}
      style={(state) => [styles.projectRow, isHovered(state) && { backgroundColor: colors.surface2 }]}
    >
      {(state) => {
        const showAdd = alwaysShowAdd || addHovered || isHovered(state);
        return (
          <>
            {props.statusTone ? (
              <View style={styles.projectIcon}>
                <View style={[styles.statusDot, { backgroundColor: props.statusTone }]} />
              </View>
            ) : props.isNoProject ? (
              <View style={[styles.projectIcon, { backgroundColor: colors.surface2 }]}>
                <Icon name="Folder" size={12} color={colors.foregroundMuted} />
              </View>
            ) : (
              <View style={[styles.projectIcon, { backgroundColor: colors.surface2 }]}>
                <Text style={[styles.projectInitial, { color: colors.foregroundMuted }]}>{title.charAt(0).toUpperCase()}</Text>
              </View>
            )}
            <Text numberOfLines={1} style={[styles.projectText, { color: colors.foregroundMuted }]}>
              {title}
            </Text>
            {folded ? (
              <>
                <CountBadge count={waiting} colors={colors} />
                <Text style={[styles.time, { color: colors.foregroundMuted }]}>{workspaceCount}</Text>
              </>
            ) : null}
            {project ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`New workspace in ${title}`}
                onHoverIn={() => setAddHovered(true)}
                onHoverOut={() => setAddHovered(false)}
                onPress={() => props.onAdd(project)}
                style={[styles.addButton, !showAdd && styles.hidden, addHovered && { backgroundColor: colors.surface1 }]}
              >
                <Icon name="Plus" size={15} color={colors.foreground} />
              </Pressable>
            ) : null}
            <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={14} color={colors.foregroundMuted} />
          </>
        );
      }}
    </Pressable>
  );
}

function isHovered(state: PressableStateCallbackType): boolean {
  return (state as PressableStateCallbackType & { hovered?: boolean }).hovered === true;
}

const styles = StyleSheet.create({
  tab: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 6, borderBottomWidth: 2 },
  tabText: { fontSize: 15, fontWeight: "600" },
  tabTextSmall: { fontSize: 13, fontWeight: "600" },
  count: { minWidth: 20, paddingHorizontal: 6, borderRadius: 999, alignItems: "center" },
  countText: { fontSize: 11, fontWeight: "600", lineHeight: 18 },
  sidebar: { flex: 1 },
  header: { flexDirection: "row", alignItems: "flex-end", gap: 14, paddingHorizontal: 14, paddingTop: 8 },
  spacer: { flex: 1 },
  filterSlot: { marginBottom: 3 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 8, paddingVertical: 10, gap: 2 },
  segment: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingBottom: 6 },
  segmentItem: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  segmentText: { fontSize: 12, fontWeight: "500" },
  empty: { fontSize: 13, paddingHorizontal: 8, paddingVertical: 12 },
  importWrap: { paddingHorizontal: 6, paddingTop: 10 },
  group: { gap: 2, marginBottom: 10 },
  projectRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 },
  projectIcon: { width: 20, height: 20, borderRadius: 5, alignItems: "center", justifyContent: "center" },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  projectInitial: { fontSize: 11, fontWeight: "700" },
  projectText: { fontSize: 14, flex: 1 },
  addButton: { width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  hidden: { opacity: 0 },
  time: { fontSize: 12 },
});
