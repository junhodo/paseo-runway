/**
 * Helpers for workspace project identity, filtering, and display.
 * Paseo allows workspaces that belong to no project (`project: null`, `projectDisplayName: null`,
 * `projectRootPath: null`), so every project lookup falls back to a synthetic "No project" entry.
 */
export const NO_PROJECT_KEY = "__no_project__";
export const NO_PROJECT_TITLE = "No project";

const PROJECT_TITLE_SEPARATOR = "\u0000";

export interface ProjectOption {
  key: string;
  title: string;
  /** Set when two projects share a name: the folder that tells them apart. */
  detail?: string;
}

export interface WorkspaceProjectLike {
  project?: { key: string } | null;
  projectDisplayName?: string | null;
  projectRootPath?: string | null;
}

/** Stable key for grouping and filtering workspaces by project, including projectless ones. */
export function projectKeyOf(workspace: Pick<WorkspaceProjectLike, "project">): string {
  return workspace.project?.key ?? NO_PROJECT_KEY;
}

/** Display title for a workspace's project, falling back to "No project". */
export function projectTitleOf(workspace: Pick<WorkspaceProjectLike, "projectDisplayName">): string {
  return workspace.projectDisplayName || NO_PROJECT_TITLE;
}

/** True when the workspace belongs to one of the selected project keys, or no project filter is set. */
export function matchesProjectFilter(
  workspace: Pick<WorkspaceProjectLike, "project">,
  projects: readonly string[],
): boolean {
  if (projects.length === 0) return true;
  return projects.includes(projectKeyOf(workspace));
}

/** Group descriptor for `useProjectOptions`, packing the root path to disambiguate duplicate names. */
export function projectOptionGroupOf(workspace: WorkspaceProjectLike): { key: string; title: string } {
  if (!workspace.project) return { key: NO_PROJECT_KEY, title: NO_PROJECT_TITLE };
  return {
    key: workspace.project.key,
    title: `${projectTitleOf(workspace)}${PROJECT_TITLE_SEPARATOR}${workspace.projectRootPath ?? ""}`,
  };
}

function parentFolder(rootPath: string): string {
  const parts = rootPath.replace(/\/+$/, "").split("/");
  return parts.slice(-2, -1)[0] ?? rootPath;
}

/** Converts grouped workspace keys/titles into sorted project filter options, with "No project" last. */
export function toProjectOptions(groups: readonly { key: string; title?: string | null }[]): ProjectOption[] {
  const options = groups.map((group) => {
    const [title = group.key, rootPath = ""] = (group.title ?? group.key).split(PROJECT_TITLE_SEPARATOR);
    return { key: group.key, title, rootPath };
  });
  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.title, (counts.get(option.title) ?? 0) + 1);
  return options
    .map(({ key, title, rootPath }) => ({
      key,
      title,
      ...((counts.get(title) ?? 0) > 1 && rootPath ? { detail: parentFolder(rootPath) } : {}),
    }))
    .sort((a, b) => {
      if (a.key === NO_PROJECT_KEY && b.key !== NO_PROJECT_KEY) return 1;
      if (b.key === NO_PROJECT_KEY && a.key !== NO_PROJECT_KEY) return -1;
      return a.title.localeCompare(b.title) || (a.detail ?? "").localeCompare(b.detail ?? "");
    });
}

/** "[project] workspace", or just "workspace" when the workspace belongs to no project. */
export function formatWorkspaceWhere(
  workspace: { projectDisplayName?: string | null; title?: string | null; name: string } | null,
): string {
  if (!workspace) return "";
  const name = workspace.title || workspace.name;
  return workspace.projectDisplayName ? `[${workspace.projectDisplayName}] ${name}` : name;
}
