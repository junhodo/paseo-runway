import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const LINEAR_API = "https://api.linear.app/graphql";
/** A personal Linear API key, one line. LINEAR_API_KEY wins when set. */
const KEY_FILE = process.env.RUNWAY_LINEAR_KEY_FILE || join(homedir(), "linear.env");
const REQUEST_TIMEOUT_MS = 15_000;

async function apiKey(): Promise<string | null> {
  const fromEnv = process.env.LINEAR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const text = (await readFile(KEY_FILE, "utf8")).trim();
    // Accept a bare key or a `LINEAR_API_KEY=...` line.
    const match = text.match(/(?:^|\n)\s*(?:export\s+)?LINEAR_API_KEY\s*[=:]\s*["']?([^\s"']+)/);
    return (match ? match[1] : text.split(/\s+/)[0]) || null;
  } catch {
    return null;
  }
}

async function graphql<T>(key: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const response = await fetch(LINEAR_API, {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: controller.signal,
  }).finally(() => clearTimeout(timer));
  const body = (await response.json().catch(() => null)) as { data?: T; errors?: { message?: string }[] } | null;
  if (!response.ok || !body || body.errors?.length || !body.data) {
    throw new Error(body?.errors?.[0]?.message ?? `Linear answered ${response.status}`);
  }
  return body.data;
}

/** One state read is reused this long, so every open session bar does not hit Linear. */
const STATE_CACHE_MS = 60_000;

export interface LinearStateValue {
  name: string;
  type: string;
  color: string;
}

const stateCache = new Map<string, { value: LinearStateValue | null; at: number }>();

/** Like `graphql`, but keeps partial data: one missing issue should not hide the others. */
async function graphqlPartial<T>(key: string, query: string, variables: Record<string, unknown>): Promise<{ data: Partial<T> | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const response = await fetch(LINEAR_API, {
    method: "POST",
    headers: { Authorization: key, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: controller.signal,
  }).finally(() => clearTimeout(timer));
  const body = (await response.json().catch(() => null)) as { data?: Partial<T> | null; errors?: { message?: string }[] } | null;
  const error = body?.errors?.[0]?.message ?? (response.ok ? null : `Linear answered ${response.status}`);
  return { data: body?.data ?? null, error };
}

type StateResult = { state: LinearStateValue } | null;

async function fetchStates(key: string, identifiers: readonly string[]): Promise<{ found: Map<string, LinearStateValue | null>; error: string | null }> {
  const fields = "state { name type color }";
  const query = `query(${identifiers.map((_, index) => `$i${index}: String!`).join(", ")}) { ${identifiers
    .map((_, index) => `i${index}: issue(id: $i${index}) { ${fields} }`)
    .join(" ")} }`;
  const variables = Object.fromEntries(identifiers.map((identifier, index) => [`i${index}`, identifier]));
  const { data, error } = await graphqlPartial<Record<string, StateResult>>(key, query, variables);
  const found = new Map<string, LinearStateValue | null>();
  if (data) {
    identifiers.forEach((identifier, index) => found.set(identifier, data[`i${index}`]?.state ?? null));
    return { found, error: null };
  }
  // Linear drops the whole answer when one issue is missing: ask one at a time instead.
  if (identifiers.length > 1) {
    const singles = await Promise.all(identifiers.map((identifier) => fetchStates(key, [identifier])));
    singles.forEach((single, index) => found.set(identifiers[index], single.found.get(identifiers[index]) ?? null));
    return { found, error: singles.every((single) => single.error) ? singles[0].error : null };
  }
  found.set(identifiers[0], null);
  return { found, error };
}

/** Workflow states for Linear issues, cached for a minute. */
export async function readLinearStates(identifiers: readonly string[]): Promise<{ states: Record<string, LinearStateValue | null>; error: string | null }> {
  const now = Date.now();
  const states: Record<string, LinearStateValue | null> = {};
  const missing: string[] = [];
  for (const identifier of new Set(identifiers)) {
    const cached = stateCache.get(identifier);
    if (cached && now - cached.at < STATE_CACHE_MS) states[identifier] = cached.value;
    else missing.push(identifier);
  }
  if (!missing.length) return { states, error: null };
  const key = await apiKey();
  if (!key) {
    for (const identifier of missing) states[identifier] = null;
    return { states, error: `No Linear API key (set LINEAR_API_KEY or put one in ${KEY_FILE})` };
  }
  try {
    const { found, error } = await fetchStates(key, missing);
    for (const identifier of missing) {
      const value = found.get(identifier) ?? null;
      states[identifier] = value;
      // Keep failures out of the cache so the next read tries again.
      if (value) stateCache.set(identifier, { value, at: now });
    }
    return { states, error };
  } catch (error) {
    for (const identifier of missing) states[identifier] = null;
    return { states, error: error instanceof Error ? error.message : String(error) };
  }
}

interface IssueStates {
  issue: {
    id: string;
    state: { name: string; type: string };
    team: { states: { nodes: { id: string; name: string; type: string; position: number }[] } };
  } | null;
}

/** Moves the issue to its team's first completed state. Already-completed issues are left alone. */
export async function markLinearIssueDone(identifier: string): Promise<{ ok: boolean; state: string | null; error: string | null }> {
  stateCache.delete(identifier);
  const key = await apiKey();
  if (!key) return { ok: false, state: null, error: `No Linear API key (set LINEAR_API_KEY or put one in ${KEY_FILE})` };
  try {
    const { issue } = await graphql<IssueStates>(
      key,
      `query($id: String!) { issue(id: $id) { id state { name type } team { states { nodes { id name type position } } } } }`,
      { id: identifier },
    );
    if (!issue) return { ok: false, state: null, error: `${identifier} not found` };
    if (issue.state.type === "completed") return { ok: true, state: issue.state.name, error: null };
    const done = issue.team.states.nodes.filter((state) => state.type === "completed").sort((a, b) => a.position - b.position)[0];
    if (!done) return { ok: false, state: issue.state.name, error: "This team has no completed state" };
    const result = await graphql<{ issueUpdate: { success: boolean; issue: { state: { name: string } } | null } }>(
      key,
      `mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success issue { state { name } } } }`,
      { id: issue.id, stateId: done.id },
    );
    if (!result.issueUpdate.success) return { ok: false, state: issue.state.name, error: "Linear refused the update" };
    return { ok: true, state: result.issueUpdate.issue?.state.name ?? done.name, error: null };
  } catch (error) {
    return { ok: false, state: null, error: error instanceof Error ? error.message : String(error) };
  }
}
