# Runway

Every agent session lined up in one sidebar: a queue to work through, and your workspaces.
Runway becomes your sidebar the first time the plugin loads on a device (once; switch back in Settings → Appearance → Sidebar). On Paseo 0.21+ phones this happens through a **Runway queue** row in the stock sidebar, which also switches back to Runway later.

## Queue

- A session that finishes a turn (or fails) goes to the **top** of the queue.
- When you reply and it starts running, it moves to the **back**, with a spinner next to its name. A session counts as running while its own turn runs or while one of its sub-agents or hq-mode workers runs. Servers it left running (a review page) do not count.
- A session that asks you a question or for permission goes to the **top** with a question mark.
- The ⋮ button on each row (long-press on phones) moves a session:
  - **Send to back** puts a finished session behind the other finished ones.
  - **Later** pins it at the very bottom of the queue with a purple Later tag. It stays there until you reply to it, it asks you something, or you move it.
  - **Sleep** takes it out of the queue. A new turn wakes it; **Back to queue** returns it to the top.
- Every session of the filtered workspaces shows in **In queue** or **Sleep**. Untouched sessions are placed automatically: running or unread ones in the queue, the rest under Sleep.
- On desktop:
  - **Option+Shift+Tab** sends the open session to the back of the queue and opens the top one (or just opens the top one when the open session is not queued).
  - **Option+Shift+L** marks the open session Later, and **Option+Shift+S** puts it to sleep. Either one opens the next session.
  - All three keys can be changed or turned off in the display menu → **Shortcuts**.
- On phones (Paseo 0.21+), pills above the composer do the same: **Top** opens the session on top of the queue (or says you are already there), **Later** and **Sleep** move this session and open the next one.

## Session bar

A bar as wide as the chat, right above the composer, shows the open session's facts. Folded, it is one line: status, the main issue, and the goal. Press it to unfold:

- **Goal** and **Now**: what the session is for, and what it is doing right now. Turn on **Summarize tasks with Claude** in the Display menu to have Claude Haiku write both through the `claude` CLI on the daemon machine (sends the first request and the last 8 messages, clipped); they refresh as the session works. Off by default; then Now shows the session's own "… 작업입니다" line or the start of your first message.
- **Issues**: Linear issues and GitHub pull requests or issues mentioned in the conversation. A bare id such as `ABC-12` links once a Linear link with the same prefix appears. Linear issues show their workflow status as an icon in the team's color; clicking the icon shows Mark as done and Open in Linear.
- **Threads**: Slack and Discord thread links.
- **You said**: your last message.

On desktop the bar sits under the last turn's footer (copy, fork, and duration), right above the composer. The bar needs Paseo 0.21 or later (chat footer items). On older apps the same details open from a pill above the composer.

## Workspaces

- Workspaces grouped by project or by status. Tap a group to fold it; "+" on a project opens New workspace.
- Hovering a workspace shows Archive and a ⋮ menu with Rename and Archive (worktrees ask first).

## Display menu

The sliders icon opens a menu like Paseo's own: Grouping, Sort, Title, Show (branch, project, host, labels, diff stats, last activity), Projects, Labels, Show background, and Show sub-agents in queue. Click a label once to show only it, again to hide it, again to clear. Pull request, checks, and services are not offered: plugins get no data for them.
