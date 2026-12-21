import type { PluginClientContext } from "@getpaseo/plugin/client";
import { sessionSearchWatch, type SearchDoc } from "../shared/contracts";
import { NEXT_SCREEN_ID, OPEN_PARAM } from "./mobile-pills";

/** Rows stay one line in ⌘K. */
const TITLE_CHARS = 90;
const ITEM_PREFIX = "session-";

function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? flat.slice(0, limit - 1) + "…" : flat;
}

/** "SEA-291 — 경쟁사 유입원 리포트 리뷰 대기": the session title, then what it is about. */
function titleOf(doc: SearchDoc): string {
  const about = doc.goal ?? doc.now;
  return clip(about ? doc.title + " — " + about : doc.title, TITLE_CHARS);
}

/** Every text ⌘K may match on, beyond the visible title. Each query word must appear in one. */
function keywordsOf(doc: SearchDoc): string[] {
  return [doc.goal, doc.now, doc.lastMessage, ...doc.issues, ...doc.threads].filter((text): text is string => !!text);
}

/**
 * One ⌘K item per session, so searching for words from its Goal, Now, issues, threads, or your
 * last message finds it. Picking one opens the session.
 */
export function startSessionSearch(client: PluginClientContext): () => void {
  const items = new Map<string, { key: string; stop: () => void }>();

  const sync = (docs: SearchDoc[]) => {
    const seen = new Set<string>();
    for (const doc of docs) {
      seen.add(doc.agentId);
      const key = JSON.stringify([titleOf(doc), keywordsOf(doc)]);
      const current = items.get(doc.agentId);
      if (current?.key === key) continue;
      current?.stop();
      const stop = client.addCommandCenterItem({
        id: ITEM_PREFIX + doc.agentId,
        title: titleOf(doc),
        icon: "ListOrdered",
        keywords: keywordsOf(doc),
        context: "global",
        onSelect: ({ openScreen }) => openScreen({ screenId: NEXT_SCREEN_ID, params: { [OPEN_PARAM]: doc.agentId } }),
      });
      items.set(doc.agentId, { key, stop });
    }
    for (const [agentId, item] of items) {
      if (seen.has(agentId)) continue;
      item.stop();
      items.delete(agentId);
    }
  };

  const subscription = client.subscribe(sessionSearchWatch, {}, (event) => sync(event.docs));
  return () => {
    subscription();
    for (const item of items.values()) item.stop();
    items.clear();
  };
}
