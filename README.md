# Runway for Paseo

Every agent session in [Paseo](https://paseo.sh), lined up in one sidebar. Finished sessions land on top, running ones wait at the back, and you clear them one by one.

<p align="center">
  <img src="assets/demo.gif" width="900" alt="The Runway sidebar: Option+Shift+Tab opens the top session, answering its question sends it to the back, a finished session jumps to the top, and the display menu hides a label in the Workspaces tab">
</p>
<p align="center">A mockup with made-up projects, drawn to match Paseo's dark theme.</p>

- **Queue.** A session that finishes a turn goes to the top. When you reply and it starts running, it moves to the back with a spinner. A session waiting on your answer or permission jumps to the top with a question mark.
- **Option+Shift+Tab** opens the top session. Press it again to send that session to the back and open the next one.
- **Set aside** takes a session out of the queue until it runs again or you bring it back.
- **Workspaces.** Your workspaces, grouped by project or status, with fold, add, rename, and archive.
- **Display menu** like Paseo's own: grouping, sort, title, visible fields, a project filter, and label filters that can include *or exclude* a label.

## Install

```bash
paseo plugin add git:junhodo/paseo-runway
```

Requires Paseo 0.17.4 or later.

On desktop and web, Runway becomes your sidebar the first time the plugin loads. This happens once; switch back any time in **Settings → Appearance → Sidebar**. On iOS and Android, pick **Runway** there yourself.

<p align="center">
  <img src="assets/queue.png" width="49%" alt="The Queue tab with a waiting session on top, finished sessions below, and running sessions at the back">
  <img src="assets/display-menu.png" width="49%" alt="The display menu open in the Workspaces tab, with the Labels submenu hiding the experiment label">
</p>

## What counts as running

A session is running while its own turn runs, or while one of its sub-agents or hq-mode workers runs. A session that asks a question or a permission is waiting, not running. Servers a session left in the background, such as a review page, do not count.

Every session of the workspaces that pass your filters shows in either **In queue** or **Set aside**. Sessions you never touched are placed automatically: running, unread, or waiting ones in the queue, the rest under Set aside.

## How it works

- The server keeps an index of every active agent, the same list `paseo ls` shows, and streams it to the sidebar through a subscription. It resyncs every 30 seconds and patches the index from the `agent.turn`, `agent.permission`, `agent.create`, `agent.archive`, and `agent.close` hooks in between.
- Queue position is stored on each agent under the metadata key `homeQueue`, so it survives restarts and follows you across devices.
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
