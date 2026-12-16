# Runway

Every agent session lined up in one sidebar: a queue to work through, and your workspaces.
On desktop and web, Runway becomes your sidebar the first time the plugin loads (once; switch back in Settings → Appearance → Sidebar). On phones, pick it there yourself.

## Queue

- A session that finishes a turn (or fails) goes to the **top** of the queue.
- When you reply and it starts running, it moves to the **back**, with a spinner next to its name. A session counts as running while its own turn runs or while one of its sub-agents or hq-mode workers runs. Servers it left running (a review page) do not count.
- A session that asks you a question or for permission goes to the **top** with a question mark.
- **Send to back** moves a finished session behind the other finished ones.
- **Set aside** takes it out of the queue; **Back to queue** under Set aside returns it to the top. A new turn also brings it back.
- Every session of the filtered workspaces shows in one of the two lists. Untouched sessions are placed automatically: running or unread ones in the queue, the rest under Set aside.
- On desktop, **Option+Shift+Tab** opens the top session; pressed again, it sends that session to the back and opens the next one.

## Workspaces

- Workspaces grouped by project or by status. Tap a group to fold it; "+" on a project opens New workspace.
- Hovering a workspace shows Archive and a ⋮ menu with Rename and Archive (worktrees ask first).

## Display menu

The sliders icon opens a menu like Paseo's own: Grouping, Sort, Title, Show (branch, project, host, labels, diff stats, last activity), Projects, Labels, Show background, and Show sub-agents in queue. Click a label once to show only it, again to hide it, again to clear. Pull request, checks, and services are not offered: plugins get no data for them.
