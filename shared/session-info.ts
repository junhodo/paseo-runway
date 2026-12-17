/**
 * Facts about a session, read from its conversation: the issues and chat threads it mentions, what
 * the task is, and your last message. Pure functions, so the server and the tests share them.
 */

export interface SessionLink {
  /** Short text to show: "SEA-291", "#123", "Slack thread". */
  label: string;
  url: string;
  /** Where the link points: Linear, GitHub, Slack, Discord. */
  source: string;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  text: string;
}

/** The longest stretch of a message the panel shows. */
export const MESSAGE_PREVIEW_CHARS = 400;
export const SUMMARY_CHARS = 240;
/** Your first message stands in for a summary only as a short opening. */
export const FIRST_MESSAGE_CHARS = 120;
/** Lists stay short: the most recent mentions first. */
const MAX_LINKS = 5;

const LINEAR_URL = /https:\/\/linear\.app\/([\w-]+)\/issue\/([A-Z][A-Z0-9]{0,9}-\d{1,6})(?:\/[\w-]*)?/g;
const GITHUB_URL = /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(pull|issues)\/(\d+)/g;
const SLACK_URL = /https:\/\/[\w-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d+)(?:\?[^\s)>\]"'`]*)?/g;
const DISCORD_URL = /https:\/\/(?:www\.)?discord(?:app)?\.com\/channels\/\d+\/\d+(?:\/\d+)?/g;
/** A bare issue id. Only trusted when the same prefix also appears in a Linear link. */
const ISSUE_ID = /\b([A-Z][A-Z0-9]{0,9})-(\d{1,6})\b/g;

interface Found {
  link: SessionLink;
  /** Position across the whole conversation; later mentions win. */
  at: number;
}

function addFound(found: Map<string, Found>, key: string, link: SessionLink, at: number): void {
  const previous = found.get(key);
  if (!previous || previous.at < at) found.set(key, { link, at });
}

function newestFirst(found: Map<string, Found>): SessionLink[] {
  return [...found.values()]
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_LINKS)
    .map((item) => item.link);
}

/** Issues (Linear, GitHub) and chat threads (Slack, Discord) mentioned anywhere, newest first. */
export function findLinks(messages: readonly ConversationMessage[]): { issues: SessionLink[]; threads: SessionLink[] } {
  const issues = new Map<string, Found>();
  const threads = new Map<string, Found>();
  /** Linear workspace slug per issue prefix, so bare ids can link. */
  const linearTeams = new Map<string, string>();
  let offset = 0;
  const positioned = messages.map((message) => {
    const start = offset;
    offset += message.text.length + 1;
    return { text: message.text, start };
  });

  for (const { text, start } of positioned) {
    for (const match of text.matchAll(LINEAR_URL)) {
      const [, workspace, id] = match;
      linearTeams.set(id.split("-")[0], workspace);
      addFound(issues, id, { label: id, url: `https://linear.app/${workspace}/issue/${id}`, source: "Linear" }, start + (match.index ?? 0));
    }
    for (const match of text.matchAll(GITHUB_URL)) {
      const [url, owner, repo, kind, number] = match;
      const label = `${repo}#${number}`;
      addFound(issues, `${owner}/${repo}#${number}`, { label, url, source: kind === "pull" ? "GitHub PR" : "GitHub" }, start + (match.index ?? 0));
    }
    for (const match of text.matchAll(SLACK_URL)) {
      const [url, channel, ts] = match;
      addFound(threads, `${channel}/${ts}`, { label: `Slack · ${channel}`, url, source: "Slack" }, start + (match.index ?? 0));
    }
    for (const match of text.matchAll(DISCORD_URL)) {
      addFound(threads, match[0], { label: "Discord thread", url: match[0], source: "Discord" }, start + (match.index ?? 0));
    }
  }

  for (const { text, start } of positioned) {
    for (const match of text.matchAll(ISSUE_ID)) {
      const [id, prefix] = match;
      const workspace = linearTeams.get(prefix);
      if (!workspace) continue;
      addFound(issues, id, { label: id, url: `https://linear.app/${workspace}/issue/${id}`, source: "Linear" }, start + (match.index ?? 0));
    }
  }

  return { issues: newestFirst(issues), threads: newestFirst(threads) };
}

/**
 * Sessions that end answers with "SEA-291은 … 작업입니다." already say what they are about. Takes
 * the newest such sentence.
 */
const TASK_SENTENCE = /(?:^|\n)\s*(?:[-*]\s*)?(?:\[[^\]]+\]\([^)]+\)|[A-Z][A-Z0-9]{0,9}-\d{1,6})[은는]\s+([^\n]+?작업입니다)/g;

export function findTaskSummary(messages: readonly ConversationMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== "assistant") continue;
    const matches = [...message.text.matchAll(TASK_SENTENCE)];
    const last = matches[matches.length - 1];
    if (last) return clip(stripMarkdown(last[1]), SUMMARY_CHARS);
  }
  return null;
}

/** One line of plain text, at most `limit` characters. */
export function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

/** Links, emphasis, and code marks removed, for one-line previews. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#>]/g, "")
    .trim();
}
