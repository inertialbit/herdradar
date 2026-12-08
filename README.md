# herdradar

See at a glance which agents in your [Herdr](https://herdr.dev) window need you, and where their time went.

![herdradar](preview.png)

The picture shows the default layout below; the classic layout looks like this:

![herdradar, the classic layout](preview-classic.png)

More pictures: [each part of the screen](docs/examples/README.md).

## Pick a layout

herdradar is one mod, shown through three layout files. Pick one; you can switch between them, and back to your own layout, with `ctrl-shift-l` or Herdr's layout picker.

| Layout file | What it is | Pick it when |
|---|---|---|
| `layouts/herdradar.json` (the default, "herdradar") | one 320 px column at the left: a 406 px **status header** (a grip strip as tall as the tab bar beside it, then the dish at its largest, 296 px, over three lines of words) over the **timeline**, which also stands in for Herdr's spaces list | you want one column that tells you who is waiting and lets you move between spaces |
| `layouts/herdradar-compact.json` ("herdradar compact") | the default layout with a 106 px status header | your window is short |
| `layouts/herdradar-classic.json` ("herdradar classic") | Herdr's spaces list at the left, as usual, and a 360 px column at the right with the **radar** above the **timeline**, its spaces folded, with their terminals and the `+` for a new space | you want the full radar beside your terminals and Herdr's own spaces list |

In every layout Herdr's tab bar and the active tab's terminals fill the middle, the tab bar's Files and Changes buttons open their panel at the right of the terminals, and a footer at the foot of the left column (under the timeline, or under the spaces list in the classic layout) holds Herdr's Settings button, with its update dot, and Add machine, so Settings, themes, layouts, updates and machines stay reachable by mouse.

In the default and compact layouts the full radar is one click away: the status header's small `tab` opens the radar and the timeline large in a tab. The timeline takes all the height the header and the footer leave: 341 px in an 820 px window in the default layout, 421 px of a 600 px window in the compact one. In a window under 628 px high (the 406 px header, the 1 px line, the list's least 150 px and the 72 px footer make 629 px, less the 1 px the check allows), the header is made shorter so the list keeps its 150 px: 377 px in a 600 px window, its dish then 267 px. The layout sets its least height to 150 px (`min`: its title bar, its time axis, three space rows and most of a fourth).

herdradar works from Herdr's own live data. By design it reaches no network, runs no program and reads no file outside its own folder, so an installing agent has nothing to warn about for it. herdradar also gives a new space its colour in Herdr's shared space colours, as Herdr's own spaces list does, so a space has one colour in both. The layouts also place Herdr's own shipped mods, as Herdr's default layout does: `tabs`, `workspace-chrome`, the Files and Changes panels (which read your project's files and run git when you open them), and in the classic layout `spaces`.

## Install

Ask the agent in a Herdr terminal:

```
add the layout herdr.dev/layouts/inertialbit/herdradar
```

or point it at this repository: `github.com/inertialbit/herdradar`. It copies `layouts/herdradar.json` and `mods/herdradar/` into your Herdr home and switches to the layout. Your own layout stays as it was; `ctrl-shift-l` switches back. For the compact or classic layout, copy that file into the `layouts` folder of your Herdr home beside the default one and pick it with `ctrl-shift-l` or Herdr's layout picker.

To use only the mod in a layout of your own, copy `mods/herdradar/` and place a block with `"content": { "mod": "herdradar" }`, with the props below.

## The views

### Radar

You are at the centre. Each agent is a blip, and the more an agent needs you, the closer it sits: blocked agents in the inner ring, finished ones you have not looked at in the next, working ones outside. The rings are plain lines; status colour belongs to the blips.

- Each Herdr space is a slice, named on the rim. Click a name to switch to that space.
- A waiting blip drifts toward the centre the longer it waits.
- Each agent keeps its place: a hidden agent (an idle one, by default) leaves its spot empty, so the others do not jump when it comes and goes.
- An agent is called by its pane's name when you have named the pane, else by its tab's name when you have named the tab, else by its program's name; never by a terminal's title. So a tab that only shows its program's title in Herdr's tab bar reads as the program's name. Name the pane (`pane.rename`) to tell apart several agents in one tab, or to make the radar agree with another list of the same sessions.
- The labels show the agent's own name without its space (`web`, not `atlas / web`); with `groupBy: "none"`, agents with the same name in different spaces keep the space in their labels. A label does what its blip does, and has the same hover.
- The centre's number is the blocked agents, with the word `blocked` under it; when nobody is blocked it is the finished ones you have not looked at, over `done`; otherwise it shows a spark over `All clear` (on a radar narrower than about 306 px, the spark alone). The word is drawn smaller, or left out, where it would come near the edge of the centre. Hover it for the full mix.
- While someone needs you, click the centre to go to the most urgent agent: blocked before done, an interrupt first, then the more important, then the longest wait.
- With `motion` on, the working agent's icon turns slowly; nothing else moves, but the centre's short pulse (below).

### Timeline

One row per agent, with a bar for each status, so you can see where the time went. It stays calm: only an agent that is blocked or done right now gets a tall bar in its status colour; earlier blocked and done spans fade and thin, working and idle time are thin grey threads, and time nobody recorded is an empty stretch with a 1 px line.

- **A list of your spaces.** Every Herdr space has a row, empty ones too, in Herdr's order and marked as Herdr's own spaces list marks it, by its first letter on a square of its colour, with a mark and a count for its blocked and its done agents; the space you are in is highlighted. Click a space's row to go there. Click its chevron to fold its live agents into the row, which then draws one track: in each column, the most urgent of what its agents' rows show there. A block shorter than one column may show in neither view, but a current block always shows at the track's right end and in the marks. Folding is remembered across restarts, and it never moves the tracks.
- **Agent rows.** Each agent's row stays in tab order, shows a glyph and its wait (`6m`) while it is blocked or done, and the agent Herdr's focus is on has an accent edge. A row under a space does not repeat the space's name: under `atlas`, a tab named `atlas-api` reads `api` (hovers and cards keep the whole name). When more rows follow below what the list shows, a small dim `▾ more` sits at its bottom edge until you scroll to the end.
- **Windows and zoom.** `1 h`, `today`, `24 h`, `72 h` and `7 d` pick the window. Move the pointer over the timeline and a thin line follows it, with the time under it in the tick row. Drag across the timeline to zoom into that stretch; drag again to go further in. The tick row then shows the stretch's start and end at its two ends, and the header's way back names where it goes, such as `back to today`. A press without moving, or with only a small wobble, is still an ordinary click. The zoom is not kept across restarts.
- **Fold the timeline.** Click its title (`▾ timeline`) to fold it down to one line that says how many agents are blocked and done; click `▸ timeline` to bring it back. The radar keeps its size. It is remembered across restarts, separately for each block and a large tab; changing a block's props starts it expanded again.
- **Gaps.** More than ten minutes that nobody recorded (Herdr closed, the layout not in use, the machine asleep) are drawn as an empty stretch with a thin line, never as idle. An agent already waiting when recording begins again shows its real wait, which Herdr reports (Herdr 0.1.20 and later); where Herdr gives no time, its wait reads as unknown. A shorter break, such as closing one herdradar view while another stays open, leaves no gap.
- **Restarted agents.** Restart an agent in a new terminal under the same pane or tab name, in the same space, and its row keeps its earlier history, with an empty stretch for the time between. Give the pane or tab a name: agents known only by their program's name are not joined.
- **Closed agents.** The timeline also shows agents that have closed, when their recorded activity reaches into the window shown (or the zoomed stretch): a row with the name in a muted colour, after the live rows of its space, newest first. Hover the name to see how long ago it closed. These rows are not clickable and are counted nowhere else: not on the radar, in its centre, in the summaries or in the away line.
- **While you were away.** Come back after Herdr was not the window in front, or not running, or the timeline was not shown, for ten minutes or more, and a small pill right above the timeline says what changed for your agents meanwhile, such as `away 1h 5m · 1 blocked · 2 done`, blocked and done in their status colours. It counts agents that became blocked or done, went, are new or were restarted, and handoffs; working and idle are left out. A restarted agent that is blocked or done counts as blocked or done; `restarted` counts only restarted agents that are working or idle. When none of that changed it still says so, such as `away 1h 5m · nothing new`. Hover it for the agents by name. Click it to see that stretch on the timeline: the line stays, now reading `showing 13:25–14:30 · …` on a highlighted background, and a second click goes back. While someone is waiting on you (blocked or done), that click also pulses the radar's centre once for about five seconds. The small `×` at its end dismisses it; otherwise it goes after 15 minutes, though never while the timeline is showing its stretch. Until then the timeline marks that stretch with a faint band, so you can see where it was without a click. "Away" is only about Herdr's window: herdradar never claims you were idle.
- **Quiet stretches.** Leave Herdr in front and untouched for half an hour or more, and the next time you switch space, tab or pane, or move the pointer over herdradar, the same line appears, headed by when you were last seen: `since 23:53 · 2 done`. herdradar cannot see typing in a terminal or reading, so after half an hour of typing in one pane a `since` line can appear too; it only says nothing was seen since then.

The default and compact layouts set three props on their timeline, so it can stand in for Herdr's spaces list, and the classic layout sets them on its column too:

- `folded`: every space starts folded but the one you are in. Click a space's row to go there, which opens it, even one you folded by hand (that fold is then cleared); the space you left stays open while the pointer is over the timeline, so nothing folds under the pointer, and folds when the pointer leaves. A space Herdr shows by other means (a key, the radar) still opens at once. A space with someone waiting does not open by itself: its folded row already shows the marks and the track. What you open or fold with the chevron (or `Right` and `Left`) stays that way, the space you are in included, until a click on that space's row, and is remembered across restarts. If the keyboard is on an agent's row when its space folds, it moves to the space's row.
- `terminals`: an open space also lists its terminals that are not agents, in tab order among its agents, each as a muted row with a small `>_` mark and no track; the one Herdr's focus is on has the accent edge, as an agent's row does. Click one, or press `Enter` on it, to go to that terminal. When a program in one starts reporting a status, its row becomes the agent's row in the same place, and back when the agent exits.
- `newSpace`: the timeline's header has a small plain `+` right after the title, apart from the window buttons: click it, or press `Enter` on it, for a new space, as the `+` of Herdr's spaces list makes one. A right-click on a space's row opens Herdr's own menu for that space: Rename, New worktree and Open worktree (in a git repo), Remove worktree (in a worktree), Close. In a narrow column the title gives way first, so the `+` and the window buttons always stay whole.

### Status header

The top block of the default and compact layouts (`view: "status"`). A dish shows the herd: the radar's rings and slices, every agent a dot or a mark where the radar would put it, and in a header at least 176 px high and 300 px wide each space's letter on its square, in its colour, on the rim. The rim's marks are the list's own, letter and colour, so the list below is the dish's key, and the space you are in has its arc and an outline on its mark in the foreground colour. Beside the dish, three lines: `All clear` or `5 waiting on you`; then `3 blocked · 2 done` in the status colours (at rest `6 working · 3 idle`); then who is next, `Next  api  atlas · 14m ›` (empty at rest: the away line stays in the timeline). In a block under about 176 px high, or under 300 px wide and under 242 px high, the dish is the short size's, 52 px, without rim marks; under 92 px high it is the small size's, 40 px, with the first two lines only. Drag the line under the header down and the dish grows with it, then moves above the three lines once there is room for a dish as large there (at 320 px wide: 132 px at 178 px high, up to 152 px beside the words, then stacked from 262 px high, up to 296 px); under 300 px wide it goes from 52 px to a stacked 132 px dish at 242 px high. On a larger dish the dots, the status marks and the current space's arc grow too, gently (1.5 times as large on the 296 px dish); the text, the ring lines and the rim's letter squares keep their sizes. A line in the border colour marks the boundary, in the accent colour under the pointer and while you drag. The default layout starts the header at 406 px, the least height for its largest dish at the column's 320 px (296 px, over the three lines); drag the line up and the dish shrinks with it, beside the words from 261 px high, down to 132 px at 178 px. The layout sets the header's least height (178 px; 106 in the compact layout, which also starts there, `min`) and no most, and the list's least to 150 px (`min`). Past 406 px high, where the dish reaches its largest at the column's 320 px, the extra height is empty. The header also keeps the rest of the column in the window: 0.3 s after its size last changed, or within 5 s of the window's height or the zoom changing, if it is taller than the window leaves it once the list has its least and the footer its height, it asks Herdr to make it that tall (never under its own least height) and checks again 0.3 s later. It only ever makes the header shorter: when the window grows again, drag the line down for a larger dish. In a window too short even for its least, it goes to its least once and stays there.

While someone needs you, click the header under its strip (in the tall header, anywhere but an agent's mark) to go to the most urgent agent, the one the radar's centre goes to; with `centerOpens` a click opens that mod instead, whoever waits. A grip strip runs across the block's top, as tall as Herdr's tab bar beside it, with a small dim bar in its middle and the small `tab` at its right end, which opens the full radar and timeline in a tab and is the column's only one. Drag the strip to move the window; a click on it does nothing. In the tall header (a dish of 132 px or more) each agent's mark on the dish is its own control: click a dot or an icon to go to that agent, whatever `click` says; its hover shows the agent, its space, its status and its wait, as a radar blip's does, and a click on a mark does only that, not the header's action. The 52 and 40 px dishes have no control per mark. The header below the strip moves the window only from where it is not taking clicks (nobody needs you and no `centerOpens`, and not on a mark). A drag across the timeline zooms it instead.

### Details card and large view

Hover a blip or a bar for the details; a blip, its label and a timeline row light up under the pointer. Click a blip or a timeline row for a small card with the agent's last few status changes and a **Go to agent** button, or set `click` to `"go"` to jump straight to the agent. A right-click on a blip, a row or a radar label always opens the card, whichever you chose.

The small `tab` button above the timeline (or at the right end of the strip above the status header) opens the same radar and timeline large, side by side, in a tab in the main area. It stays until you close it. It is also in Herdr's command palette as **herdradar: open in a tab**, and both work while a herdradar column is on screen.

## Props

All settings are props on a herdradar block in the layout file. With none set, the defaults apply; an unknown or bad value falls back to its default. Example:

```json
{ "mod": "herdradar", "props": { "showIdle": true, "driftMinutes": 20 } }
```

| Prop | Default | Applies to | What it does |
|---|---|---|---|
| `view` | `"both"` | every block | `"both"` (radar above timeline), `"radar"`, `"timeline"`, or `"status"`: the status header alone (the dish is 132 px in a block about 176 px or taller (the strip and the header) and 300 px or wider, or 242 px or taller under 300 px wide, else 52 px without rim marks, or a 40 px dish with two lines in a block under 92 px; taller, the dish grows, beside the words and then above them) |
| `driftMinutes` | `30` | radar, status header | how long a waiting agent takes to reach its ring's inner edge (1 to 240) |
| `showIdle` | `false` | radar | show idle agents on the radar, dimmed, at the rim |
| `showWorking` | `true` | radar | show working agents on the radar |
| `labels` | `"auto"` | radar | names beside blips: `"auto"` (where there is room), `"always"`, `"off"` |
| `groupBy` | `"space"` | every view | `"space"` (one radar slice per space, timeline rows grouped by space) or `"none"` |
| `subagents` | `"blocked"` | every view | sub-agents without a pane of their own: `"blocked"` (shown only while blocked), `"always"`, `"off"` |
| `click` | `"card"` | radar, timeline | what a click on a blip, a radar label or a timeline row does: `"card"` opens the details card, `"go"` goes straight to the agent |
| `motion` | `true` | radar, status header | `false` stills the working agent's icon, the only one that turns. The centre never pulses with it off; a live interrupt shows a still ring instead |
| `centerOpens` | unset | radar, status header | the name of another mod you have installed, for example `"my-list"`: the radar's centre (or the status header) opens it as a window 8 px past the edge of the block it sits in, on the side toward the middle of the Herdr window and inside it, its top at the dish's (for the status header, at the bottom of its grip strip), instead of going to the most urgent agent; a second press closes it. The opened mod gets `anchor` in its props: that block's box in window px (for the radar, its height the dish's; for the status header, the header under its grip strip) and the side it opened on, `{x, y, width, height, side}`. Every radar with that `centerOpens` (a column and a large tab) knows the window is open by one shared value, `overlay.open.<name>`, so any of them closes the window another opened. A mod that closes itself should, as a courtesy, set `overlay.open.<your mod's name>` to null when it closes; otherwise the next press on the centre closes nothing and a second one opens it |
| `centerOpensSize` | `[300, 420]` | radar, status header | the width and height, in px, of the mod `centerOpens` opens, used only to place its window beside the block (each a whole number from 40 to 4000) |
| `window` | `"today"` | timeline | the starting window: `"1h"`, `"today"`, `"24h"`, `"72h"`, `"7d"` |
| `historyDays` | `30` | every block | how many days of history to keep (0 to 365), or `"forever"`; `0` writes none and deletes none |
| `folded` | `false` | timeline | `true` starts every space folded but the one you are in; spaces you only passed through fold again when the pointer leaves the block, and what you open or fold by hand is kept. No effect with `groupBy: "none"`. Fold choices are kept per block and props, so setting it starts from what this block remembers under its new props |
| `terminals` | `false` | timeline | `true` also lists, under an open space, its terminals that are not agents (a shell, an editor, a server), one muted row each in tab order among the agents' rows. A row is named by its pane's name; else by its tab's name if you named the tab, with the program after it when that tab holds more than one terminal, an agent's included, and from the tab's second terminal on that pane's place among all of them, whatever they run (`split zsh`, `split sleep 2`, `split zsh 3`), so a number never changes when a pane starts or ends an agent or changes program, only when a pane opens or closes before it; else by the program it runs now (`zsh`, even after an agent ran in it); else `terminal`. Never the terminal's title. Click a row or press `Enter` to go to that terminal, whatever `click` says. They are never counted: not on the radar, in a space's marks, the away line or the history. They show within about 5 s, like agents. No effect with `groupBy: "none"`, `view: "radar"` or `view: "status"` |
| `newSpace` | `false` | timeline | `true` puts a `+` in the timeline's header that makes a new space (Herdr's `space.new`, as the `+` of Herdr's spaces list), and makes a right-click on a space's row open Herdr's own menu for that space (rename, worktrees, close). Off, neither is there and a right-click on a space's row does nothing |
| `tab` | `true` | timeline | `false` hides a timeline block's own `tab` button; in a timeline-only block its row then shows only while there is an away line (beside a radar the row keeps its room). The default and compact layouts set it to `false` on their timeline, as their status header has the button |
| `block` | unset | status | the layout id of this status header's own block: 0.3 s after the header's size last changed, and within 5 s of the window's height or the zoom changing, herdradar checks the block against the window, and if every other block in its column could not have its least height (its `min`, or a fixed block's size), asks Herdr to make the header shorter, never under its own `min`, then checks again. Only a `view: "status"` block does this. The default and compact layouts set `"status"` |

A large tab opened from a block shows both views and takes that block's other props along, `tab` and `block` excepted (`terminals` and `newSpace` only when on).

If you place the mod in more than one block, give every block the same `historyDays`: each copy applies its own value to the one shared history, so with different values whichever copy is recording deletes by its own. A copy with `0` only keeps to itself: it writes nothing and deletes nothing.

## Keys

- `Tab` reaches blips, rows, the `tab` button, the `+`, the way back, the centre (while it is a control), slice names, space rows, the timeline's title, the status header (while it is a control) and the marks on its tall dish (least urgent first), the away line and its `×`; the control with keyboard focus shows an accent ring. `Enter` does what a click does.
- On the timeline, `Up` and `Down` move through the rows (scrolling to the one they reach), `Right` opens a space, `Left` folds it and `Enter` goes.
- Herdr's own next-agent and previous-agent keys walk the agents in the radar's urgency order, so you can reach the most urgent agent without the pointer. If another mod on screen sets an order of its own, herdradar's comes back within about five seconds.
- `keys.json` in this repository holds one optional key, `ctrl-shift-h`, which opens herdradar large in a tab. Merge it into the `keys.json` in your Herdr home if you want it.
- `ctrl-shift-l` is Herdr's own layout switch.

## Without Herdr's spaces list

The default and compact layouts have no Herdr spaces list: the timeline names every space, and with the props above it goes to a space, makes one, renames, closes and handles worktrees through Herdr's own menu, and lists each space's terminals. The tab bar's `+` also offers New space and New worktree, and closing a space's last tab closes the space.

What they do not offer by mouse, because only Herdr's spaces list does:

- reordering spaces by dragging (a drag on the timeline zooms it);
- grouping spaces by machine: folding a machine's group, its status (connected, asleep, needs a login, rebuilt) with the Connect and Copy buttons, its warning control that explains the fix for agents that stop on a disconnect, and its own `+` for a new space on that machine, which matters for a machine that has no space yet (Add machine and Settings are still in the footer);
- each space's repo, branch and ahead and behind counts after its name, and worktree spaces nested under their repo's space. Herdr's spaces list is also what keeps worktree spaces sorted under their repo; without it, Herdr's order (and so the timeline's) stays as it was left.

For any of these, switch to the classic layout (`ctrl-shift-l`), or put the list back in your copy of the default layout: add this block to the `side-top` column, between `status` and `timeline`, and the list and the timeline share the column's height.

```json
{ "id": "spaces", "type": "block", "size": { "weight": 1 }, "content": { "mod": "spaces" } },
```

## History

herdradar records each status change itself, one line per change, in day files under

```
<Herdr home>/mods/herdradar/.history/
```

The Herdr home is `$HERDR_APP_HOME` when set, else `~/.config/herdr-app`. A line holds a time, the status before and after, the agent's terminal address, its space's name, the agent's label (a pane's name, else a tab's, else the program's) and its program. It never holds terminal text, a terminal title or a folder path.

History starts when you first use the layout. A day file `historyDays` days or more old is deleted once a day (with 30, today and the 29 days before it are kept); with `"forever"` nothing is ever deleted. To delete all of it, close Herdr and remove the `.history` folder (done while Herdr runs, agents that are not changing show as "not recorded" until their next change or the next UTC day). Removing the mod removes its history too.

With `historyDays` set to `0` nothing is written, read or deleted: day files already on disk stay as they are. The timeline then shows only the current session (kept in memory for up to seven days), and the card shows an agent's wait but lists no changes.

A very busy day continues in numbered parts: `2026-03-14.jsonl`, then `2026-03-14.2.jsonl`, and so on, each under 900,000 bytes. Herdr will not read a file over 1 MiB, so a single file past that size (one written by hand or by another tool) stops the history loading: the timeline keeps the bars it last loaded and says "history not loading" underneath until the file is made smaller or removed.

## Providers

Another tool can tell herdradar what it knows about an agent, for example that it is really waiting on a person, or how important the wait is, by writing small event files into `mods/herdradar/.inbox/<name>/`. herdradar draws what a provider says over its own record, and wherever a provider says nothing its own record shows. A provider may also mark a wait as an interrupt: the radar's centre (and the status header's dish) then pulses gently for about five seconds when the interrupt begins and keeps a still ring for as long as it lasts (with `motion: false`, only the ring), and that is all herdradar does about it (no notification, no sound). The contract for provider authors is [docs/contract.md](docs/contract.md); herdradar ships no provider and never runs one.

With contract 1.1 a provider may also say which area of the work an agent, or a sub-agent inside it, is in (a short name such as `api` or `docs-site`, shown as written), when work is handed from one agent to another, when two agents are in the same area at once, and who messaged whom (a request, a reply or a relay; never the text). With such a provider installed you see:

- **Area strips.** Thin coloured strips under an agent's status bar show which area it worked in: the agent's own first, then one for each sub-agent the provider reports inside it, up to four per row. More are counted as `+n` after the row's name. Hover a strip for the area and how long. The `subagents` setting does not hide these strips.
- **Clash.** A thin strip in the blocked colour under the area strips of both agents for as long as they were in the same area.
- **Handoff.** A thin tick on the strips of the agent that received the work. Hover it for who handed it over.
- **Message.** A small tick above the sender's bar; hover it for the kind and the receiver. On the radar, a straight line joins the two agents' blips for 30 seconds after a message (the eight newest at most).
- **Busy stretches.** On a wide window many marks can land on the same spot. They merge into one, and its hover gives the count (`12 messages`, `3 handoffs`). A very short stretch of work is still drawn wide enough to see.
- **Legend.** Directly under the last row, a swatch and name for each area visible in the window (sixteen at most, then `+n`).

Area colours come from your theme's terminal colours, and the same set of areas keeps the same colours (adding an area can shift the others). The only words a provider puts on your screen are area names and its own name: no ids it makes up are shown, and an agent herdradar cannot name reads "another agent".

The line under the timeline counts what was skipped. A provider's line of a kind it did not declare counts as a skipped provider line, and since wider windows read more days, that count can change with the window.

## Build it yourself

[RECIPE.md](RECIPE.md) is the full specification: another agent with an empty folder can build the layouts and the mod from it.

## Tests

The tests run without Herdr, on Node 22.15 or later (tested on Node 24), with no dependencies:

```
npm test
```

## Licence

Apache 2.0. See [LICENSE](LICENSE).
