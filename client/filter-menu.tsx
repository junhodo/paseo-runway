import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View, type PressableStateCallbackType } from "react-native";
import { GROUP_MODE, TITLE_SOURCE, WORKSPACE_SORT, type ShowItemKey, type ShowItems, type WorkspaceLabel } from "../shared/contracts";
import { UNLABELLED, cycleLabel, isFilterActive, labelMode, type LabelFilter } from "../shared/label-filter";
import { NO_PROJECT_KEY } from "../shared/project";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTION,
  SHORTCUT_LABELS,
  comboOf,
  formatCombo,
  isUsableCombo,
  rebind,
  type ShortcutAction,
  type ShortcutBindings,
} from "../shared/shortcuts";
import { labelColor, type ThemeColors } from "./common";
import { isMac, setRecordingShortcut, type KeyEventLike, type KeyTarget } from "./queue-keyboard";
import type { ProjectOption } from "./queue-hooks";

const MENU_WIDTH = 230;
const SUBMENU_WIDTH = 260;
const GAP = 4;
const EDGE = 8;

export interface FilterValues {
  labelFilter: LabelFilter;
  projectFilter: string[];
  showSubAgents: boolean;
  groupMode: GroupMode;
  workspaceSort: WorkspaceSort;
  titleSource: TitleSource;
  showItems: ShowItems;
  showBackground: boolean;
  summarizeTasks: boolean;
  shortcuts: ShortcutBindings;
}

type GroupMode = (typeof GROUP_MODE)[keyof typeof GROUP_MODE];
type WorkspaceSort = (typeof WORKSPACE_SORT)[keyof typeof WORKSPACE_SORT];
type TitleSource = (typeof TITLE_SOURCE)[keyof typeof TITLE_SOURCE];

const GROUP_OPTIONS = [
  { value: GROUP_MODE.project, label: "Project" },
  { value: GROUP_MODE.status, label: "Status" },
] as const;
const SORT_OPTIONS = [
  { value: WORKSPACE_SORT.created, label: "Created" },
  { value: WORKSPACE_SORT.lastPrompt, label: "Last prompt" },
] as const;
const TITLE_OPTIONS = [
  { value: TITLE_SOURCE.title, label: "Title" },
  { value: TITLE_SOURCE.branch, label: "Branch name" },
] as const;
const SHOW_OPTIONS: readonly { key: ShowItemKey; label: string }[] = [
  { key: "branch", label: "Branch" },
  { key: "project", label: "Project" },
  { key: "host", label: "Host" },
  { key: "labels", label: "Labels" },
  { key: "diff", label: "Diff stats" },
  { key: "timestamp", label: "Last activity" },
];

interface FilterMenuButtonProps {
  colors: ThemeColors;
  values: FilterValues | null;
  projects: readonly ProjectOption[];
  labels: readonly WorkspaceLabel[];
  /** The device has a keyboard: show the Shortcuts submenu. */
  keyboard?: boolean;
  onChange(patch: Partial<FilterValues>): void;
}

export interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Submenu = "grouping" | "sort" | "title" | "show" | "projects" | "labels" | "shortcuts" | null;
const SUBMENU_TITLES: Readonly<Record<NonNullable<Submenu>, string>> = {
  grouping: "Grouping",
  sort: "Sort",
  title: "Title",
  show: "Show",
  projects: "Projects",
  labels: "Labels",
  shortcuts: "Shortcuts",
};

/** The sliders icon and its dropdown, shaped like Paseo's own workspace display menu. */
export function FilterMenuButton({ colors, values, projects, labels, keyboard, onChange }: FilterMenuButtonProps) {
  const ref = useRef<View>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const active = !!values && (isFilterActive(values.labelFilter) || values.projectFilter.length > 0);

  const open = () => ref.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  const close = () => setAnchor(null);

  return (
    <>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel="Filter"
        onPress={open}
        style={(state) => [styles.trigger, (isHovered(state) || anchor) && { backgroundColor: colors.surface2 }]}
      >
        <Icon name="SlidersHorizontal" size={15} color={active ? colors.accent : colors.foregroundMuted} />
        {active ? <View style={[styles.triggerDot, { backgroundColor: colors.accent }]} /> : null}
      </Pressable>
      <Modal transparent visible={!!anchor && !!values} animationType="none" onRequestClose={close}>
        <Pressable accessibilityLabel="Close filter" style={StyleSheet.absoluteFill} onPress={close} />
        {anchor && values ? (
          <MenuPanel anchor={anchor} colors={colors} values={values} projects={projects} labels={labels} keyboard={keyboard} onChange={onChange} />
        ) : null}
      </Modal>
    </>
  );
}

export function isHovered(state: PressableStateCallbackType): boolean {
  return (state as PressableStateCallbackType & { hovered?: boolean }).hovered === true;
}

interface MenuPanelProps {
  anchor: Anchor;
  colors: ThemeColors;
  values: FilterValues;
  projects: readonly ProjectOption[];
  labels: readonly WorkspaceLabel[];
  keyboard?: boolean;
  onChange(patch: Partial<FilterValues>): void;
}

function MenuPanel({ anchor, colors, values, projects, labels, keyboard, onChange }: MenuPanelProps) {
  const [submenu, setSubmenu] = useState<Submenu>(null);
  const [rowTops, setRowTops] = useState<Record<string, number>>({});
  const [subHeight, setSubHeight] = useState(0);
  const window = Dimensions.get("window");
  const left = Math.max(EDGE, Math.min(anchor.x + anchor.width - MENU_WIDTH, window.width - MENU_WIDTH - EDGE));
  const top = anchor.y + anchor.height + GAP;
  // Fly out to the right like Paseo's menu; drill down in place when there is no room.
  const flyout = left + MENU_WIDTH + GAP + SUBMENU_WIDTH + EDGE <= window.width;

  const { labelFilter, projectFilter } = values;
  const shownLabels = labelFilter.include.length;
  const hiddenLabels = labelFilter.exclude.length;
  const labelSummary = [shownLabels ? `${shownLabels} only` : "", hiddenLabels ? `${hiddenLabels} hidden` : ""].filter(Boolean).join(", ");
  const anyFilter = isFilterActive(labelFilter) || projectFilter.length > 0;
  const labelOf = (options: readonly { value: string; label: string }[], value: string) =>
    options.find((option) => option.value === value)?.label ?? value;

  const panelStyle = [styles.panel, { backgroundColor: colors.surface1, borderColor: colors.border }];
  const choose = <Value extends string>(options: readonly { value: Value; label: string }[], current: Value, pick: (value: Value) => void) =>
    options.map((option) => (
      <MenuRow key={option.value} colors={colors} label={option.label} checked={option.value === current} onPress={() => pick(option.value)} />
    ));
  const submenuBody =
    submenu === "grouping" ? (
      choose(GROUP_OPTIONS, values.groupMode, (groupMode) => onChange({ groupMode }))
    ) : submenu === "sort" ? (
      choose(SORT_OPTIONS, values.workspaceSort, (workspaceSort) => onChange({ workspaceSort }))
    ) : submenu === "title" ? (
      choose(TITLE_OPTIONS, values.titleSource, (titleSource) => onChange({ titleSource }))
    ) : submenu === "show" ? (
      SHOW_OPTIONS.map((option) => (
        <MenuRow
          key={option.key}
          colors={colors}
          label={option.label}
          checked={values.showItems[option.key]}
          onPress={() => onChange({ showItems: { ...values.showItems, [option.key]: !values.showItems[option.key] } })}
        />
      ))
    ) : submenu === "projects" ? (
      <ProjectList colors={colors} projects={projects} selected={projectFilter} onChange={(projectFilter) => onChange({ projectFilter })} />
    ) : submenu === "labels" ? (
      <LabelList colors={colors} labels={labels} filter={labelFilter} onChange={(labelFilter) => onChange({ labelFilter })} />
    ) : submenu === "shortcuts" ? (
      <ShortcutList colors={colors} bindings={values.shortcuts} onChange={(shortcuts) => onChange({ shortcuts })} />
    ) : null;

  if (submenu && !flyout) {
    return (
      <View style={[panelStyle, { left, top, width: MENU_WIDTH, maxHeight: window.height - top - EDGE }]}>
        <MenuRow colors={colors} icon="ChevronLeft" label={SUBMENU_TITLES[submenu]} onPress={() => setSubmenu(null)} />
        <Divider colors={colors} />
        <ScrollView>{submenuBody}</ScrollView>
      </View>
    );
  }

  const opener = (id: NonNullable<Submenu>, value?: string) => (
    <View key={id} onLayout={(event) => setRowTops((tops) => ({ ...tops, [id]: event.nativeEvent.layout.y }))}>
      <MenuRow
        colors={colors}
        label={SUBMENU_TITLES[id]}
        value={value}
        submenu
        open={submenu === id}
        onHover={() => flyout && setSubmenu(id)}
        // With a flyout, hovering already opened it; a click must not close it again.
        onPress={() => setSubmenu(flyout ? id : submenu === id ? null : id)}
      />
    </View>
  );
  const toggle = (label: string, checked: boolean, onPress: () => void) => (
    <MenuRow colors={colors} label={label} checked={checked} onHover={() => setSubmenu(null)} onPress={onPress} />
  );

  // Line up with the row, but move up when the flyout would run past the bottom of the window.
  const subTop = Math.max(EDGE, Math.min(top + (rowTops[submenu ?? ""] ?? 0) - styles.panel.paddingVertical, window.height - subHeight - EDGE));
  return (
    <>
      <View style={[panelStyle, { left, top, width: MENU_WIDTH }]}>
        {opener("grouping", labelOf(GROUP_OPTIONS, values.groupMode))}
        {opener("sort", labelOf(SORT_OPTIONS, values.workspaceSort))}
        {opener("title", labelOf(TITLE_OPTIONS, values.titleSource))}
        {opener("show")}
        <Divider colors={colors} />
        {opener("projects", projectFilter.length ? `${projectFilter.length} selected` : "All")}
        {opener("labels", labelSummary)}
        <Divider colors={colors} />
        {toggle("Show background", values.showBackground, () => onChange({ showBackground: !values.showBackground }))}
        {toggle("Show sub-agents in queue", values.showSubAgents, () => onChange({ showSubAgents: !values.showSubAgents }))}
        {toggle("Summarize tasks with Claude", values.summarizeTasks, () => onChange({ summarizeTasks: !values.summarizeTasks }))}
        {keyboard ? (
          <>
            <Divider colors={colors} />
            {opener("shortcuts")}
          </>
        ) : null}
        {anyFilter ? (
          <>
            <Divider colors={colors} />
            <MenuRow
              colors={colors}
              label="Clear filters"
              muted
              onHover={() => setSubmenu(null)}
              onPress={() => onChange({ labelFilter: { include: [], exclude: [] }, projectFilter: [] })}
            />
          </>
        ) : null}
      </View>
      {submenu && flyout ? (
        <View
          style={[
            panelStyle,
            { left: left + MENU_WIDTH + GAP, top: subTop, width: SUBMENU_WIDTH, maxHeight: window.height - 2 * EDGE },
          ]}
          onLayout={(event) => setSubHeight(event.nativeEvent.layout.height)}
        >
          <ScrollView>{submenuBody}</ScrollView>
        </View>
      ) : null}
    </>
  );
}

interface MenuRowProps {
  colors: ThemeColors;
  label: string;
  value?: string;
  icon?: string;
  /** A dot or badge before the label. */
  leading?: ReactNode;
  detail?: string;
  submenu?: boolean;
  open?: boolean;
  checked?: boolean;
  /** Shown instead of the check: the label is hidden by the filter. */
  excluded?: boolean;
  muted?: boolean;
  onHover?(): void;
  onPress(): void;
}

export function MenuRow(props: MenuRowProps) {
  const { colors, label, value, icon, leading, detail, submenu, open, checked, excluded, muted } = props;
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityState={{ checked: checked || excluded ? true : undefined, expanded: submenu ? !!open : undefined }}
      accessibilityLabel={excluded ? `${label}: hidden` : checked ? `${label}: selected` : label}
      onHoverIn={props.onHover}
      onPress={props.onPress}
      style={(state) => [styles.row, (isHovered(state) || open) && { backgroundColor: colors.surface2 }]}
    >
      {icon ? <Icon name={icon} size={14} color={colors.foregroundMuted} /> : null}
      {leading}
      <Text
        numberOfLines={1}
        style={[
          styles.rowLabel,
          { color: muted || excluded ? colors.foregroundMuted : colors.foreground },
          excluded && styles.struck,
        ]}
      >
        {label}
        {detail ? <Text style={{ color: colors.foregroundMuted }}>{`  ${detail}`}</Text> : null}
      </Text>
      {value ? (
        <Text numberOfLines={1} style={[styles.rowValue, { color: colors.foregroundMuted }]}>
          {value}
        </Text>
      ) : null}
      {submenu ? <Icon name="ChevronRight" size={14} color={colors.foregroundMuted} /> : null}
      {checked ? <Icon name="Check" size={14} color={colors.foreground} /> : null}
      {excluded ? <Icon name="EyeOff" size={14} color={colors.statusDanger} /> : null}
    </Pressable>
  );
}

export function Divider({ colors }: { colors: ThemeColors }) {
  return <View style={[styles.divider, { backgroundColor: colors.border }]} />;
}

function ProjectBadge({ title, colors, noProject }: { title: string; colors: ThemeColors; noProject?: boolean }) {
  return (
    <View style={[styles.badge, { backgroundColor: colors.surface2 }]}>
      {noProject ? (
        <Icon name="Folder" size={10} color={colors.foregroundMuted} />
      ) : (
        <Text style={[styles.badgeText, { color: colors.foregroundMuted }]}>{title.charAt(0).toUpperCase()}</Text>
      )}
    </View>
  );
}

interface ProjectListProps {
  colors: ThemeColors;
  projects: readonly ProjectOption[];
  selected: readonly string[];
  onChange(next: string[]): void;
}

function ProjectList({ colors, projects, selected, onChange }: ProjectListProps) {
  return (
    <>
      <MenuRow colors={colors} label="All projects" checked={selected.length === 0} onPress={() => onChange([])} />
      {projects.map((project) => {
        const on = selected.includes(project.key);
        return (
          <MenuRow
            key={project.key}
            colors={colors}
            label={project.title}
            detail={project.detail}
            leading={<ProjectBadge title={project.title} colors={colors} noProject={project.key === NO_PROJECT_KEY} />}
            checked={on}
            onPress={() => onChange(on ? selected.filter((key) => key !== project.key) : [...selected, project.key])}
          />
        );
      })}
    </>
  );
}

interface LabelListProps {
  colors: ThemeColors;
  labels: readonly WorkspaceLabel[];
  filter: LabelFilter;
  onChange(next: LabelFilter): void;
}

/** Click once to show only that label, again to hide it, again to clear. */
function LabelList({ colors, labels, filter, onChange }: LabelListProps) {
  const rows: WorkspaceLabel[] = [...labels, { name: UNLABELLED, color: null }];
  return (
    <>
      {rows.map((label) => {
        const mode = labelMode(filter, label.name);
        const isNone = label.name === UNLABELLED;
        return (
          <MenuRow
            key={label.name}
            colors={colors}
            label={isNone ? "No label" : label.name}
            leading={
              <View
                style={[
                  styles.dot,
                  isNone
                    ? { borderWidth: 1, borderColor: colors.foregroundMuted }
                    : { backgroundColor: labelColor(label.color, colors) },
                ]}
              />
            }
            checked={mode === "include"}
            excluded={mode === "exclude"}
            onPress={() => onChange(cycleLabel(filter, label.name))}
          />
        );
      })}
      <Divider colors={colors} />
      <Text style={[styles.hint, { color: colors.foregroundMuted }]}>Click: show only → hide → off</Text>
    </>
  );
}

interface ShortcutListProps {
  colors: ThemeColors;
  bindings: ShortcutBindings;
  onChange(next: ShortcutBindings): void;
}

/** Click a shortcut, then press the new keys. Esc cancels; Backspace or Delete turns it off. */
function ShortcutList({ colors, bindings, onChange }: ShortcutListProps) {
  const [recordingFor, setRecordingFor] = useState<ShortcutAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef({ bindings, onChange });
  latest.current = { bindings, onChange };
  const mac = isMac();

  useEffect(() => {
    const target = globalThis as unknown as KeyTarget;
    if (!recordingFor || !target.addEventListener || !target.removeEventListener) return;
    setRecordingShortcut(true);
    const onKeyDown = (event: KeyEventLike) => {
      event.preventDefault();
      event.stopPropagation();
      const bare = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
      if (bare && event.key === "Escape") {
        setRecordingFor(null);
        return;
      }
      if (bare && (event.key === "Backspace" || event.key === "Delete")) {
        latest.current.onChange(rebind(latest.current.bindings, recordingFor, null));
        setRecordingFor(null);
        return;
      }
      const combo = comboOf(event);
      if (!combo) return;
      if (!isUsableCombo(combo)) {
        setProblem(`${formatCombo(combo, mac)} types text. Add ${mac ? "⌃, ⌥, or ⌘" : "Ctrl or Alt"}.`);
        return;
      }
      latest.current.onChange(rebind(latest.current.bindings, recordingFor, combo));
      setRecordingFor(null);
    };
    target.addEventListener("keydown", onKeyDown, true);
    return () => {
      target.removeEventListener?.("keydown", onKeyDown, true);
      setRecordingShortcut(false);
    };
  }, [recordingFor, mac]);

  const isDefault = Object.values(SHORTCUT_ACTION).every((action) => bindings[action] === DEFAULT_SHORTCUTS[action]);
  return (
    <>
      {Object.values(SHORTCUT_ACTION).map((action) => {
        const combo = bindings[action];
        const recording = recordingFor === action;
        return (
          <MenuRow
            key={action}
            colors={colors}
            label={SHORTCUT_LABELS[action]}
            value={recording ? "Press keys…" : combo ? formatCombo(combo, mac) : "Off"}
            open={recording}
            onPress={() => {
              setProblem(null);
              setRecordingFor(recording ? null : action);
            }}
          />
        );
      })}
      <Divider colors={colors} />
      <MenuRow
        colors={colors}
        label="Reset to defaults"
        muted={isDefault}
        onPress={() => {
          setProblem(null);
          setRecordingFor(null);
          onChange({ ...DEFAULT_SHORTCUTS });
        }}
      />
      <Text style={[styles.hint, { color: problem ? colors.statusDanger : colors.foregroundMuted }]}>
        {problem ?? (recordingFor ? "Esc: cancel · Backspace: turn off" : "Click a shortcut, then press new keys")}
      </Text>
    </>
  );
}

export interface ActionItem {
  id: string;
  label: string;
  icon: string;
  /** Shown on the right, e.g. a keyboard shortcut. */
  hint?: string;
  onSelect(): void;
}

const ACTION_MENU_WIDTH = 210;
const ACTION_ROW_HEIGHT = 30;
const MENU_CLOSE_DELAY_MS = 60;

/** A small dropdown under (or above, near the bottom) an anchor, like Paseo's row menus. */
export function ActionMenu({ anchor, colors, items, onClose }: { anchor: Anchor | null; colors: ThemeColors; items: readonly ActionItem[]; onClose(): void }) {
  const window = Dimensions.get("window");
  const height = items.length * ACTION_ROW_HEIGHT + 10;
  const below = anchor ? anchor.y + anchor.height + GAP : 0;
  const top = anchor ? (below + height + EDGE > window.height ? Math.max(EDGE, anchor.y - height - GAP) : below) : 0;
  const left = anchor ? Math.max(EDGE, Math.min(anchor.x + anchor.width - ACTION_MENU_WIDTH, window.width - ACTION_MENU_WIDTH - EDGE)) : 0;
  return (
    <Modal transparent visible={!!anchor} animationType="none" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={onClose} />
      {anchor ? (
        <View style={[styles.panel, { backgroundColor: colors.surface1, borderColor: colors.border, left, top, width: ACTION_MENU_WIDTH }]}>
          {items.map((item) => (
            <MenuRow
              key={item.id}
              colors={colors}
              icon={item.icon}
              label={item.label}
              value={item.hint}
              onPress={() => {
                onClose();
                // After the menu is gone, so the menu's focus restore cannot steal focus from what the item opens.
                setTimeout(item.onSelect, MENU_CLOSE_DELAY_MS);
              }}
            />
          ))}
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  trigger: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 28, height: 28, paddingHorizontal: 6, borderRadius: 6, justifyContent: "center" },
  triggerDot: { position: "absolute", top: 4, right: 4, width: 6, height: 6, borderRadius: 3 },
  panel: {
    position: "absolute",
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 4,
    paddingHorizontal: 4,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 5 },
  rowLabel: { flex: 1, fontSize: 13 },
  rowValue: { fontSize: 13, maxWidth: 110 },
  struck: { textDecorationLine: "line-through" },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4, marginHorizontal: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  badge: { width: 16, height: 16, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 10, fontWeight: "700" },
  hint: { fontSize: 11, paddingHorizontal: 8, paddingVertical: 4 },
});
