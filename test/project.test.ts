import assert from "node:assert/strict";
import { test } from "node:test";
import {
  NO_PROJECT_KEY,
  NO_PROJECT_TITLE,
  formatWorkspaceWhere,
  matchesProjectFilter,
  projectKeyOf,
  projectOptionGroupOf,
  projectTitleOf,
  toProjectOptions,
} from "../shared/project.ts";

test("workspaces without a project fall back to the synthetic No project key and title", () => {
  assert.equal(projectKeyOf({ project: null }), NO_PROJECT_KEY);
  assert.equal(projectKeyOf({ project: undefined }), NO_PROJECT_KEY);
  assert.equal(projectKeyOf({ project: { key: "host:project:1" } }), "host:project:1");
  assert.equal(projectTitleOf({ projectDisplayName: null }), NO_PROJECT_TITLE);
  assert.equal(projectTitleOf({ projectDisplayName: "" }), NO_PROJECT_TITLE);
  assert.equal(projectTitleOf({ projectDisplayName: "plugbear" }), "plugbear");
});

test("project filter includes projectless workspaces by default and lets users filter them explicitly", () => {
  const noProject = { project: null };
  const alpha = { project: { key: "host:project:alpha" } };

  assert.equal(matchesProjectFilter(noProject, []), true);
  assert.equal(matchesProjectFilter(alpha, []), true);

  assert.equal(matchesProjectFilter(noProject, ["host:project:alpha"]), false);
  assert.equal(matchesProjectFilter(alpha, ["host:project:alpha"]), true);

  assert.equal(matchesProjectFilter(noProject, [NO_PROJECT_KEY]), true);
  assert.equal(matchesProjectFilter(alpha, [NO_PROJECT_KEY]), false);

  assert.equal(matchesProjectFilter(noProject, ["host:project:alpha", NO_PROJECT_KEY]), true);
  assert.equal(matchesProjectFilter(alpha, ["host:project:alpha", NO_PROJECT_KEY]), true);
});

test("project options include No project at the end and still disambiguate duplicate project names", () => {
  const groups = [
    projectOptionGroupOf({ project: null, projectDisplayName: null, projectRootPath: null }),
    projectOptionGroupOf({ project: { key: "h:p:2" }, projectDisplayName: "app", projectRootPath: "/work/team-b/app" }),
    projectOptionGroupOf({ project: { key: "h:p:1" }, projectDisplayName: "app", projectRootPath: "/work/team-a/app" }),
    projectOptionGroupOf({ project: { key: "h:p:3" }, projectDisplayName: "zebra", projectRootPath: "/work/zebra" }),
  ];

  assert.deepEqual(toProjectOptions(groups), [
    { key: "h:p:1", title: "app", detail: "team-a" },
    { key: "h:p:2", title: "app", detail: "team-b" },
    { key: "h:p:3", title: "zebra" },
    { key: NO_PROJECT_KEY, title: NO_PROJECT_TITLE },
  ]);
});

test("a real project literally named No project gets folder detail while the synthetic one stays plain", () => {
  const groups = [
    projectOptionGroupOf({ project: null, projectDisplayName: null, projectRootPath: null }),
    projectOptionGroupOf({ project: { key: "h:p:real" }, projectDisplayName: "No project", projectRootPath: "/work/repos/No project" }),
  ];

  assert.deepEqual(toProjectOptions(groups), [
    { key: "h:p:real", title: "No project", detail: "repos" },
    { key: NO_PROJECT_KEY, title: NO_PROJECT_TITLE },
  ]);
});

test("whereLine omits brackets when a workspace has no project", () => {
  assert.equal(formatWorkspaceWhere({ projectDisplayName: "plugbear", title: "Auth fix", name: "auth-fix" }), "[plugbear] Auth fix");
  assert.equal(formatWorkspaceWhere({ projectDisplayName: "plugbear", title: null, name: "auth-fix" }), "[plugbear] auth-fix");
  assert.equal(formatWorkspaceWhere({ projectDisplayName: null, title: "Scratch", name: "scratch" }), "Scratch");
  assert.equal(formatWorkspaceWhere({ projectDisplayName: null, title: null, name: "scratch" }), "scratch");
  assert.equal(formatWorkspaceWhere(null), "");
});
