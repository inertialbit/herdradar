# herdradar, part by part

These pictures show the mod as it draws in Herdr, with made-up spaces and agents: space atlas holds api (blocked), web (done), docs and lint (working) and a plain terminal, tests; ops, orchard and harbor hold one or two agents each.

## The default layout

![The default layout in a dark theme](01-default-dark.png)

The default layout in a 1280 × 820 window: at the left, the status header (406 px, its dish at its largest) over the timeline and Herdr's footer; Herdr's tab bar and the active tab's terminal fill the rest. See [Pick a layout](../../README.md#pick-a-layout).

![The default layout in a light theme](02-default-paper.png)

The same layout in a light theme.

![The default layout in a short window](08-short-window.png)

A 1600 × 600 window: the header is cut down so the list keeps its least height, and `▾ more` at the list's bottom edge says rows go on below. See [Pick a layout](../../README.md#pick-a-layout).

## The status header

![The status header at its largest](03-status-header.png)

The header at 406 px in a 320 px column: the grip strip with its `tab` button, the dish with each space's letter on the rim and the current space's arc, the blocked mark, the two done marks, a dot per working or idle agent, and the three lines: who is waiting, the split, and who is next. See [Status header](../../README.md#status-header).

![The header's sizes side by side](04-header-sizes.png)

The header's sizes at 320 px wide, left to right: the small size at 90 px (a 40 px dish, two lines; a block that short is only in a layout of your own, as the shipped ones stop at 106 px), the short size at 106 px (the compact layout's), beside the words at 178 px, stacked at 262 px, and the largest at 406 px. See [Status header](../../README.md#status-header).

![The tall dish with a mark holding keyboard focus](15-mark-focus.png)

The tall dish with the blocked mark holding keyboard focus: the accent ring round the mark's box, as `Tab` reaches each mark of the tall dish. See [Keys](../../README.md#keys).

![The compact layout](09-compact.png)

The compact layout: the 106 px header, a 52 px dish beside the three lines, over the same timeline. See [Pick a layout](../../README.md#pick-a-layout).

## The timeline

![The timeline list](05-timeline-list.png)

The timeline as a list of spaces: atlas open, with each agent's row, its bars and its wait while blocked or done, and the terminal tests as a muted row with the `>_` mark and the accent edge of Herdr's focus; ops, orchard and harbor folded, each one track, ops with its done mark. See [Timeline](../../README.md#timeline).

![The same list at three time ranges](06-time-ranges.png)

The same list on `1 h`, `today` and `7 d`: the axis reads clock times on `1 h` and `today`, days on `7 d`. See [Timeline](../../README.md#timeline).

![The timeline zoomed into a stretch](16-zoomed-timeline.png)

The timeline zoomed into a stretch: the stretch's start and end at the axis's ends, and `back to today` in place of the window buttons. See [Timeline](../../README.md#timeline).

![The away line above the timeline](14-away-line.png)

The away line right above the timeline, after Herdr was not the window in front for 22 minutes: `away 22m · 1 blocked · 1 done`, blocked and done in their status colours, and the `×` that dismisses it. A faint band on the tracks marks the stretch it counts. See [Timeline](../../README.md#timeline).

![Herdr's menu for a space](07-space-menu.png)

Herdr's own menu for a space, which a right press on a space's row opens; for a space outside a git repo it holds Rename and Close. See [Props](../../README.md#props) (`newSpace`).

## The classic layout and the radar

![The classic layout](10-classic.png)

The classic layout: Herdr's spaces list at the left and, at the right, the radar over the `tab` row and the timeline. See [Pick a layout](../../README.md#pick-a-layout).

![The radar](11-radar.png)

The radar: one slice per space, named on the rim; api blocked in the inner ring, web and deploy done in the next, the working agents outside; the centre counts the blocked agent. Idle agents are hidden. See [Radar](../../README.md#radar).

![The details card](13-agent-card.png)

The card a click on a blip or a row opens: the agent's space and name, its status, its program (`agent`), its wait, its last three changes and **Go to agent**. See [Details card and large view](../../README.md#details-card-and-large-view).

## The large view

![The large view in a tab](12-large-tab.png)

The large view, opened by the header's `tab`: the radar and the timeline side by side in a tab, beside the default layout's column. See [Details card and large view](../../README.md#details-card-and-large-view).
