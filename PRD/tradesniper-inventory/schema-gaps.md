<!-- trace: BRN-0007 REQ-0007 -->
# TradeSniper-V2 UI as capsules: what Capsuleer's schemas can't yet express

> Lead's check (28 Oct 2026): `design.schema.json` has no text alignment, line height, overflow or white-space property (confirmed); the shell's capsule list is hard-coded at `shell/Shell.tsx:410` onward (confirmed); TradeSniper's CSS files hold 126 lines using text-align, line-height, text-overflow or white-space, so the report's "about 210" likely counts component styles too (unverified).

Audit date 28 Oct 2026, read-only. Paths: TradeSniper files are under `D:/Projects/TradeSniper-V2/ui/src/` (seed is
`D:/Projects/TradeSniper-V2/settings/seed.json`); Capsuleer files are under `D:/Projects/Capsuleer/capsuleer-schemas/`.
`file:line` refers to the current files. I read the code only; I didn't run either UI.

## 1. Summary

- **Arrangement was data-driven; the look mostly wasn't.** Where things go was read from settings: which capsule sits
  in which bar or host, bar geometry and behaviour, movement rules, sizes, gaps, fold state, names, header tabs, nav
  pages and menu items. The look came from 81 colour tokens, a font, four scale multipliers, shadow strength, a
  background pattern and a shape per capsule. Nothing else about a part's look was data.
- **CSS measured by a regex scan of all 30 stylesheets (approximate):** 5,105 declarations. 951 (about 19%) read a theme
  variable. About 997 more (about 20%) have px/ms literals that `theme/scale.ts` multiplies by a scale token. The other
  ~60% are fixed literals. These counts include each capsule's content CSS (editor, bots, pools), not only the shell.
- **What capsules exist was hard-coded.** The catalogue of capsules (title, icon, body, forms, settings dialog) lives in
  `shell/Shell.tsx:410-642`. Bodies are React components.
- **Headline gaps (48 in total):**
  - theme tokens can't hold the scalars (text scale, density, corners, motion, tooltip delay) or background patterns,
    and no setting chooses the active theme;
  - `design.schema.json` Properties has no text alignment, line height or wrapping and truncation;
  - part states stop at six: no folded/open, loading, error, stale, invalid, drag/drop or data tones;
  - there's no dialog form and no notice type, and the order of overlay layers isn't defined;
  - several renderer inputs aren't decided: status line content, count badge, control kind, table filters/views/details,
    chart metric/scale and the navigation list;
  - layout can't set per-capsule arrangement, wrapping, grow or push-to-end, or a container with several named hosts.

## 2. Was capsule-driven

| Area | Settings kind (seed) | Read in |
|---|---|---|
| Bars: edge, order, thickness, length, length_px, align, layer, on_top, show, opens, closed, over (push/float), can_expand, expand, phone | `tradesniper.ui-bars` | `shell/model.ts:72-84`, used `shell/BarView.tsx:140-141`, laid out `shell/model.ts:363-432` |
| Bar arrangement: name, position in row, gap, gap_next, space above/below, resizable, min/max thickness, frameless | `tradesniper.ui-bar-layout` | `shell/model.ts:60-69, 82` |
| Placement per page: key, target (page, float, bar, host), display (full/compact/icon), shown, foldable, list order | `tradesniper.ui-placement` | `shell/model.ts:109-113`; fill and home fallback `118-185` |
| Capsule rules: moves, move_to, drag_with, resizable, resize_x, width/height with min/max, gap_after, float x/y/width/layer | `tradesniper.ui-capsule` | `shell/model.ts:247-267` |
| Header: tab source, counts, tab order, labels, shown | `tradesniper.ui-header` | `shell/model.ts:296-310` |
| Navigation: pages (key, icon, shown), style A/B/C | `tradesniper.ui-nav` | `capsules/nav/Navigation.tsx:67-135` |
| Page gap, per-page options | `tradesniper.ui-page` | `shell/Shell.tsx:1299` (`--gap`) |
| Theme: 81 colour tokens, font, text-size, corners, density, transition, tip-delay, shadow, background, shape, capsule-shapes, svg-background, wallpaper, switch-transition, colour scheme, contrast minimum | `tradesniper.ui-theme` | `theme/theme.ts:43-118`, `theme/scale.ts:9-29`, `theme/ThemeLoader.tsx:22-57`, `theme/schema.ts` |
| Theme rules (time or page) | `tradesniper.ui-theme-rules` | `theme/rules.ts`, `theme/ThemeLoader.tsx:26-31` |
| Text: label and tooltip per key, `{x}` placeholders | `tradesniper.ui-text` | `capsules/shared/text.ts:17-18` |
| Personal names | `tradesniper.ui-capsule-names` | `capsules/menu/Actions.tsx` |
| Right-click items per capsule, type or global; ask before remove | `tradesniper.ui-behaviours`, `ui-actions` | `capsules/menu/model.ts` |
| Notice: text key, style, position, offset, layer, duration; hamster animation | `tradesniper.ui-notice`, `ui-animation` | `capsules/notice/Notice.tsx:15-30, 57-58, 73-75` |
| Hider toggle and icon size | `tradesniper.ui-hider` | `capsules/hider/Hider.tsx:29` |
| Shell: layout lock, show other cogs, about logo | `tradesniper.ui-shell` | `shell/Shell.tsx:1375-1380`, `shell/shell.css:64-65, 203` |
| Debug outline colour per element | `tradesniper.ui-debug` | `capsules/shared/Debug.tsx:10-63` |
| Graph: metric, lines_from, max_lines, range, scale, legend, crosshair, height | `tradesniper.ui-graph` | `capsules/pools/GraphSettings.tsx:29-30` |
| Pools table: columns, details, status-line fields, page size, thresholds; saved views | `tradesniper.ui-pools`, `ui-view` | `capsules/pools/model.ts:42-75` |
| Fold and bar open state per person | fold table | `shell/Shell.tsx:358, 1027` |
| Global overrides | `tradesniper.ui-overrides` | `shell/GlobalOverrides.tsx` |

## 3. Hard-coded

**Catalogue and structure**
- Which capsules exist, with title, icon, body, compact/plain/icon forms and settings route: `shell/Shell.tsx:410-642`;
  the shape of a capsule is `capsules/shared/types.ts:5-40`.
- Hosts per bar (`bar-controls`, `dock-tabs`, `dock-icons`), header and nav hosts: `shell/Shell.tsx:561`; table hosts
  (filters, paging, actions, counts): `capsules/pools/PoolsTable.tsx:100`.
- Cog and restore capsules forced to not move: `shell/Shell.tsx:564`. Folded-by-default list: `shell/Shell.tsx:101`.
- Special cases for the `themes` bar: `shell/BarView.tsx:71-72, 102, 146`.

**Frame (panel)**
- Head layout (grip, fold, title, tag, follows chip, status line, toolbar, slot, Place in, move arrows, mini cog), edges
  and resize handles: `capsules/shared/Capsule.tsx:71-104`.
- Look: `capsules/pools/pools.css:20-41` (padding 16px 22px, radius 9px, title 17px, fold rotation).
- Per-capsule overrides by CSS selector, for example Attention's pill frame: `capsules/attention/attention.css:10-22`.

**Bars and docks**
- Rail 52px, slim strip 14px, floating gap 10px: `shell/model.ts:316-319`; toggle width: `shell/BarView.tsx:141`.
- Strip, head, body, icons row, separators, own toggle, dock tabs: `shell/shell.css:9-147`.
- Icon buttons with count badge and side marker: `shell/shell.css:118-129`, `shell/BarView.tsx:75-76`.

**Header, navigation, pages**
- Header grid of three hosts: `capsules/header/Header.tsx:40-49`, `shell/shell.css:69-76`.
- Nav looks A/B/C, search, groups, live line, count and state dot: `capsules/nav/nav.css:1-42`,
  `capsules/nav/Navigation.tsx:67-135`.
- Page area padding and max width: `shell/shell.css:5-6`.

**Overlays**
- Pop-out geometry (below/above/beside by edge, clamped 10px), outside-click close: `shell/Shell.tsx:1347-1370`;
  look `shell/shell.css:150`.
- Floating default spot (centred, page top + 60, Attention at right): `shell/Shell.tsx:700-708, 1313-1318`.
- Dialogs: `capsules/pools/pools.css:134-161`, `shell/shell.css:268-272`, `capsules/menu/actions.css:14-22`,
  `capsules/about/about.css:2`.
- Context menu: `shell/shell.css:275-277`, `capsules/menu/actions.css:1-7`.
- Refusal toast: `shell/shell.css:256`, `shell/Shell.tsx:1338`. Tooltip: `theme.css:105`.
- Drag ghost, insertion line, effect note, size tag and drop zones: `shell/shell.css:205-217`; threshold and ghost
  offset `shell/Shell.tsx:103-105`.
- Overlay order: fixed z-index values from 900 to 2147483000 (see gap O1).

**Tables and charts**
- Sort priority chips, column filters, popover, group rows, row fold and details, pager, empty state, badge tones:
  `capsules/pools/pools.css:59-121`.
- Chart and series colours are tokens, but how each is drawn is fixed (`capsules/pools/PoolsGraph.tsx`, not read line
  by line).

**Responsive**
- Phone width 700px: `shell/Shell.tsx:99`. There are 22+ media queries at 700px, plus 500
  (`capsules/attention/attention.css:7`), 600 (`capsules/about/about.css:10`, `capsules/shared/fieldPopover.css:7`), 860
  (`capsules/chat/preview.css:5`), 1100 (`capsules/editor/editor.css:21`) and 1200 (`capsules/pools/pools.css:165`).

**Icons and motion**
- All icons are inline SVG: `capsules/shared/icons.tsx:6-41`.
- Bar slide, resize and fold timings: `shell/shell.css:5, 10-11`, `capsules/pools/pools.css:30, 124`. Keyframes:
  `capsules/alert/alert.css:3,7`, `capsules/attention/attention.css:3,5`, `capsules/notice/notice.css:5-12`.

## 4. Gaps in Capsuleer's schemas

Each row gives the TradeSniper evidence, what I checked in Capsuleer, and the smallest addition that would cover it.

### 4.1 Design properties (8)

Checked: `schemas/design.schema.json:30-52` (Properties: background, text_colour, border_width/style/colour, radius,
shadow, font_family/size/weight, letter_spacing, text_transform, padding, opacity, blur, animation, animation_ms).

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| D1 | Text alignment (41 uses) | `capsules/pools/pools.css:63` numbers right; `:91` empty text centred | No alignment property | `text_align: start\|centre\|end` |
| D2 | Line height (36 uses) | `capsules/pools/pools.css:6` 1.55; `theme.css:105` 1.4 | No line-height property | `line_height` as a percent (100-250) |
| D3 | Wrapping and truncation (white-space 64, text-overflow 22, overflow-wrap 50) | `shell/shell.css:133` bar name ellipsis; `:76` page lead ellipsis; `capsules/nav/nav.css:9` | No wrap or ellipsis property | `text_wrap: wrap\|nowrap\|ellipsis\|anywhere` |
| D4 | Fractional font size and letter spacing | `capsules/pools/pools.css:61` 12.5px, `:85` 11px/.6px; `shell/shell.css:133` 10.5px/1.3px, `:36` -.3px | `font_size` is an integer 8-72 (`design.schema.json:42`); `letter_spacing` is an integer -5 to 20 with no unit stated (`:44`) | Allow halves (multipleOf 0.5) for font_size; state letter_spacing's unit and allow tenths |
| D5 | Part size and icon size | `shell/shell.css:118, 121, 125` icon button 30/22px, glyph 17/13px; Hider sizes were data (`tradesniper.ui-hider` toggle_px, icon_px; `capsules/hider/Hider.tsx:29`) | No width/height/icon size on a part; `layout.*` sizes the whole capsule only | `size: Px` and `icon_size: Px` |
| D6 | A token colour at reduced alpha | `shell/shell.css:186, 207, 214`, `capsules/menu/actions.css:10` (color-mix 8-22%) | `TokenRef` is `{token}` only (`design.schema.json:7-10`) | Optional `alpha` 0-100 on TokenRef |
| D7 | Accent edge (side marker on a selected item) | `shell/shell.css:123` 3px bar beside the current icon; `:159` selected row; `capsules/nav/nav.css:8` | `shadow` is a preset enum (`design.schema.json:40`); borders change the box size | `accent_edge: {side, px, colour}` |
| D8 | Tabular numbers | `capsules/nav/nav.css:11` counts | No font-variant property | `numeric: proportional\|tabular` (low priority) |

### 4.2 States (5)

Checked: `PartStyle` (`design.schema.json:53-63`) and `Part.states` (`:71`) allow base, hover, active, focus, selected
and disabled. `state.*` settings (`catalogue/settings.json`, from line 2240) are behaviours, not styles.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| S1 | Folded and open | `capsules/pools/pools.css:38-41` folded panel; `:105-106` open row; `:144` open category; `shell/shell.css:16-17` expanded bar | No `folded`/`open` state | States `folded`, `open` |
| S2 | Drag and drop | `shell/shell.css:200` dragging; `:206-209` drop allowed/over/refused/refused-under-pointer; `:186` lit edge on hover | No drag states | States `dragging`, `drop_target`, `drop_refused`. The dimming itself stays a renderer rule (section 6) |
| S3 | Status states | `capsules/pools/pools.css:7` error; `:128-131` pending/refused; `:158` invalid input; `:119` empty; loading and connecting in `shell/Shell.tsx:1032-1033` | No loading/error/stale/invalid/pending state; `state.loading_after_ms` and `state.show_empty` are behaviour only | States `loading`, `error`, `stale`, `invalid`, `pending` |
| S4 | Data tones on badges, dots and values | `capsules/pools/pools.css:93-99` (live, quiet, stale, drained, snapshot, off); `capsules/nav/nav.css:13-16`; `capsules/chains/chains.css:4-6`; gain/loss `capsules/pools/pools.css:99` | A part style can't vary with a value's tone | A `tones` map per part keyed by a fixed list (good, warning, critical, info, neutral, off). Where a cell gets its tone isn't decided (unverified) |
| S5 | Parts that need states don't declare them | Row hover `capsules/pools/pools.css:62` and selected `shell/shell.css:158`; sorted header `pools.css:64`; switch on/disabled `pools.css:123-126`; icon button on `shell/shell.css:122` | `catalogue/core.json` gives states only to frame, grip, fold_toggle, resize_handle, cog and menu item. `tab` uses a separate `tab_selected` part (core.json, tab type at line 1410) | Add `states` to row, header_cell, control, tab, chip, toggle and nav parts in core.json. Use `selected` instead of `tab_selected` |

### 4.3 Responsive (2)

Checked: `placement.phone` (`catalogue/settings.json:473`; keep, hide, bottom, top). No phone width is stated anywhere
in README.md or the catalogue.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| R1 | The phone width isn't defined | `shell/Shell.tsx:99` (700px), plus breakpoints at 500/600/860/1100/1200 (section 3) | `placement.phone` has no threshold | One documented phone width as a renderer rule (or one app setting) |
| R2 | Narrow-width overrides beyond show, hide or move | `capsules/pools/pools.css:163-165, 178-179` table columns hidden by width; `:186`, `shell/shell.css:250` grids drop to one column | `content.table.columns` has no per-width priority; `layout.columns` has no narrow value | `content.table.narrow_columns` (columns kept when narrow) and `layout.phone_columns` |

### 4.4 Layout systems (8)

Checked: `layout.*` in `catalogue/settings.json` (width, min/max, padding, gap_before/after, child_gap, columns 1-12,
align, edge, thickness, length, layer, on_top, space above/below); host `arrangement` in
`schemas/capsule-type.schema.json:47` (type-level only); hosts per type in `catalogue/core.json`.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| L1 | Arrangement per capsule | `shell/shell.css:161-173` nav as list or icon run; `:135` icons wrap in a side bar | `arrangement` is fixed by the type; no setting overrides it | `layout.arrangement: column\|row\|grid` |
| L2 | Host overflow: wrap or scroll | `shell/shell.css:24` crowded strip scrolls; `:145` dock tabs wrap; `capsules/pools/pools.css:51` chips wrap | Nothing says what a full row does | `layout.overflow: wrap\|scroll\|clip` |
| L3 | Auto-fit grid by minimum column width | `shell/shell.css:140` `repeat(auto-fit,minmax(320px,1fr))` | `layout.columns` is a fixed count (`catalogue/settings.json:746`) | `layout.column_min_px` |
| L4 | Child grows, or sits at the far end | `shell/shell.css:35` spacer, `:53` controls pushed to the end; `capsules/pools/pools.css:23-24, 56` | `layout.align` is start/centre/end with no stated target; whether it applies to host children is unverified (`catalogue/settings.json:899`) | `layout.grow` (bool) and `layout.align_self: start\|centre\|end\|stretch` |
| L5 | A container with several named hosts in a set layout | Header: text, beside and tabs hosts in a grid (`capsules/header/Header.tsx:40-49`, `shell/shell.css:69-73`) | Group and panel have one host each (`catalogue/core.json` group, panel); packages can only name shipped renderers | A core `header` type with hosts `text`, `beside`, `tabs`, or let `group` draw each declared host in order |
| L6 | Bar and dock hosts | Per bar: `bar-controls`, cog dock, `dock-tabs`, `dock-icons` (`shell/Shell.tsx:561`, `shell/BarView.tsx:88, 124, 130`) | Bar has only `body`; dock has only `tabs` (`catalogue/core.json` bar at 948, dock at 1039) | Bar host `controls` (accepts control, end group); dock host `icons` |
| L7 | Table hosts | `paging`, `counts`, `actions` (`capsules/pools/PoolsTable.tsx:100`) | Table has `toolbar` and `filters` only (`catalogue/core.json:1487`) | Hosts `pager` and `counts` |
| L8 | Automatic floating position, width and corner | No x: centred; no y: page top + 60; Attention at the right edge; controls float at natural width (`shell/Shell.tsx:700-708, 1316-1317`) | `placement.float_x`/`float_y` default to 0 with no auto (`catalogue/settings.json:384`); `float_width` is 200-2000 with no auto (`:420`) | Special value -1 = auto on float_x, float_y and float_width (as `layout.width` has); `placement.float_anchor` (corner) |

### 4.5 Overlays and layering (4)

Checked: `layout.layer` (1-99, `catalogue/settings.json:919`), `layout.on_top`, `placement.float_layer` (1-99, `:438`),
type `forms` (`schemas/capsule-type.schema.json:19`), core types and effects in `catalogue/core.json`.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| O1 | Layer order isn't defined | Bars `layer` or `1000+layer` when on top (`shell/model.ts:407`); floating capsules use `float_layer` (`shell/Shell.tsx:1317`); field popover 900 (`capsules/pools/pools.css:71`); pop-out 1500 (`shell/shell.css:150`); dialog 2000 (`pools.css:134`); notice 2000 from data (seed `ui-notice.layer`); toast 2500 (`shell/shell.css:256`); ghost and tooltip 3000 (`:210`, `theme.css:105`); effect note 3001 (`:212`); context menu 2147483000 (`:275`); help tour 10010-10040 (`capsules/help/help.css`); layouts HUD 12000 (`capsules/layouts/layouts.css:1`) | There are two 1-99 ranges and nothing says whether they share a scale, or where pop-outs, menus, dialogs, notices and tooltips sit | A fixed, documented tier order in the renderer rules (page < bars by layer < floating by float_layer < on-top bars < pop-outs < menus < dialogs < notices < tooltips < drag feedback). No new data |
| O2 | Dialog (modal) form | Settings dialogs `capsules/pools/pools.css:134-161`; master dialog anchored top right `shell/shell.css:268-269`; remove confirmation `capsules/menu/actions.css:14-22`; About `capsules/about/about.css:2` | Forms are full, compact, icon, plain, inline, control, line, toolbar; none is modal | Form `dialog` (centred, backdrop, Escape closes) plus parts `backdrop`, `dialog_head`, `dialog_foot` |
| O3 | Notice (toast) type | `capsules/notice/Notice.tsx:15-30, 57-58` (tone, top/bottom, offset, layer, duration, all data); `capsules/notice/notice.css:1-4`; refusal toast `shell/shell.css:256` | Only the `notify` effect exists (`catalogue/core.json` effects); there's no type, settings or parts | Core `notice` type with settings tone, edge (top/bottom), offset px and duration, and part `notice` |
| O4 | Look of app-level overlays | Pop-out `shell/shell.css:150`; floating wrapper `:223-225`; tooltip `theme.css:105` | The app type's parts are `page` and `gap` only (`catalogue/core.json:653`) | App parts `pop_out`, `floating`, `tooltip` |

### 4.6 Animations and transitions (2)

Checked: design `animation` enum (none, pulse, glow, shimmer, fade_in, slide_in) at `design.schema.json:49`;
`behaviour.transition` (`catalogue/settings.json:1176`) with 12 values, ms and direction; `state.reduced_motion`.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| A1 | Theme-switch transitions | 11 names: fade, rolodex, page-turn, swirl, shrink, expand, fall-back, fall-forward, roll, flip, bounce (`theme/transitions.ts:1-21`); 200-5000 ms, forwards/backwards | `behaviour.transition` shares only fade, roll and flip; the other 8 are missing | Add the 8 names, or map them to the nearest existing ones (a product call) |
| A2 | What `behaviour.transition` animates isn't stated | TradeSniper used it for switching theme across the whole page (`theme/ThemeLoader.tsx:50`, `theme/transitions.ts:26-44`) | The setting's help text is generic and no theme switch exists (T6) | Say what it applies to (page change, dock tab, theme switch) and attach a theme-switch transition to T6 |

Motion speed is in T1.

### 4.7 Theme tokens (6)

Checked: `schemas/theme.schema.json:15-27` (kinds colour, px, font, shadow, font_size, animation; max 512 tokens) and
`themes/dark.json`. No setting in `catalogue/settings.json` names a theme.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| T1 | Scale tokens | text-size 11-20, corners 0-300%, density 60-140%, motion 0-300% (`theme/theme.ts:43-49`), applied to every stylesheet by `theme/scale.ts:9-29` | No percent or scalar kind; `state.reduced_motion` is on/off only | Token kind `percent` (0-300), with reserved names `text_scale`, `corner_scale`, `density`, `motion` the renderer applies |
| T2 | Duration token | tip-delay 0-3000 ms (`theme/theme.ts:48`; read in `theme/Tooltips.tsx:44`) | No duration kind | Token kind `duration_ms` |
| T3 | Page background pattern and image | Background none, grid, dots, glow, lines (`theme/theme.ts:34-40`); SVG background up to 8,000 bytes (`theme/theme.ts:98-102`); wallpaper with cycle, rest, frame, pause-when-hidden and reduced-motion settings (`theme/wallpaper.ts:3-16`) | No background kind; design `background` is a colour only | Token kind `background` (none, grid, dots, glow, lines). SVG and wallpaper wait on the asset library, which is open (README.md:1183) |
| T4 | Shadow colour | Theme colours `card-shadow` and `tip-shadow` scaled by shadow strength (`theme/theme.ts:103-108`) | A shadow token is a preset name only (`theme.schema.json:23`) | Let a shadow token carry a colour, or reserve a colour token `shadow` |
| T5 | Default shape in a theme | Theme `shape` and `capsule-shapes` (`theme/theme.ts:109-117`) | No shape kind; shape is only the `appearance.shape` setting | Token kind `shape` |
| T6 | Choosing the theme | Active theme, `device` follows light/dark (`theme/theme.ts:60-65`, `theme/ThemeLoader.tsx:22-35`), per-person pick, time and page rules (`theme/rules.ts`), contrast minimum (`theme/schema.ts` `contrast-minimum`) | No setting picks a theme; README.md:1189 lists "Per-app identity and themes (CHG-0075)" as open | App settings `appearance.theme` (theme id or `device`) and `appearance.theme_light`/`theme_dark`. Whether rules can be a script that sets it is unverified |

### 4.8 Renderer inputs (8)

Checked: `schemas/renderer-contracts.json` (no renderer takes props in version 1; chart, control, table and text inputs
are "not decided yet" at lines 12, 13, 24 and 25), plus the settings named in each `no_props`.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| I1 | Status line content | `line` per capsule (`capsules/shared/types.ts:13`); chain line fields from settings (seed `ui-pools` chain_line, all_line, drained_line) | The frame says its status line comes from settings, but only `appearance.show_status_line` exists (`catalogue/settings.json:1450`) | A status-line text key plus values from ports |
| I2 | Count badge value and follows chip | `count`, `follows` (`capsules/shared/types.ts:9-12`; `shell/BarView.tsx:76`) | Parts `count_badge` and `follows_chip` exist (`catalogue/core.json:419-463`) but nothing feeds them | A `count` port and a `follows` text key |
| I3 | Control kind and target | Icon buttons, switches, selects, inputs, chips, link buttons; icon that operates directly (`capsules/shared/types.ts:20-24`); Hider toggles other capsules' visibility (`capsules/hider/Hider.tsx`) | Undecided (`renderer-contracts.json:13`) | Decide `kind` (button, switch, value, chip) and a target (action, setting or capsule ref) |
| I4 | Text key and placeholders | Page title and description (`capsules/header/Header.tsx:18-19`); `{x}` fill (`capsules/shared/text.ts:17-18`) | Undecided (`renderer-contracts.json:25`) | A `text_key` input and placeholder values from ports |
| I5 | Table: rows, filters, views, details, group rows | Filter ops lt/lte/gt/gte/eq/has and banded sort (`capsules/pools/model.ts:42-45, 182`); saved views (seed `ui-view`); 19 detail fields in groups (seed `ui-pools.details`; `capsules/pools/pools.css:107-115`); group rows (`pools.css:85`) | Rows undecided (`renderer-contracts.json:24`); only columns, sort {column, desc}, page_size and pinned_first exist | `content.table.filters`, `content.table.details`, `banded` on sort items, group-by; decide the row source |
| I6 | Chart: series, metric, scale, markers | metric (8 options), lines_from, scale (`capsules/pools/GraphSettings.tsx:29-30`; seed `ui-graph`); series and entry/take-profit/stop/exit colours (`theme.css:22`) | Series undecided (`renderer-contracts.json:12`); no metric, lines_from or scale setting | `content.chart.scale`, `content.chart.metric`; decide the series source and a series colour mapping |
| I7 | Where tab records come from, and their counts | Header tabs `source: chains`, `counts: true` (`shell/model.ts:296-310`, seed `ui-header`) | `tab` family binds a record (core.json:1410) but nothing names the record set or shows a count | A family `source` and a `count` port |
| I8 | Navigation list | Pages with icon and shown, styles A/B/C, search, groups, live line, count and state dot (`capsules/nav/Navigation.tsx:67-135`, `capsules/nav/nav.css`) | Family `binds_to` allows `page` (`schemas/capsule-type.schema.json` family) but no core type binds pages; there's no list or nav renderer | A `nav_item` family type binding pages (or let `tab` bind pages), with a style choice |

### 4.9 Types, parts and settings (5)

Checked: the parts and settings in `catalogue/core.json` and `catalogue/settings.json`.

| # | Gap | TradeSniper example | Why it can't be expressed now | Smallest addition |
|---|---|---|---|---|
| P1 | Frame parts | Place-in select, move arrows, "floating" tag (`capsules/shared/Capsule.tsx:81, 89-95`; `shell/shell.css:154, 190`) | Frame parts have no `place_in`, `move_buttons` or `tag` (`catalogue/core.json:1189`) | Add those parts |
| P2 | Bar and dock parts | Bar body, icon row, icon button with count, floating bar's name label, dock tab selector, bar cog (`shell/shell.css:127, 134, 137, 146-147, 218`) | Bar parts are bar, bar_head, bar_name, toggle, rail, strip, separator, resize_handle (`catalogue/core.json:948`) | Add `body`, `icons`, `icon_button`, `count_badge`, `dock_name`, `cog` |
| P3 | Table parts | Sort priority, column filter, popover, group row, row fold, details row (`capsules/pools/pools.css:67-71, 85, 103-107`) | Not among the table's parts (`catalogue/core.json:1487`) | Add those parts |
| P4 | Lock my layout | One personal switch hides every grip and resize edge (`shell/shell.css:203`; `shell/Shell.tsx:1006`) | Settings don't inherit, so this needs a value on every capsule | An app-level `interaction.layout_locked` that applies to everything below the app |
| P5 | Saved whole-shell layouts | Named snapshots with screenshot, hotkey and wheel switching (seed `ui-layouts`; `capsules/layouts/`) | No snapshot or named-layer concept | A named personal layer of placement and layout values. This is the largest addition on the list |

## 5. Already covered

- **Bars:** edge, edge order, thickness and its limits, length/fixed length, align, layer, on top, show, opens, closed,
  push/float, expand, phone rule, resizable, frameless, name (`text.name`), split (`behaviour.splittable`), space
  above/below. Two mappings are unverified: whether bars with the same `layout.edge_order` share a row (TradeSniper's
  `position`), and whether `gap_next` is `layout.gap_after`.
- **Placement:** target, all three TradeSniper display forms (and five more), shown, order, moves/move_to, floating
  position, width and layer, pop-out width (460 matches), home host (`capsule.home`), hosts with `accepts`.
- **Capsule rules:** drag_with (edge/header/grip), resizable, resize_x, width/height with min/max, gap_after (-1 = from
  the place), padding.
- **Fold and lifecycle:** foldable, folded by default (replaces `shell/Shell.tsx:101`), where fold state is kept,
  protected, removable, ask before remove, restorable, transient, runs while hidden.
- **Appearance:** shape (same six values as `theme/theme.ts:28-30`), opacity, debug colour (16 colours), icon name,
  show title, show status line, edge colour.
- **Design:** per-capsule part styles replace selector overrides such as `capsules/attention/attention.css:10-22`.
  Covered: background and text colour, border widths per side (Box), border style and colour, radius per corner,
  padding per side, the same four font families, weight, case, opacity, preset shadows, and named animations (pulse
  covers the alert edge and the arrival ring).
- **Theme colours:** all 81 TradeSniper colour tokens fit (limit 512; hyphenated names match the Token pattern).
  Shorthand hex such as `#0002` and `#000a` (`theme.css:17, 35`) must be expanded to 6 or 8 lower-case digits on
  import. Note: the earlier inventory said "about 90" colour tokens; `theme/schema.ts` has 81.
- **Menus and hotkeys:** the menu actions match TradeSniper's list. Opens at the pointer, anchored or pinned. Long press
  550 ms and nudge 10px match the defaults. The keymap covers Escape, the arrow keys, Ctrl+Shift+D and hold + wheel.
- **Access, data, attention:** admin-only visibility, shared-edit rights, sound consent, stale threshold, refresh,
  sample data, sounds, speech, repeat, quiet hours, edge highlight.
- **Families and layers:** setting fields as capsules (`setting_field`), cells, tabs, summonable fields, and the
  shared, personal and global override layers.
- **Chart and table basics:** chart height 160-900 and ranges h1/h6/h24/all/fit match exactly; legend, crosshair and
  max lines are covered. Table columns, sort, page size and pinned-first are covered.
- **Docks:** the dock type with tabs.
- **Reduced motion:** `state.reduced_motion`.

## 6. Should stay out of the schema (renderer rules)

- **Cursor:** follows from `interaction.drag_with` and the resize settings.
- **z-index per part:** layering belongs to the fixed tiers in O1.
- **Position, inset and transforms** for centring and flipping (`shell/shell.css:256, 264`): placement settings already
  carry the data.
- **box-sizing, pointer-events, touch-action, user-select, scrollbars:** consistency and touch behaviour, not taste.
- **Margins, including negative ones:** capsule spacing is the `layout` gaps; part internals stay fixed so a style
  can't move a part (the design schema's own rule).
- **Display, flex and grid inside a part:** the same rule. Host-level arrangement is covered by L1-L4.
- **Focus ring** (outline 2px focus colour, 31 uses): accessibility shouldn't be removable. Its colour is the theme's
  focus token.
- **Drag feedback visuals** (ghost, insertion line, effect note, size tag, dimming and saturate on refused zones,
  `shell/shell.css:205-217`): one feedback language everywhere, coloured by tokens. Only the states in S2 are data.
- **Pop-out and menu geometry** (edge-aware placement, viewport clamping, max height 70vh): a fixed rule.
- **State-change transitions** (bar slide 0.2s, chevron 0.15s, switch knob): durations follow the motion token (T1).
- **Custom keyframes** (the hamster, `capsules/notice/notice.css:5-12`): the design schema allows named effects only.
  Keep it as a package asset if wanted.
- **Gradients and images on parts:** only the page background used them; T3 covers that.
- **corner-shape CSS** for squircle, notch and the other shapes: the renderer's drawing of `appearance.shape`.
- **Sticky heads in dialogs, and scrolling a body with a set height** (`capsules/shared/Capsule.tsx:99-100`).
- **Resize-handle glyphs** (`shell/shell.css:192, 196-198, 262-263`).
- **Agent hooks** (`data-cap`, `data-drag`, `data-zone`): the renderer emits them.

## Not checked or unverified

- Neither UI was run, so nothing here was checked in a browser.
- The CSS counts come from a regex scan and are approximate.
- Unverified:
  - whether `layout.align` applies to host children;
  - whether the same `layout.edge_order` puts bars in one row;
  - the unit of `letter_spacing`;
  - whether design `blur` means a backdrop blur or an element blur (TradeSniper uses neither);
  - whether a logic script can set a setting such as a theme pick;
  - what `behaviour.transition` animates.
- I didn't read the chart drawing code (`capsules/pools/PoolsGraph.tsx`, `capsules/graph/`) or each capsule's content
  components (editor, bots, wallets) line by line. Their content CSS counts toward the totals, but I took no gaps from it.
