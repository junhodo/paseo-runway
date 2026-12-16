/**
 * Workspace label filter with both include and exclude. Paseo's built-in sidebar filter only
 * includes. Rules:
 *   1. A workspace with any excluded label is hidden.
 *   2. If any label is included, the workspace must carry at least one of them (OR, like Paseo).
 * The pseudo label UNLABELLED matches workspaces with no labels, in either list.
 */
export const UNLABELLED = "__unlabelled__";

export interface LabelFilter {
  include: string[];
  exclude: string[];
}

export const EMPTY_LABEL_FILTER: LabelFilter = { include: [], exclude: [] };

export type LabelMode = "off" | "include" | "exclude";

function labelKeys(labels: readonly string[]): string[] {
  return labels.length === 0 ? [UNLABELLED] : labels.map(normalizeLabel);
}

export function normalizeLabel(label: string): string {
  return label === UNLABELLED ? label : label.trim().toLowerCase();
}

export function matchesLabelFilter(labels: readonly string[], filter: LabelFilter): boolean {
  const keys = labelKeys(labels);
  const exclude = new Set(filter.exclude.map(normalizeLabel));
  if (keys.some((key) => exclude.has(key))) return false;
  if (filter.include.length === 0) return true;
  const include = new Set(filter.include.map(normalizeLabel));
  return keys.some((key) => include.has(key));
}

export function labelMode(filter: LabelFilter, label: string): LabelMode {
  const key = normalizeLabel(label);
  if (filter.include.some((item) => normalizeLabel(item) === key)) return "include";
  if (filter.exclude.some((item) => normalizeLabel(item) === key)) return "exclude";
  return "off";
}

/** One tap cycles a chip: off → include → exclude → off. */
export function cycleLabel(filter: LabelFilter, label: string): LabelFilter {
  const key = normalizeLabel(label);
  const mode = labelMode(filter, label);
  const include = filter.include.filter((item) => normalizeLabel(item) !== key);
  const exclude = filter.exclude.filter((item) => normalizeLabel(item) !== key);
  if (mode === "off") return { include: [...include, key], exclude };
  if (mode === "include") return { include, exclude: [...exclude, key] };
  return { include, exclude };
}

export function isFilterActive(filter: LabelFilter): boolean {
  return filter.include.length > 0 || filter.exclude.length > 0;
}
