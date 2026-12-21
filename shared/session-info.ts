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

/** A message that names this many issues or more is a list (search results, a backlog), not work on each. */
const LIST_MIN_ISSUES = 4;
/** Separate non-list answers that must mention an issue before it counts as worked on. */
const ASSISTANT_MENTIONS_TO_COUNT = 2;

interface Mention {
  key: string;
  link: SessionLink;
  at: number;
}

/** What the conversation shows about one issue. */
interface Evidence {
  link: SessionLink;
  /** You named it. */
  byUser: boolean;
  /** A "SEA-291은 … 작업입니다" line names it. */
  taskLine: boolean;
  /** Assistant messages (not lists) that mention it. */
  assistantMessages: number;
  /** An answer (not a list) pasted its GitHub URL: sessions do that for PRs and issues they open or update. */
  githubLinked: boolean;
  /** The newest mention that counts as evidence. */
  lastAt: number;
}

function issueMentions(text: string, start: number, linearTeams: ReadonlyMap<string, string>): Mention[] {
  const out: Mention[] = [];
  for (const match of text.matchAll(LINEAR_URL)) {
    const [, workspace, id] = match;
    out.push({ key: id, link: { label: id, url: `https://linear.app/${workspace}/issue/${id}`, source: "Linear" }, at: start + (match.index ?? 0) });
  }
  for (const match of text.matchAll(GITHUB_URL)) {
    const [url, owner, repo, kind, number] = match;
    out.push({ key: `${owner}/${repo}#${number}`, link: { label: `${repo}#${number}`, url, source: kind === "pull" ? "GitHub PR" : "GitHub" }, at: start + (match.index ?? 0) });
  }
  for (const match of text.matchAll(ISSUE_ID)) {
    const [id, prefix] = match;
    const workspace = linearTeams.get(prefix);
    if (!workspace) continue;
    out.push({ key: id, link: { label: id, url: `https://linear.app/${workspace}/issue/${id}`, source: "Linear" }, at: start + (match.index ?? 0) });
  }
  return out;
}

/** Issue keys named at the start of a "… 작업입니다" line. */
function taskLineKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const match of text.matchAll(TASK_SENTENCE)) {
    for (const id of match[0].matchAll(ISSUE_ID)) keys.add(id[0]);
  }
  return keys;
}

/**
 * Issues the session actually works on (Linear, GitHub), newest first, and chat threads (Slack,
 * Discord) mentioned anywhere, newest first.
 *
 * An issue counts when you named it, when a "… 작업입니다" line names it, when an answer pastes its
 * GitHub URL (PRs and issues the session opens), or when at least two separate answers mention it. Messages that list four or more issues (search results, a backlog
 * dump) are not evidence. Order follows the newest mention that counts.
 */
export function findLinks(messages: readonly ConversationMessage[]): { issues: SessionLink[]; threads: SessionLink[] } {
  const threads = new Map<string, Found>();
  /** Linear workspace slug per issue prefix, so bare ids can link. */
  const linearTeams = new Map<string, string>();
  let offset = 0;
  const positioned = messages.map((message) => {
    const start = offset;
    offset += message.text.length + 1;
    return { ...message, start };
  });

  for (const { text, start } of positioned) {
    for (const match of text.matchAll(LINEAR_URL)) linearTeams.set(match[2].split("-")[0], match[1]);
    for (const match of text.matchAll(SLACK_URL)) {
      const [url, channel, ts] = match;
      addFound(threads, `${channel}/${ts}`, { label: `Slack · ${channel}`, url, source: "Slack" }, start + (match.index ?? 0));
    }
    for (const match of text.matchAll(DISCORD_URL)) {
      addFound(threads, match[0], { label: "Discord thread", url: match[0], source: "Discord" }, start + (match.index ?? 0));
    }
  }

  const evidence = new Map<string, Evidence>();
  for (const { role, text, start } of positioned) {
    const mentions = issueMentions(text, start, linearTeams);
    if (!mentions.length) continue;
    const distinct = new Set(mentions.map((mention) => mention.key));
    const isList = distinct.size >= LIST_MIN_ISSUES;
    const taskKeys = role === "assistant" ? taskLineKeys(text) : new Set<string>();
    const counted = new Set<string>();
    for (const mention of mentions) {
      const strong = role === "user" || taskKeys.has(mention.key) || !isList;
      if (!strong) continue;
      const item = evidence.get(mention.key) ?? { link: mention.link, byUser: false, taskLine: false, assistantMessages: 0, githubLinked: false, lastAt: -1 };
      if (role === "user") item.byUser = true;
      if (taskKeys.has(mention.key)) item.taskLine = true;
      if (role === "assistant" && !isList && mention.link.source.startsWith("GitHub")) item.githubLinked = true;
      if (role === "assistant" && !isList && !counted.has(mention.key)) {
        item.assistantMessages += 1;
        counted.add(mention.key);
      }
      if (mention.at > item.lastAt) {
        item.lastAt = mention.at;
        // Prefer the full Linear URL once one appears.
        if (mention.link.source !== "Linear" || item.link.source !== "Linear" || mention.link.url.length >= item.link.url.length) item.link = mention.link;
      }
      evidence.set(mention.key, item);
    }
  }

  const issues = [...evidence.values()]
    .filter((item) => item.byUser || item.taskLine || item.githubLinked || item.assistantMessages >= ASSISTANT_MENTIONS_TO_COUNT)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, MAX_LINKS)
    .map((item) => item.link);

  return { issues, threads: newestFirst(threads) };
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
