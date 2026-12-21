import type { PaseoApi } from "./server/paseo-api";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  QUEUE_ACTION,
  linearMarkDoneRpc,
  linearStatesRpc,
  listLabelsRpc,
  queueMoveRpc,
  queueWatch,
  sessionInfoRpc,
  sessionSearchWatch,
  type WorkspaceLabel,
} from "./shared/contracts";
import { QUEUE_REASON, QUEUE_STATE, isLaterDue, laterEntry, removedEntry, restoredEntry, sentBackEntry } from "./shared/queue";
import { QueueIndex } from "./server/queue-index";
import { SessionInfoReader } from "./server/session-info";
import { SessionSearch } from "./server/session-search";
import { TaskSummarizer } from "./server/task-summary";
import { markLinearIssueDone, readLinearStates } from "./server/linear";

const LOG_PREFIX = "[runway]";
const PASEO_HOME = process.env.PASEO_HOME || join(homedir(), ".paseo");
/** Paseo keeps the label registry here; the SDK has no API for it in 0.17. */
const LABELS_PATH = join(PASEO_HOME, "projects", "workspace-labels.json");
/** Task summaries survive restarts here, so sessions are not summarized again for nothing. */
const SUMMARIES_PATH = join(PASEO_HOME, "plugin-data", "paseo-runway", "task-summaries.json");
/** Full resync catches changes no hook reports: archived workspaces, edits from other tools. */
const RESYNC_INTERVAL_MS = 30 * 1000;
/** How often the ⌘K search index reads a few more sessions. */
const SEARCH_CRAWL_INTERVAL_MS = 20 * 1000;

async function readLabels(): Promise<WorkspaceLabel[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(LABELS_PATH, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { name: string; color?: unknown } => typeof item?.name === "string")
      .map((item) => ({ name: item.name, color: typeof item.color === "string" ? item.color : null }));
  } catch (error) {
    console.error(LOG_PREFIX, "could not read labels:", error);
    return [];
  }
}

export default function contribute(server: PluginServerContext) {
  const index = new QueueIndex();
  const log = (...args: unknown[]) => console.log(LOG_PREFIX, ...args);
  const summarizer = new TaskSummarizer(SUMMARIES_PATH, log);
  const sessions = new SessionInfoReader(summarizer, log);
  const search = new SessionSearch(index, sessions, summarizer, log);
  // The server context has no API handle of its own; hooks and handlers lend one.
  let paseo: PaseoApi | null = null;
  const remember = (api: PaseoApi) => {
    const first = !paseo;
    paseo = api;
    if (first) void index.sync(api).catch((error) => index.logError("initial sync failed:", error));
  };
  // A Later session whose date has come goes back to the top of the queue.
  const bringBackDue = async (api: PaseoApi) => {
    const now = new Date();
    for (const item of index.snapshot().items) {
      if (!isLaterDue(item.entry, now)) continue;
      log("Later date reached, back to the queue:", item.agentId);
      await run(`could not bring back ${item.agentId}:`, index.write(api, item, restoredEntry(item.entry, index.topOrder(), now)));
    }
  };
  const timer = setInterval(() => {
    if (!paseo) return;
    const api = paseo;
    void index
      .sync(api)
      .then(() => bringBackDue(api))
      .catch((error) => index.logError("resync failed:", error));
  }, RESYNC_INTERVAL_MS);
  const searchTimer = setInterval(() => {
    if (paseo) void search.crawl(paseo).catch((error) => log("search crawl failed:", error));
  }, SEARCH_CRAWL_INTERVAL_MS);

  const run = (label: string, work: Promise<void>) => work.catch((error) => index.logError(label, error));

  const stops = [
    // Its own turn starts: busy, to the back. A reply also brings it back from Sleep or Later.
    server.addHook("agent.turn.before", async ({ agent }, context) => {
      remember(context.paseo);
      if (agent.background) return;
      index.rename(agent.id, agent.title);
      const item = index.get(agent.id);
      if (item && (item.entry.state === QUEUE_STATE.removed || item.entry.later)) {
        await run(`could not bring back ${agent.id}:`, index.write(context.paseo, item, { ...item.entry, state: QUEUE_STATE.queue, later: false, laterUntil: null }));
      }
      await run(`turn start ${agent.id}:`, index.update(context.paseo, agent.id, () => ({ ownTurn: true, waiting: false })));
    }),
    // Its own turn ends. It is finished only once its workers and background work are done too.
    server.addHook("agent.turn.after", async ({ agent, outcome }, context) => {
      remember(context.paseo);
      if (agent.background) return;
      index.rename(agent.id, agent.title);
      summarizer.markStale(agent.id);
      const lastReason = outcome.kind === "failed" ? QUEUE_REASON.failed : QUEUE_REASON.completed;
      await run(`turn end ${agent.id}:`, index.update(context.paseo, agent.id, () => ({ ownTurn: false, waiting: false, lastReason })));
      // Open questions left after the turn show only in a fresh snapshot.
      await run(`refresh ${agent.id}:`, index.refresh(context.paseo, agent.id, true));
    }),
    // It asked a question or for permission: waiting for you, to the top.
    server.addHook("agent.permission.before", async ({ agent }, context) => {
      remember(context.paseo);
      if (agent.background) return;
      await run(`question ${agent.id}:`, index.update(context.paseo, agent.id, () => ({ waiting: true })));
    }),
    // Answered: back to work. The snapshot tells whether other questions are still open.
    server.addHook("agent.permission.after", async ({ agent }, context) => {
      remember(context.paseo);
      if (agent.background) return;
      await run(`answer ${agent.id}:`, index.update(context.paseo, agent.id, () => ({ waiting: false })));
      await run(`refresh ${agent.id}:`, index.refresh(context.paseo, agent.id, true));
    }),
    // A new session shows up at once; its labels (who started it) come from a fresh snapshot.
    server.addHook("agent.create.after", async ({ agent }, context) => {
      remember(context.paseo);
      index.add(agent);
      await run(`refresh ${agent.id}:`, index.refresh(context.paseo, agent.id, false));
    }),
    // A worker going away can finish the session that started it.
    server.addHook("agent.archive.after", async ({ agent }, context) => {
      remember(context.paseo);
      index.forget(agent.id);
      summarizer.forget(agent.id);
      search.forget(agent.id);
      await run("recheck:", index.recheck(context.paseo));
    }),
    server.addHook("agent.close.after", async ({ agent }, context) => {
      remember(context.paseo);
      await run(`close ${agent.id}:`, index.update(context.paseo, agent.id, () => ({ ownTurn: false, waiting: false })));
    }),
  ];

  server.handle(listLabelsRpc, async () => ({ labels: await readLabels() }));

  // Synchronous on purpose: a handler's returned promise closes the subscription when it settles.
  server.handle(queueWatch, (_input, context) => {
    remember(context.paseo);
    const stop = index.subscribe((snapshot) => void context.push(snapshot));
    context.signal.addEventListener("abort", stop, { once: true });
    if (index.hasSynced) void context.push(index.snapshot());
    else void index.sync(context.paseo).catch((error) => index.logError("sync for subscriber failed:", error));
  });

  server.handle(queueMoveRpc, async ({ agentId, action, laterUntil }, context) => {
    remember(context.paseo);
    const item = index.get(agentId);
    if (!item) return { ok: false };
    const next =
      action === QUEUE_ACTION.sendBack
        ? sentBackEntry(item.entry, index.backOrder())
        : action === QUEUE_ACTION.remove
          ? removedEntry(item.entry)
          : action === QUEUE_ACTION.later
            ? laterEntry(item.entry, index.backOrder(), new Date(), laterUntil ? new Date(laterUntil) : null)
            : restoredEntry(item.entry, index.topOrder());
    await index.write(context.paseo, item, next);
    return { ok: true };
  });

  // Synchronous on purpose, like queue.watch: a returned promise would close the subscription.
  server.handle(sessionSearchWatch, (_input, context) => {
    remember(context.paseo);
    const stop = search.subscribe((docs) => void context.push({ docs }));
    context.signal.addEventListener("abort", stop, { once: true });
    void context.push({ docs: search.snapshot() });
  });

  server.handle(sessionInfoRpc, async ({ agentId, summarize }, context) => {
    remember(context.paseo);
    return sessions.read(context.paseo, agentId, index.get(agentId)?.entry ?? null, summarize);
  });

  server.handle(linearStatesRpc, async ({ identifiers }) => {
    const result = await readLinearStates(identifiers);
    if (result.error) log("could not read Linear states:", result.error);
    return result;
  });

  server.handle(linearMarkDoneRpc, async ({ identifier }) => {
    const result = await markLinearIssueDone(identifier);
    if (!result.ok) log("could not mark", identifier, "done:", result.error);
    return result;
  });


  return () => {
    clearInterval(timer);
    clearInterval(searchTimer);
    for (const stop of stops) stop();
  };
}
