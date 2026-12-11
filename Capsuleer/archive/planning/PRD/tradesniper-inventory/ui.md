<!-- trace: BRN-0007 REQ-0007 -->
# TradeSniper-V2 capsules: UI side

Mined 26 Oct 2026 (review mode, read-only) by a sub-agent, for the Capsuleer schema set. Paths refer to the
TradeSniper-V2 repository's `ui/src`. Not checked against a running UI. "→" notes say where version 1 of the schema
set covers a finding.

## Not covered by the first proposal, or surprising

- **Capsules hold capsules.** Hosts own child capsules and each child has a home:
  - header, header.text, header.tabs and navigation
  - dock.\<bar\>, bar-controls.\*, dock-tabs.\* and dock-icons.\*
  - \<instance\>.filters, .paging and .counts

  Moving "anywhere" excludes other hosts unless home or move_to allows them (model.ts:270). → *Structure: type hosts
  with accepts; home.*
- **Bars are a second system beside capsules.** ui-bars and ui-bar-layout have about 25 fields (edge, order, show,
  opens, closed, push or float, expand, phone rule, frameless, split, name). Bars have their own cog, rename, Help and
  menu. Pages are the same (ui-page, ui-header, ui-nav). → *Bar, page and dock are capsule types; their fields are
  settings.*
- **Capsules made at runtime from other objects:** cog.\*, toggle.\*, expand.\*, split.\*, selector.\*, header.tab.\*,
  nav.\*, setting.\*, settings-cat.\*, bot-tile.\*, wallets.\*, pools.filter.\*, theme-switch.\*. Keys are limited to
  40 bytes and hashed beyond that. → *Families with a binding.*
- **Every setting field is itself a capsule** (setting.\*, settings-cat.\*): it can be pulled onto the page and
  returned home. → *setting_field family type.*
- **Each display form has its own renderer slot:** body, compact, plain, icons, line and toolbar; `display` chooses
  between them. → *Type forms.*
- **Some capsules keep working while hidden:** Voice, Ambient, Help, Alert, Notice, Animation. →
  *lifecycle.runs_hidden.*
- **Some capsules are protected:** appmap, appmap.restore and cog.top can't be hidden or removed, and cogs are kept
  visible on their bar. → *lifecycle.protected.*
- **Some capsules are transient:** pools.refusal.\<id\> and pools.request exist only while their request does. →
  *lifecycle.transient.*
- **The pane Hider** is a per-person visibility switchboard over its members.
- **Settings layering:** global override, then personal, then shared, plus system-only kinds, Make default, Reset all
  and a refusal list per setting. → *setting-value scopes; the type default layer added.*
- **Whole-shell layout snapshots** with a hotkey, wheel-switch preview, claim and journal bookkeeping, and screenshots.
- **Right-click configuration was its own setting** (ui-behaviours: actions per capsule, per type or global, plus
  suggested single-field actions). → *The menu is a capsule; items can be any setting.*
- **Capsules with their own data connections or gates:**
  - Attention and Alert keep their own connections and reconnect.
  - Bots and Blacklist are admin-only.
  - Sample data shows only on the dev server with ?sample.
- **Before sign-in:** sign-in, connection error and token refresh run before settings exist.
- **Hooks for agents:** data-cap, data-drag, data-resize, data-zone and data-visible-range, read by screenMap.ts.
- **Text is locale-scoped,** with label and tooltip and `{placeholder}` fill. A missing row shows its key.
- **Per-capsule styling barely existed:** only a whole-capsule shape, applied by `.ts-panel[data-cap]`, and global
  tokens scaled by scale.ts. → *Design group.*

## Identity

- Key (up to 40 bytes, token format), title, icon (shared/types.ts:6-8).
- Catalogue: id, title_key and purpose for about 120 entries, with wildcard families.
- Personal rename (up to 40 bytes) per capsule and per bar, with a reset link; blocked when a global override sets the
  name. → *text.name.*
- Bar names default to bar.name.\<key\>.
- Behaviour type is hider, page or the key's first segment, and decides the Behaviours scope type.\<type\>.
- The settings route (the dialog its cog opens): page, pools, graph, voice...
- Instance binding: several tables can share one table state.

## Text

- ui_text label (up to 160 bytes) and tooltip (up to 800 bytes) per key; a missing key shows the key.
- Title, status line, follows chip and "floating" tag.
- Tooltips are styled with --tip-\* and appear after --tip-delay; Escape dismisses them.
- Header tab labels per person (up to 40 bytes); nav page labels (up to 120 bytes).
- Notice text is a text key; alert speech text is up to 160 bytes.
- Placeholders `{x}`; units such as unit.px.

## Content

- Render slots: body, compact, plain, icons, line, toolbar.
- slot(): the heading row the body mounts its toolbar into.
- Count badge on the icon.
- Host children are drawn as icons or bodies.
- Dashboard tiles (number, donut, bar, line), flow and badge specs: 32 KB cap, whitelisted fields, no CSS or URLs.
- Pools table: 13 column options, expanded details (19 fields in 4 groups), section status lines.
- Pots, Bots, Blacklist, Wallets and Editor content as nested record capsules (bot-tile.\*, pot.\*,
  wallets.balance.\*).
- Graph: series, legend, ranges 1h/6h/24h/all/fit, crosshair, zoom keys.
- Video: provider addresses, local file, picture-in-picture.
- Chat: advisory line and composer, with the draft kept per key.

## Structure

- Hosts and nesting with home and loop refusal (model.ts:147-185).
- Header and navigation hosts.
- Page hosts: editor.page, wallets.page, bots.page, bot.page, bots.children, bot-fills.children, blacklist.page.
- Dock hosts; settings hosts (settings.\*, settings-cat.\*).
- The bot tile grid swaps tiles on drop.
- Containers placed inside each other are resolved lazily.
- A detached child keeps its binding.
- A fit-length dock can split into a new bar.
- Removing a capsule retires its settings.

## Placement

- Entry: key, target, display, shown, foldable. Order is list order; 256 entries at most.
- Targets: page, float, a bar, a host.
- moves: nowhere, anywhere or only, with move_to (up to 40 items).
- Default fill: the shared layout, then built-ins; hidden stays hidden.
- Display follows the place: icon in a rail, full in the page or floating.
- Drop, swap, reorder, up and down arrows; a Place-in menu limited to allowed targets.
- Floating:
  - position and width (200-2000) and layer (1-99, default 5), with a "floating" tag
  - Attention floats bottom-right when no position is set
- Keyboard nudge: 10 px, or 50 px with Shift.
- Pop-out: anchored to the icon, aware of screen edges, 460 px wide; closes on Escape or a click outside.
- Page title and description, tabs and page icons are detachable controls.
- A capsule returns home when its target disappears.
- Phone rule per bar: keep, hide, bottom or top, below 700 px.

## Layout

- Per capsule: width and height (40-2000, with min and max), resizable, resize_x.
- A capsule's own height setting (the Graph's, 160-900) is written to the Graph's own setting.
- Available room beats a minimum size; the body scrolls inside.
- gap_after: -1 means the place's gap, otherwise 0-200.
- Page gap 0-120 (default 16).
- Bars:
  - gap, gap_next, space above and below (side bars only)
  - edge, order (1-9), thickness (8-1200)
  - length full, fit or fixed
  - align, layer, on_top
  - row sharing, push or float, expand modes
  - resizable, with min and max thickness and a live size tag
- Page layouts: single column, host pages, the editor's linked view.
- Layout switching:
  - saved whole-shell layouts with capture and screenshot
  - wheel and hotkey switching
- A legacy ui-layout kind has no writer.

## Behaviour

- Fold:
  - foldable per placement
  - folded state stored per person; some capsules folded by default
  - the body stays mounted while folded
  - fold is off in pop-outs and dock tabs
- Compact shows only the heading and status line.
- inline: a small control in a bar. control: draws as itself, never framed or iconised.
- action(): clicking the icon operates the capsule instead of opening it.
- Pop-out, expanded and tab forms have no fold or up/down.
- Frameless comes from the bar, inline or icon form; a frameless host gets a handle.
- Bars:
  - show: always, slide or hover
  - opens: selection or manual
  - closed: rail, strip or hidden
  - push or float, can expand
- Hide or Remove, Restore from the App map, a confirmation with "don't ask again".
- An expanded dock shows tabs and icon selectors.
- Voice, Ambient, Help and Alert keep working while hidden.
- An easter egg: N brand clicks run the Notice and Animation.
- A newly dropped capsule is scrolled into view.
- Pools table: column filters, numbered multi-sort, pins, paging, text filter, saved views, row details, chain from
  the tabs.
- Editor: explorer toggle, lint delay, change feed, accepting or rejecting hunks.

## Appearance

- Theme presets and following the device's light or dark setting.
- About 90 colour tokens as CSS variables, hex only.
- Font: inter, system, serif or mono.
- Scalars: text size 11-20, corners 0-300%, density 60-140%, motion 0-300%, tooltip delay 0-3000 ms.
- Shadow: none, standard or deep.
- Background: none, grid, dots, glow, lines, an SVG background or a wallpaper (cycle, rest, frame, pause when hidden,
  reduced motion).
- Shape per theme and per capsule: rounded, square, squircle, bevel, notch, scoop.
- Colour scheme, minimum contrast and a WCAG pair check.
- Icons: the capsule icon, bar toggles, nav icons.
- Notice: warning, info or error; top or bottom; offset; layer.
- The hamster animation: size, step, duration, layer.
- Hider toggle and icon sizes.
- Nav style: list, grouped search or live cards.
- Debug colour per element (16 colours).
- Theme switch: 11 transitions, 200-5000 ms, a direction, applied to the whole page.

## Design: CSS parts per capsule today

There was no per-part setting. These classes are the named parts version 1's Design parts are drawn from.

- **Shared frame:**
  - the panel and its states: frameless, folded, compact, moves, by-edge, by-header, by-grip
  - head, title, heading, h2 title, tag, follows chip, status line, right side, slot, corner, move buttons, mini
    cog, fold, grip, body (sized), edges top/bottom/left/right, resize handles (y, x, xy)
  - frameless head and handle, inline, control
- **Shell and bars:**
  - bar modes: expanded, panel, strip, closed; floats, hot, fit, vertical, horizontal, frameless bar, has toggle
  - bar row, bar inner, strip, capsule list, group, bar head, bar name, dock name, bar body, columns
  - dock tabs, dock content, dock selector, own toggle, bar control, bar icons, cog capsule and dock
  - separators, bar resize, icon button (small, on), count badge, split
- **Overlays and feedback:** pop-out, floating, drag ghost, insertion line, swap, effect note, size tag, toast, drop
  zones (ok, over, no, hit), context menu and actions menu, backdrop, dialog with head and foot.
- **Shell chrome:** shell (locked, hide other cogs), page area, pools, header, nav, tabs, brand, account, tooltip.
- **Per capsule:**
  - about, alert (card, animated edge), ambient, appmap
  - attention (tiles, chart, flow, orbit, icons, dialog, error, reduced motion)
  - blacklist
  - bots (tiles with label, value and order; table; chart; axis; line; equity; ledger; controls; status colours for
    running, paused, stopped, paper, backtest, buy, sell, stranded, selling)
  - brand (logo, dark and light), chains (items, dot, name, behind)
  - chat (header, log, row, message, bubble, who, name, meta, compose, state, dot, empty, error, hint, info,
    advisory)
  - details (price, spark, symbol, groups)
  - editor: about 45 parts, including tree, tabs, canvas, code, caret, hunk, feed, pair, peer, results and status
  - feed log, graph and chart, help (spot, caption, copy, practice), hider (label, toggle, all, count, nested)
  - layouts (about 20 parts), menu actions (icon, danger, group, trailing, rename, remove), nav (about 15 parts)
  - notice and hamster, pinned chips
  - pools: table, header cells, column filter, chips, pager, badge, row, row fold, pin gap, popover and the whole
    settings-dialog vocabulary
  - pots, theme gallery and workshop, video, voice (controls, state, visualiser, speaker, subtitles, queue)
  - wallets (account, address, copy, amount, asset, balance, value, stale, stranded, unpriced)
  - sign-in, popup head and close, theme rules, wallpaper
- **Theme variables:**
  - surfaces and text: bg, surface, hover, chip, text 1-4, muted, eyebrow, topbar text, field, badge, count
  - lines: line 1-5, button, card, dialog, input and pressed borders
  - status and accent: gain, loss, good, warning, critical, info, error, focus, link, connection, primary, on-accent,
    demo, sign-in glow
  - side, nav and brand colours
  - tooltip and shadow
  - chart: background, text, grid, border, gap, crosshair, series 1-4, entry, take profit, stop, exit
  - scalars: font, text scale, corner scale, density, motion, tip delay, background image and size
  - runtime-only variables
- **Style hook:** the shape rules already target data-cap, so per-capsule styling can reuse it.

## Interaction

- Drag by the edge, the header or the grip. Frameless capsules always use the edges.
- Dragging:
  - starts after 5 px; shows a ghost, an insertion line, an effect note and drop zones
  - Shift skips hit-testing, Escape cancels, tiles swap
- Resize handles for capsules (y, x, xy) and bars; the right bar resizes from its left edge.
- The layout lock hides every drag and resize handle.
- The Actions menu opens on right-click, Shift+F10, the context-menu key or a 550 ms long press.
- Actions:
  - settings, hide, move, fold, pin, explorer, activate, delete, behaviours, suggested field actions, help, restore,
    rename
  - submenus with Back; arrow keys; focus returns afterwards
- Keyboard:
  - Ctrl+Shift+D for debug
  - Escape closes pop-outs, menus, dialogs and alerts and cancels a drag
  - arrows move a grip; panels can be reached with Tab
- Clicking the brand opens About.
- Help: right-click a capsule or bar for its Help; interactive tours; a practice layout.
- Screen map: a read-only picture for agents (placement preview, coverage, visible range).
- Sound needs a browser gesture; consent is remembered per person.

## Data

- Subscriptions: ui_text, chain, folds, settings, personal settings, settings requests.
- Some capsules have their own connections that reconnect after 2 s (Attention, Alert, Voice).
- Private views for layout claims and wallets; admin-only trading views.
- Reducers called:
  - fold, settings request, pin and unpin
  - acknowledge and repeat attention
  - layout claim and operation
  - blacklist add and remove
- Chat bridge with an Origin check; editor bridge path and timing.
- Graph: metric (8 options), lines from, max lines.
- Pools: quiet and stale thresholds, 8 age bands, unfunded, median window. States: live, quiet, stale, unsellable,
  drained, unfunded.
- Header tabs come from the chains.
- Sample data on the dev server only.
- Bot export, pruning and history settings are reached from capsule cogs.

## Logic

- A Header tab or Nav page shows only when both its own setting and its placement say so.
- A hidden host hides its children, which keep their placement.
- Theme rules: ordered time or page rules, a personal pick wins, up to 64 rules.
- Alerts: enabled, a quiet window, repeat every 5-3600 s.
- Voice state machine.
- Ambient mix and sleep timer.
- The 256-entry placement limit: setting fields are only stored once moved.
- Conflict and effect checks on drop.
- Lock and global overrides disable placement writes.
- Dock tab and expanded-bar state is kept in memory only.

## Settings

- About 30 ui-prefixed kinds, with global and user scope. ui-text is a registry kind scoped by locale.
- ui-capsule fields: moves, move_to, drag_with, resizable, resize_x, height and width with min and max, gap_after,
  floating position. The cog has Moving, Size, Spacing and Floating sections.
- Other kinds: placement, header, nav, page, shell (locked, show other cogs, logo path), bars, bar layout.
- Per-capsule dialogs through the cog, each with Arrange on top.
- Override scopes per field.
- Global overrides: one shared map kind/key/field to {enabled, value}; they win over both layers and are validated per
  schema. Master cog only.
- Per-field "yours" tag, Reset, Reset all, Make default (shared only), a saving indicator and refusal reasons.
- Behaviours: per capsule, type or global, item order, ask before remove.
- Settings capsules can move within their workspace, and categories can be reordered.
- Request flow: personal or shared, shown optimistically until the sync applies it.
- Master cog: About, master switch, themes dock, global overrides, behaviours, alert, theme rules, per-bar settings.

## Access

- Admin-only content (Bots, Blacklist), with admin reducers.
- canShare for Make default and shared edits. There are no roles: any signed-in person may change shared values.
- System-only settings have no personal layer.
- Placement can only be written when it isn't globally overridden.
- Protected capsules; delete only for personal hiders.
- Sign-in gate: session in sessionStorage, httpOnly refresh cookie, throttling and refusal notices.
- Sound consent per person.
- Refused values fall back and are listed, never guessed.

## State

- Fold state per person in the database; bar open state in the same table.
- Loading and connecting; database connection error.
- About 37 empty states, many of them addressable.
- Stale and unknown data: wallets stale or awaiting, pool quiet or stale, unknown asset.
- Errors and refusals:
  - a refusal toast (6 s), refusals per setting
  - attention disconnected, playback failed, help error or offline
- Pending: save-view chip, saving, layouts waiting, switch progress and rollback.
- Kept nowhere: selected pool, dock tab, expanded bar, pop-out, context menu, renaming, drag, sizing.
- Kept on the device: theme cache and chat draft (localStorage), layout previews (IndexedDB), session (sessionStorage).
- Reduced motion is honoured in the theme switch, wallpaper, dashboard, alert, notice and layouts.
- Responsive: phone width below 700 px (bar phone rule, narrow table columns, long press); the editor's explorer from
  700 px.
