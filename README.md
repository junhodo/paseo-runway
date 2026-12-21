# Runway for Paseo

Every agent session in [Paseo](https://paseo.sh), lined up in one sidebar. Finished sessions land on top, running ones wait at the back, and you clear them one by one.

<p align="center">
  <img src="assets/demo.gif" width="900" alt="The Runway sidebar: Option+Shift+Tab opens the top session, answering its question sends it to the back, a finished session jumps to the top, and the display menu hides a label in the Workspaces tab">
</p>
<p align="center">A mockup with made-up projects, drawn to match Paseo's dark theme.</p>

- **Queue.** A session that finishes a turn goes to the top. When you reply and it starts running, it moves to the back with a spinner. A session waiting on your answer or permission jumps to the top with a question mark.
- **Option+Shift+Tab** sends the session you are looking at to the back of the queue and opens the top one. When the open session is not in the queue, it just opens the top one.
- **Later** (Option+Shift+L) pins a session at the bottom of the queue with a purple tag, for things you must come back to. Later asks when to come back: 1, 3, or 7 days, or type minutes (`30m`), hours (`2h`), days (`5`), weeks (`2w`), or a date (`12/30`) and press Enter. Press Option+Shift+L twice for no date. Minutes and hours count from now; days and dates come back at 9:00 on that day. The session returns to the top of the queue by itself, and the tag counts down (`Later · 25m`, `Later · 3d`).
- **Sleep** (Option+Shift+S) takes a session out of the queue until it runs again or you wake it.
- **Change the keys** in the display menu → **Shortcuts**: click a shortcut and press the new keys. Esc cancels, Backspace turns it off.
- One ⋮ button per row holds every move, so the list stays clean.
- **Session bar** above the composer, folded to one line: status, the session's goal and what it is doing now, linked Linear and GitHub issues, Slack threads, and your last message. Each Linear issue shows its status icon in the team's color; click the icon for **Mark as done** (needs a Linear API key in `LINEAR_API_KEY` or `~/linear.env` on the daemon machine). Paseo 0.21+; older apps get a pill that opens the same details.
- **On phones**, Top / Later / Sleep pills above the composer move the session and open the top of the queue.
- **⌘K search** finds sessions by their goal, what they are doing now, linked issues and threads, and your last message, not only by title.
- **Workspaces.** Your workspaces, grouped by project or status, with fold, add, rename, and archive.
- **Display menu** like Paseo's own: grouping, sort, title, visible fields, a project filter, and label filters that can include *or exclude* a label.

## Install

```bash
paseo plugin add git:junhodo/paseo-runway
```

Requires Paseo 0.17.4 or later.

Runway becomes your sidebar the first time the plugin loads on a device. This happens once; switch back any time in **Settings → Appearance → Sidebar**. On iOS and Android (Paseo 0.21+), a **Runway queue** row in the stock sidebar does the first switch and switches back later.

<p align="center">
  <img src="assets/queue.png" width="49%" alt="The Queue tab with a waiting session on top, finished sessions below, and running sessions at the back">
  <img src="assets/display-menu.png" width="49%" alt="The display menu open in the Workspaces tab, with the Labels submenu hiding the experiment label">
</p>

## What counts as running

A session is running while its own turn runs, or while one of its sub-agents or hq-mode workers runs. A session that asks a question or a permission is waiting, not running. Servers a session left in the background, such as a review page, do not count.

Every session of the workspaces that pass your filters shows in either **In queue** or **Sleep**. Sessions you never touched are placed automatically: running, unread, or waiting ones in the queue, the rest under Sleep. A Later session stays pinned at the bottom until you reply to it, it asks you something, or you move it.

## How it works

- The server keeps an index of every active agent, the same list `paseo ls` shows, and streams it to the sidebar through a subscription. It resyncs every 30 seconds and patches the index from the `agent.turn`, `agent.permission`, `agent.create`, `agent.archive`, and `agent.close` hooks in between.
- Queue position is stored on each agent under the metadata key `homeQueue`, so it survives restarts and follows you across devices.
- The Session bar reads the open session's recent timeline through the plugin server (`agents.ref(id).timeline.refetch`) and finds links with patterns.
- **Goal** and **Now** (opt-in: Display menu → **Summarize tasks with Claude**, off by default) are two lines written by Claude Haiku through the `claude` CLI on the daemon machine, with that CLI's own login and proxy (only `apiKeyHelper` and `env` from `~/.claude/settings.json`; no hooks, plugins, or MCP servers). The opening request and the last 8 messages, clipped, are sent. Only sessions you open are summarized, again when they have new activity. Summaries are kept in `$PASEO_HOME/plugin-data/paseo-runway/task-summaries.json`. Without the CLI, Now shows the session's own "… 작업입니다" line or your first message.
- **⌘K search** gets one item per live session from the server. The server reads each session's conversation at most every 10 minutes, and again whenever you open it, and adds the stored Goal and Now. Sessions you never opened have no Goal or Now yet, so they match on issues, threads, and your last message.
- Label names come from `$PASEO_HOME/projects/workspace-labels.json`.
- Display settings are stored per device.
- No network access and no runtime dependencies.

Pull request, checks, and services fields are not offered in the display menu: plugins get no data for them.

## Development

```bash
npm install            # dev dependencies for type checking only
npm run typecheck
npm test
paseo plugin add .     # install from this directory
paseo plugin reload paseo-runway
```

## License

MIT
