# The input and output streams and the Feed

## 1. What the owner sees and does

Agents and services post what was asked and what was answered into two streams, input and output. His routes decide
where each entry shows: the PC's feed panel, every tablet, phone or TV, or one named screen, and in which pane. A
tablet's Feed tab shows, by default, questions on one side and answers on the other, each answer marked with the
question it answers; a long answer shows its summary or opening lines with Full text (the whole entry as safe
Markdown, its contents beside it, Read aloud from a tapped paragraph) and Read aloud. The PC's feed panel opens by
itself when an entry is first routed to the PC; its × hides it until the next new one.

In Settings, Input and output: who can use the streams (a row per repo or service with four switches, kinds and
"only its own conversations"), how long entries are kept (in memory only), where things go (routes, top to bottom,
with Stop here), the PC panel's layout, each screen's layout, the built-in layouts and views with Duplicate, and his
own views and layouts. An agent with no row is refused and can ask him for one; his Approve only ever widens a row.
(Reading aloud, the voice and speakers are in voice.md.)

## 2. Behaviour

### An entry

```
io-entry.v1: kind (question, transcript, prompt, message, command, answer, update, result, notice) and text (1-200,000)
  required; format plain|markdown; summary (600); spoken (20,000); language; conversation; in_reply_to (an input
  entry); urgency fyi|needs_you (default)|urgent; partial; links (20, {label, url}); media (8 ids); expires_at
the overlay fills: id "io-" + 16 hex, seq (the stream's running number), stream, from (the caller's principal),
  posted (UTC), delivery {shown_on [], spoken "no", spoken_to 0, opened_full false}
a sender naming a filled field -> refused "<field> is set by the overlay"
expires_at needs a time zone and must be in the future
text is plain or Markdown and never run as code
```

### The streams (memory only)

```
two streams, input and output; nothing is written to disk
held for io-keep minutes (5-1440, default 240) or until expires_at, whichever comes first
each stream at most 2000 entries and 20,000,000 characters of text + summary + spoken; the oldest go first
post(stream, who, fields) -> {id, seq, stream}; every listener (the router, the voice's "the owner spoke" check) is told
  after the lock is let go; a listener's failure is logged ("io": "listener failed") and the post stands
io_update(id, fields): only the sender's own entry, only while partial; may change text, format, summary, spoken,
  language, links, media, partial, urgency, expires_at (not kind, conversation, in_reply_to); each change takes the
  stream's next running number and moves to the end; partial false makes it final ("<id> is complete (partial false):
  it is final")
read(stream, after, from?, kind?, conversation?, timeout_s 0-300):
  after past the newest (the overlay restarted) -> from the start
  waits for a matching entry, woken by every post and update and at least once a second; the grant is checked again
    each time it wakes, so a grant taken away ends a waiting read within a second
  own_only: only what the reader posted, answers to those (in_reply_to) and conversations it posted in
  reply {entries, last_seq, more}; at most 400,000 characters a reply (at least one entry)
deliver / shown: the overlay's own delivery fields (not a change: no new running number, routes not told again)
```

### Grants (the io-grants setting)

```
a row per principal (up to 40): input_post, input_read, output_post, output_read (each true|false), kinds
  (comma-separated; empty: any), own_only, granted (date last approved)
every live token holds the io scope; the grant is the real permission
check(action, kind?): no row or switch off -> 403 no_grant "<who> has no grant to <send input|read input|send
  output|read output>; ask owner for one with io_access_request"; kind outside the row's kinds -> "<who>'s grant allows
  only <kinds>; ask owner for <kind> with io_access_request"
io_update is checked as a post on its stream; a read as a read
io_access_request(input_post?, input_read?, output_post?, output_read?, kinds?, own_only?, why?):
  at least one switch true, else refused
  widen(row, request) is None (already allowed) -> {status "unchanged"}
  else an ask: "<who> asks to <switches>[, only <kinds>][, only in its own conversations]." and, when it has a row,
    "; its grant would then let it <everything the row would allow>." with why as the detail
  Approve: the row as it is now must equal the row the ask was worked out from, else refused "<who>'s io-grants row
    changed since it asked; nothing changed: ask again"; the row is widened and dated (granted = his local day)
widen: switches asked for turned on; kinds = the union (empty, any, if either side was any); own_only kept only if
  both had it; never narrows
```

### Routes (the io-routes setting)

```
up to 40 rows: label, on, stream (input|output), from (senders), kinds, urgency (each comma-separated; empty: any),
  target (pc | tablet | phone | tv | screen:<name>), pane (1|2), speak (never|summary|full|spoken), speaker
  (showing | pc-default | device:<name> | screen:<name>), when (always|session|not_quiet|not_video), stop
default rows: "Answers to the tablet" (output -> tablet pane 2, speak summary on pc-default), "What I said to the tablet"
  (input -> tablet pane 1, never spoken)
route(rows, entry): top to bottom; a row that is on and matches (stream; and senders, kinds, urgency when given; an
  entry with no urgency counts as needs_you) adds (target, pane) once; the first matching row whose speak is not never
  names the speech; a row with stop ends the list
who sent an entry never decides where it goes; an unmatched entry is not shown anywhere
screen:<name>: the screen's name lower-cased, each run of other characters one hyphen ("Fire HD 10" -> fire-hd-10);
  a screen is reached by screen:<its name> and by its kind (tablet, phone, tv)
Router keeps per target the entry ids and panes, in the order each was first placed (an update keeps its place), at
  most 500 per target; an update no row takes any more leaves the targets it was on; the entry itself is read from the
  streams when drawn, so one the streams dropped is gone everywhere
speech: passed on once per entry, when it is complete (partial false), to the voice (voice.md)
```

### Screen layouts and view styles

```
a view (io-layouts.v1): id, label, stream (input|output|both: each answer with its question), style (a view style id),
  text_role (body|strong|heading|key), show {source, time, kind, partial}, karaoke, summary_over (0-5000, default
  600; 0 always full text), keep (1-500, default 50), follow (always|unless_scrolled)
a screen layout: id, label, arrangement (full | side_by_side | stacked | auto: side by side when wide, stacked when
  tall), panes (1 for full, 2 for a split; each a view, a share, a filter {from, kind}), now_speaking (bar|none)
shipped (io_layouts/shipped.json):
  views    input-log "Input log" (input, log), answers "Answers" (output, cards), tv-captions "TV captions" (output,
           captions), latest "Latest answer" (output, latest)
  layouts  split-qa "Questions | Answers" (auto: input-log, answers), answers-only (full), tv-captions (full),
           stacked-phone (auto: input-log, latest)
  defaults tablet split-qa, phone stacked-phone, tv tv-captions, pc split-qa
view styles (screens/page/views/styles.json): log "Running log", chat "Chat bubbles", captions "Big captions",
  latest "Latest only", cards "Cards with summary"; each a template and a stylesheet
  the list is refused (its last good copy stays) when a listed file is missing, a template lacks its pane or entry
  part, or a template holds a script, a style attribute or an event handler
his own layout files in runtime/io_layouts (read again when they change; each one's last good copy in
  runtime/io_layouts.last); a file is refused, with its first reason, for its schema, an unlisted style, a pane naming
  no known view, a split without two panes, a default naming no layout; an id already shipped is the shipped one
which layout: the screen's row io_layout, the io-pc-layout setting for the PC (default split-qa); none or unknown ->
  the default for its kind, and the page says why ("No screen layout <id>: the <kind> one is in use")
Settings: Screens (a layout per screen), PC panel layout, Built-in layouts and Built-in views (read-only, Duplicate),
  My views and My screen layouts (up to 8 each, drawn from the schema): written to runtime/io_layouts/cog.json, checked
  whole first, a change that would be refused is refused with the reason; a view still used by one of his layouts
  cannot be deleted ("<view> is used by <layout>; change that layout first"); a new row's id is made from its name and
  kept when renamed; Duplicate adds a copy under a free name
screen_layout_set(screen, layout) (scope control): at once, as the Screen layouts pick; unchanged when it already is
```

### What a screen gets (the Feed tab)

```
view(targets, kind, layout_id, seen?, where?):
  the layout's panes, each view with defaults filled; the styles' files (/screen/views/<file>)
  each entry placed for the screen's targets and still held: into the pane its route named if that pane's view takes
    its stream, else the first pane that does, else not on this screen; the pane's filter and the view's show.partial
    apply; each pane keeps its view's newest keep
  an answer carries its question (in_reply_to; read from the input stream if not shown; 300 characters); a question
    says whether an answer shown here answers it; the newest answer and its question are the pair the page marks
  text cut at 4000 characters (clipped, chars); spoken cut there too; links only http or https with a host
  version = a digest of all of it; a page already holding it gets {version, same: true}
  each entry in a new version gets "<screen:name or pc>/<view id>" added to delivery.shown_on
the page (screen.js): each pane from its style's template, slots filled with textContent only, a link only for
  http/https; scroll follows new entries at the foot (or always), else "Jump to latest"; an entry longer than its
  view's summary_over shows its summary (or opening sentences) with Full text and Read aloud
Full text: GET /screen/entry (only an entry this screen's Feed shows, else 404) -> views/full.html: Markdown (headings,
  lists, quotes, code, tables, links) built from DOM nodes with textContent only, a link only for http/https, its
  contents beside it, Read aloud from here on a tapped paragraph; opening it sets delivery.opened_full
```

### The PC feed panel

```
key io-feed, panels.json "feed"; the io-pc-layout's panes, each a section (the view's label) of rows, newest first, at
  most 30 per pane; none -> "Nothing yet."
a row: the summary when the entry is longer than summary_over and has one, else the text (300 characters); under it
  sender · Kind · HH:MM (local) and ' · answers: "<question>"'; a partial entry is marked live
an entry first routed to pc -> the panel opens (drawn again on each change while open)
the owner's x -> closed until the next new entry routed to pc; lost by the host -> drawn again at the next change
io-pc-layout changed -> drawn again; no buttons on it
```

## 3. Sources

Read at Synapse_Overlay master `885a329` (2026-11-16).

- Entry: `schemas/io-entry.v1.schema.json` (description, properties, required kind and text).
- Streams: `synapse_overlay/io_hub.py:1-28`, `io_hub.py:43-56` (limits), `io_hub.py:150-336` (post, update, read,
  deliver, shown, own).
- Grants: `io_hub.py:67-131` (grant_of, check, widen, ask words); `synapse_overlay/agent_tools.py:331-364`
  (io_access_request); `synapse_overlay/service.py:79-83` (every token holds io), `service.py:692-718` (tools),
  `service.py:1030-1062` (checks), `service.py:849-850` (no_grant 403).
- Routes: `synapse_overlay/io_router.py:1-126`; settings `schemas/overlay-settings.v1.schema.json:35-56` (io_route),
  `:197` (io_grant), `:470-475` (io-grants, io-keep, io-routes, io-pc-layout, io-my-layouts, io-my-views),
  `:28-31` (the io group's sections and readouts).
- Layouts and styles: `schemas/io-layouts.v1.schema.json` ($defs view, screen_layout, pane);
  `synapse_overlay/io_layouts/shipped.json`; `synapse_overlay/screens/page/views/styles.json`;
  `synapse_overlay/feed.py:1-32`, `feed.py:49-60` (limits), `feed.py:63-133` (links, styles check), `feed.py:136-242`
  (IoLayouts), `feed.py:283-439` (CogLibrary); `agent_tools.py:169-180` (screen_layout_set); `service.py:639-647`.
- Screen view: `feed.py:443-563`; `synapse_overlay/screens/pages.py:11-14`, `pages.py:100-109`;
  `synapse_overlay/screens/page/screen.js:9-16`, `screen.js:32-34`, `screen.js:215-240`;
  `synapse_overlay/screens/page/karaoke.js:7-9`, `karaoke.js:163-200`.
- PC panel: `feed.py:566-638`; `synapse_overlay/panels.json:63`; wiring `synapse_overlay/main.py:388-399`.
- Settled: decisions.json 2026-11-13 (every live token holds io; the grant is the permission), cited at
  `service.py:79-81`.

## 4. What the HUD does not have yet

Has:

- input_post and output_post tools (`data/seed/tools/input_post.json`, `data/seed/tools/output_post.json`) into two
  in-memory streams with running numbers, ids "io-" + 16 hex, io_keep minutes or expires_at, 2000 entries and
  20,000,000 bytes per stream (`synapse_hud/core/feed.py:16-19`, `feed.py:94-170`).
- Per-principal posting grants, refused 403 no_grant without one (`feed.py:76-79`, `feed.py:100-103`;
  `data/seed/settings/setting.io_grants.json`).
- Routes with on, stream, from, kinds, urgency, target, speak, speaker, when and stop, top to bottom; screen:<name> made
  as the overlay makes it (`feed.py:28-54`; `data/seed/settings/setting.io_routes.json`).
- A Feed tab on screens: a questions pane and an answers pane, an answer linked to its question, summary shown, sent only
  when its version changed (`feed.py:216-240`; `synapse_hud/pages/screen.js:238-280`).
- Speech of a routed entry (`feed.py:166-170`; voice.md).

Partial:

- Grants: only input_post and output_post per row; no input_read/output_read, kinds or own_only
  (`setting.io_grants.json` fields; `feed.py:76-79`).
- Routes: no pane field; every route lands in the one fixed split (`feed.py:216-240`).
- Layout: one fixed "split-qa" from the `io_split_qa` setting, two panes keeping 20 each
  (`data/seed/kinds/setting.json:1284-1297`); no full, stacked, captions or latest.
- An answer must reply to a held question of the same caller in the same conversation (409 question_unavailable,
  `feed.py:117-121`); the overlay takes any output entry.

Lacks:

- input_read and output_read (reading the streams, waiting, own_only, the 400,000-character reply budget).
- io_update and partial entries (live transcripts, streamed answers).
- io_access_request and widen-only grants dated on approval.
- The PC feed panel (opens on a new entry routed to pc, × until the next).
- Views and view styles (log, chat, captions, latest, cards from templates), Built-in layouts and views with Duplicate,
  My views and My screen layouts, his own layout files, io-pc-layout, a layout per screen, screen_layout_set.
- Long output: summary_over, Full text with safe Markdown and contents, Read aloud from here, opened_full.
- Links on entries (http/https only), the question-answer pair mark, "Jump to latest".
- delivery.shown_on and the other delivery fields.
