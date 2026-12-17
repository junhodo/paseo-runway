import assert from "node:assert/strict";
import { test } from "node:test";
import { clip, findLinks, findTaskSummary, type ConversationMessage } from "../shared/session-info.ts";

const user = (text: string): ConversationMessage => ({ role: "user", text });
const assistant = (text: string): ConversationMessage => ({ role: "assistant", text });

test("finds Linear issues by link, then bare ids with a known prefix, newest first", () => {
  const { issues } = findLinks([
    user("Look at https://linear.app/acme/issue/ABC-12/fix-login please"),
    assistant("ABC-40 is related. UTF-8 and GPT-5 are not issues."),
  ]);
  assert.deepEqual(
    issues.map((link) => [link.label, link.url]),
    [
      ["ABC-40", "https://linear.app/acme/issue/ABC-40"],
      ["ABC-12", "https://linear.app/acme/issue/ABC-12"],
    ],
  );
});

test("bare ids without a Linear link are ignored", () => {
  assert.deepEqual(findLinks([user("Fix SEA-291 today")]).issues, []);
});

test("finds GitHub pull requests and Slack threads, without duplicates", () => {
  const thread = "https://acme.slack.com/archives/C0ABC123/p1797420786528279";
  const { issues, threads } = findLinks([
    user(`Thread: ${thread}`),
    assistant(`Opened https://github.com/acme/web/pull/42. Thread again: ${thread}?thread_ts=1.2`),
  ]);
  assert.deepEqual(issues.map((link) => [link.label, link.source]), [["web#42", "GitHub PR"]]);
  assert.equal(threads.length, 1);
  assert.equal(threads[0].label, "Slack · C0ABC123");
});

test("task summary comes from the newest '… 작업입니다' line, with markdown removed", () => {
  const summary = findTaskSummary([
    assistant("- [SEA-1](https://linear.app/acme/issue/SEA-1)은 예전 작업입니다"),
    assistant("본문\n\n- [SEA-291](https://linear.app/acme/issue/SEA-291)은 **영어 데모 영상** 후보 작업입니다.\n- 링크"),
  ]);
  assert.equal(summary, "영어 데모 영상 후보 작업입니다");
});

test("no task line gives no summary", () => {
  assert.equal(findTaskSummary([assistant("Done. Tests pass.")]), null);
});

test("clip flattens whitespace and adds an ellipsis", () => {
  assert.equal(clip("a\n\n b  c", 10), "a b c");
  assert.equal(clip("abcdefghij", 5), "abcd…");
});
