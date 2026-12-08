# Provider contract (v1.1)

herdradar records each agent's status itself, from what Herdr reports. A **provider** is any other program that knows more: an attention tracker that can tell when an agent is really waiting on a person, a review queue, a tool that manages a group of agents and knows where each one works and who messaged whom. A provider writes small files into herdradar's inbox, and herdradar draws what they say over its own record.

herdradar never runs a provider, never reaches the network for one and never reads outside its own folder. The provider is the one that writes; herdradar only reads its inbox.

## The rule that matters most

**Where a provider says nothing, herdradar's own record shows.** A provider never has to cover every agent or every minute. It covers what it knows, for as long as it knows it, and the built-in record fills the rest. Removing a provider's folder puts everything back as it was.

## Where the files go

```
<Herdr home>/mods/herdradar/.inbox/<name>/
  provider.json
  2026-03-14.jsonl
  2026-03-15.jsonl
  2026-03-15.2.jsonl
```

- The Herdr home is `$HERDR_APP_HOME` when set, else `~/.config/herdr-app`.
- `<name>` is 1 to 32 characters of `a-z`, `0-9` and `-`. A folder with any other name is ignored and not counted.
- Create `.inbox/<name>/` yourself if it is missing.
- One file per UTC day, named by the date of the events in it. A day may continue in numbered parts, `2026-03-15.2.jsonl`, `2026-03-15.3.jsonl`, and so on (no `.1`, no leading zero); herdradar reads a day's parts in numeric order after the plain file, as if they were one file.
- Symbolic links are not supported: put real files in a real folder.
- A file (or part) larger than 1 MiB is skipped whole. At most 16 providers are read, and each is heard on at most 512 agents for attention (the first it names, in time order; a state line for a further agent is ignored, not counted as bad).
- Files are UTF-8, one line per event, each ending in a newline.

## `provider.json`

```json
{ "version": 1, "name": "my-tracker", "roles": ["attention"], "priority": 50 }
```

| Key | Value |
|---|---|
| `version` | `1` |
| `name` | the folder's name |
| `roles` | a non-empty list of `"attention"`, `"activity"` and `"comms"`, each at most once (a manifest that repeats a role, or names another, is refused) |
| `priority` | an integer from -100 to 100. herdradar's own record sits below every provider |

These four keys and no others. A folder whose manifest is missing or invalid is skipped.

## Roles

A provider is read for the roles it declares. A line whose `kind` belongs to a role the provider did not declare is bad: it is skipped and counted.

| Role | Kinds | What the lines say |
|---|---|---|
| `attention` | `state` | an agent's status; herdradar draws it over its own |
| `activity` | `work`, `handoff`, `clash` | where each agent (and each of its sub-agents) works, handoffs between agents, and two agents working in the same area |
| `comms` | `msg` | who messaged whom, and whether it was a request, a reply or a relay |

`beat` belongs to every role.

## Events

One JSON object per line, appended to the day's file. Every key is required unless marked optional, and no other key is allowed. Leave an optional key out rather than set it to `null`: `"sub": null` makes the line bad. A line that breaks a rule is skipped and counted; it never stops the rest of the file from being read.

### Attention

**`state`**: what an agent is doing from this moment on.

```json
{"v":1,"id":"7f3a-12","ts":1773478800000,"kind":"state","agent":"t4","to":"blocked","importance":0.8,"ref":"ask-12","interrupt":true}
```

| Key | Value |
|---|---|
| `v` | `1` |
| `id` | unique within your provider: 1 to 160 of `A-Z a-z 0-9 _ : . -`. A line whose id was already seen is ignored and is not an error, so appending a line twice is harmless |
| `ts` | when it happened: milliseconds since the epoch, a number, never negative |
| `kind` | `"state"` |
| `agent` | the agent's Herdr terminal address, as `hc ls` (`hc` is Herdr's command-line tool) and Herdr's `agents()` give it (`t4`): 1 to 64 of `A-Z a-z 0-9 _ : . / -` |
| `to` | `"working"`, `"blocked"`, `"review"`, `"done"`, `"idle"`, or `null` |
| `importance` | optional, 0 to 1 |
| `ref` | optional: your own id for the thing being waited on, same characters as `id` |
| `interrupt` | optional: `true`, and only `true` (any other value makes the line bad). Meaningful with `to` `"blocked"` or `"review"`; on any other `to` it is accepted and ignored |

- `review` means the agent wants a look. herdradar draws it as `done`.
- `null` means "I no longer know": your span ends and herdradar's own record shows from there.
- `interrupt` says the wait should break into what the person is doing. While at least one agent shown on the radar has a live interrupt, the radar's centre pulses for about five seconds when it begins and then keeps a still ring. It ends with its span, like the rest of the state: at your next `state` line for that agent (say it again to keep it), at `to: null`, or after a silence. herdradar only draws it: it sends no notification and makes no sound.
- `importance` moves a waiting agent toward the centre of the radar: at 0 it starts at the outer edge of its ring like any other, at 1 it starts at the inner edge. Waiting moves it further in from there. It does nothing for an agent that is working or idle.

**`beat`**: "I am still running and nothing changed."

```json
{"v":1,"id":"beat-1773479100000","ts":1773479100000,"kind":"beat"}
```

Exactly those four keys.

### Activity and comms

These kinds share a few rules:

- `id` and `ts` are as for `state`: `id` is 1 to 160 of `A-Z a-z 0-9 _ : . -`, unique within your provider.
- `agent`, `from`, `to` and the entries of `agents` are Herdr terminal addresses, the same characters as `state`'s `agent`.
- `sub`, `fromSub` and `toSub` name an in-process sub-agent of that agent (one that has no terminal of its own): 1 to 64 of `A-Z a-z 0-9 _ : . -`. Your own ids; herdradar only tells them apart.
- `area` is a slug: 1 to 32 of `a-z`, `0-9` and `-`, starting with a letter or digit (`api`, `web-app`). **herdradar shows an area on screen exactly as written**, so it must never be a path, a title or task text: pick short, stable names.

**`work`**: where an agent (or one of its sub-agents) works from this moment on.

```json
{"v":1,"id":"w-1201","ts":1773478800000,"kind":"work","agent":"t4","sub":"s1","area":"api"}
```

| Key | Value |
|---|---|
| `v`, `id`, `ts` | as above |
| `kind` | `"work"` |
| `agent` | the agent's terminal address |
| `sub` | optional: the sub-agent doing the work; without it, the agent itself |
| `area` | a slug, or `null` for "no longer working in an area" |

**`handoff`**: one agent handed work in an area to another, at that moment.

```json
{"v":1,"id":"h-88","ts":1773479100000,"kind":"handoff","from":"t4","to":"t7","area":"billing","fromSub":"s1"}
```

| Key | Value |
|---|---|
| `kind` | `"handoff"` |
| `from`, `to` | terminal addresses, never the same |
| `area` | a slug |
| `fromSub`, `toSub` | optional: the sub-agent on either side |

**`clash`**: two agents worked in the same area at the same time.

```json
{"v":1,"id":"c-9","ts":1773479400000,"kind":"clash","agents":["t4","t7"],"area":"api","firstTs":1773478900000,"lastTs":1773479350000}
```

| Key | Value |
|---|---|
| `kind` | `"clash"` |
| `agents` | exactly two different terminal addresses, in any order |
| `area` | a slug |
| `firstTs`, `lastTs` | when the overlap was first and last seen: milliseconds, `firstTs` ≤ `lastTs` ≤ `ts` |

A later clash for the same two agents (in either order) and area whose span overlaps or touches an earlier one (neither ends before the other begins) extends it, so restating a clash with the same `firstTs` and a later `lastTs` grows it. Clashes with a gap between them stay separate.

**`msg`**: one agent sent another a message, at that moment. Never its text.

```json
{"v":1,"id":"m-301","ts":1773479500000,"kind":"msg","from":"t7","to":"t4","type":"reply","re":"m-300"}
```

| Key | Value |
|---|---|
| `kind` | `"msg"` |
| `from`, `to` | terminal addresses, never the same |
| `type` | `"request"`, `"reply"` or `"relay"` |
| `re` | optional: the `id` of the message this one answers, same characters as `id` |
| `fromSub`, `toSub` | optional: the sub-agent on either side |

## How spans are built

- A `state` event opens a span for its agent. The span ends at that agent's next `state` event from you.
- A span stays open **only while you keep writing**. Write a `state` or `beat` line at least every 5 minutes while you run; a `beat` is for when nothing changed. Only these two kinds keep attention alive: a provider that also writes activity or comms lines still needs them.
- A silence of 15 minutes or more between two of your valid lines, or after your last one, ends every open span 15 minutes after the line before the silence. herdradar's own record shows from there. This holds for the past too: starting again later does not bring the old spans back, so after a restart say each agent's state again.
- State each agent's status again at least once per UTC day: a `state` line with the same `to` and a new `id`. herdradar reads attention from only the last two UTC days of your files, so an older state that was never restated is not seen.
- An event dated in the future is ignored until its time comes.
- Lines may be appended out of order; they are sorted by `ts`.

Work spans follow the same rules:

- A `work` line opens a span for its agent, or for its sub-agent `sub`, in its `area`. The span ends at the next `work` line for the same agent and `sub` (which opens the next span, unless its area is `null`). A line with the same area as the open span continues it.
- Your silence ends work spans as it ends states: 15 minutes without any valid line from you, of any kind, ends every open span 15 minutes after the line before the silence.
- Restate each open work span at least once per UTC day. herdradar reads activity and comms for every UTC day from the start of yesterday, or from the start of the timeline's window when that is earlier, so a span opened before them and never restated is not seen.
- `handoff`, `clash` and `msg` are moments, or carry their own span, so the silence rule does not end them.
- An agent's sub-agent lanes keep the order of each sub-agent's first `work` line among the days read (then by `sub`).

## Limits

Per provider, among the lines read for the window:

- At most 64 different areas. A line that would name a 65th is bad.
- At most 16 different sub-agents per agent (over `sub`, `fromSub` and `toSub`). A line that would name a 17th for one agent is bad.
- Lines are counted in the order herdradar reads them: the oldest day file first, then line by line as written. A line dated after now counts toward no limit; like any event in the future, it waits for its time.
- herdradar reads up to eight UTC days when its longest window is shown, so stay under the limits across your last eight days of files.

## When two providers disagree

For each agent and each moment, the provider with the highest `priority` that has a span there is drawn. Between equal priorities, the name that sorts first wins. Below all of them is herdradar's own record.

Work spans are resolved per lane: an agent's own lane and each sub-agent's lane. For the window shown, a lane comes whole from the provider with the highest `priority` that says something about it there (a `work` line for it in the window, or a span reaching into it); equal priorities go to the name that sorts first. Handoffs, clashes and messages from every provider are all kept.

## What herdradar does with an agent it cannot see

The address is the only link between your events and an agent. herdradar shows provider data only for agents in Herdr's live list, so events for an address that has gone are ignored. A handoff, clash or message is shown only while every agent it names is live. Herdr may give a closed terminal's address to a new one; write `"to": null` when the thing you were tracking ends, so an old span cannot attach to a newcomer.

## Privacy

The contract has no field for text, and that is on purpose. No message, prompt, command, file path, terminal title or summary can be sent through it: a `msg` line says who wrote to whom and of which type, never what. `id`, `ref`, `re` and the sub-agent keys take identifier characters only; put ids in them, never words. An `area` is shown as written, so keep it a short neutral name.

## Versioning

`"v": 1` and `"version": 1`, in 1.1 as in 1.0: 1.1 only adds, and a provider written to v1 keeps working unchanged. What 1.1 means for a provider:

- The `activity` and `comms` roles carry events: `work`, `handoff` and `clash` for activity, `msg` for comms. See [Roles](#roles).
- A provider is read for the roles it declares, and a line of a kind whose role it did not declare is bad. A provider without the `attention` role is read for the roles it does declare.
- Activity and comms are read for every UTC day from the start of yesterday, or from the start of the timeline's window when that is earlier (up to eight days for the `7d` window); attention reads the last two UTC days.
- Limits: 64 areas per provider, 16 sub-agents per agent.
- A reader that predates 1.1 skips a provider without the `attention` role whole, so write activity and comms as a provider of their own beside your attention provider: an older reader then skips that provider whole instead of counting its lines as bad.

A provider written to this page keeps working for every release that reads v1. A change that would break one becomes v2, read beside v1.

## Checklist for a new provider

1. Create `.inbox/<name>/` and write `provider.json`.
2. On each change you know of, append one `state` line to today's file.
3. Every 5 minutes without a change, append a `beat`.
4. At least once per UTC day, restate each agent you track: a `state` line with the same `to` and a new `id`. herdradar reads attention from only the last two UTC days of your files, so an older state that was never restated is not seen.
5. When you stop tracking an agent, append `"to": null` for it.
6. For activity and comms, use a folder of your own with `"roles": ["activity"]`, `["comms"]` or both. Append a `work` line when an agent starts in an area, `"area": null` when it stops, and restate each open span at least once per UTC day; append `handoff`, `clash` and `msg` lines as they happen. Keep writing a `beat` every 5 minutes without other lines.
7. To uninstall, delete your folder.
