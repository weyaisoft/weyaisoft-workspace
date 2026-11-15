# Evidence: drawing engine and the shipped scene (IMP-0009, ARC-0010, ARC-0016)

Built in the repo on the owner's PC (code, seed records, unit tests on temp databases; no window, no process left
running). Every render was made in a Windows VM on linux-host (Cua `windows` image, Windows Server 2022, 1280x800,
WebView2 runtime 157.0.4341.60 from Microsoft's signed Evergreen bootstrapper, signature `Valid`; pywebview 6.2.1 in a
venv). Nothing was shown on the owner's PC. The VMs (`synhud-imp9`, `synhud-imp9-reva`, `synhud-imp9-revb`, `synhud-imp9-ra2`) were deleted
afterwards. Synapse_Overlay was only read.

## What was built

- **One drawing path.** `synapse_hud/pages/draw.js` and `draw.css` draw every kind from a model:
  `SynapseDraw.draw(container, model)`. The live dock page (`hud.html`, `hud.js`, `hud.css`) and the render sheets
  both call it; the render tool (IMP-0011) is to call it too. The page never parses markup: text is set as text,
  icons are built element by element from an SVG tree (allowed shapes and attributes only, checked again on the
  page), images are data URLs only, custom properties go through the CSSOM. `hud.html` carries a Content Security
  Policy with no inline script or style, no remote fetches and `img-src data:`.
- **The Python side** (`synapse_hud/core/drawing.py`): `model(store, root_id, view)` hands a page the dock and what it
  holds (fields, cascaded settings, children), the render function each kind names, the style records' CSS values and
  looks, the theme in use as theme tokens (with its skin's part), the icons it uses, every node's resolved menu and
  the view (states, values, forced hover or pressed, edit mode, open menu, tooltip, still). `shown_docks(store)` lists
  the docks drawn as windows. `menu()` layers a node's kind default menu, its same-kind ancestors' menus and its own,
  own sections first, each layer's omit list dropping inherited entries, entries showing their setting's value.
- **Everything that can change is data.**
  - Every kind record has a `render` field naming its drawing function (null for kinds not drawn; the kind kind's
    schema requires it, `scripts/import_themes.py` writes it for theme and skin).
  - A new kind, `style`, and `store.styles` hold the approved REQ-0014 look: `style.dock` (key size, gaps, the
    edit-mode title bar controls, the resize corner, the skin part), `style.button` (one look per state, each a set
    of theme tokens: normal, on, off, idle, open, running, done, failed, waiting; hover and pressed; the tooltip parts;
    the badge limit), `style.menu`, `style.content` (a colour per tone), `style.marks`.
  - `style.theme` is the map from a theme record to the theme tokens, as the old overlay's `style.py` (`_flat`,
    `resolve`) worked them out, written as value forms (path, blend, cases, pick, font, px). The skin rule is data in
    its options: a skin part's colours replace the palette keys they stand for, and for a theme imported from a v1
    file also the derived keys (`tokens_to_palette_v1`, the overlay's `TOKEN_PALETTE_V1`, issue #57 T3); then the
    colours stand as the tokens, the part's radius and edge replace the shape's, and its opacity is a token.
    The theme's button style (`controls.button`) sets the key's fill and edge (ghost and outline keys are see-through).
  - The style kind's schema allows only numbers, plain strings with no url, markup, `;` or braces, theme tokens,
    token mixes and pixels, so a style record cannot carry raw CSS.
  - Every size, colour, spacing and timing the page draws with is a style record value; `draw.css` names none
    (a test keeps it so), and `draw.js`/`hud.js` read their offsets, arrow geometry, tooltip delay and words for
    screen readers from the style records' options.
  - The theme effects (REQ-0016) draw from `style.theme`: its `options.flags` turn the theme's border style, corner,
    scanlines, grid and gradient header into `data-t-*` switches on the frame, and its tokens give their colours and
    sizes (bracket arms, notch, scanline pitch, grid pitch, text glow from `effects.text_glow`).
  - `t-accent-fg` is the accent moved toward the theme's ink in the fewest steps that give 4.5:1 on its surface
    (value form `legible`); it is used wherever accent is a foreground (the "on" key's icon, titles, menu title
    icon and chip, the content kinds' accent tone). `t-alert-fg`, `t-warn-fg` and `t-ok-fg` do the same for the
    failed key's icon, the menu's confirm entry and the content kinds' warning and success tones.
  - Every other token group REQ-0016 lists draws too (review B), from `style.theme` as the old overlay's `look.js`
    drew them: heading case and tracking on titles, headings and the menu title; the label style (caps or mono) on
    key labels, menu section heads, control labels and options; `controls.active` on a chosen option (underline,
    glow, invert; `fill` is the approved mockup's look); `depth.glow` and the material highlight as inner light on
    the frames, with glass's sheen; the bevel and neu key styles (neu keys sit on the paper, their shadows kept on
    the dock); and the material noise as a grain layer `draw.js` builds from fractal noise (the dock style's
    `options.grain`), its strength the theme's `material.noise`.
- **The shipped scene** (`data/seed`): the Control dock (Docks, Edit, Layout, Theme, Services, Stack monitor,
  Cameras, Screens, Lights, Settings), the Notifications dock (Hide everything, the voice with the approved speaker
  icon, the bell with its count) and the Programs dock with the T3 Code button, all placed by their placement
  settings; 28 icon records (the mockup's line icons plus a T3 Code icon of our own); the default button and dock
  menus (kind `default_menu`) and the T3 Code button's own program menu; the empty dock, button and menu templates.
  Move to dock shows the dock the button is in, as the mockup does (menu entry field `shows`, `{dock}`).
  A slider shows its setting's value times the entry's `scale`, then its `unit`: Opacity (`frame.opacity`, 0.2 to 1)
  has scale 100 and unit `%`, so it reads as the mockup's percent.
  The T3 Code menu's "Start in the background" is the mockup's toggle over the `program.start` setting: the menu
  entry field `values` (`{"on": "background", "off": "front"}`) says which setting value the toggle stands for.
  Hide everything runs `show` (toggle the other docks); T3 Code runs `program.start` (start bound to the
  `program.start` setting its menu changes), Bring to front and Close; every feature not built yet runs `event.send`
  with a "not built yet" message.

## Checks run

`.venv/Scripts/python.exe -m unittest tests.test_drawing tests.test_store -f`: `Ran 13 tests`, `OK` (after review A
round 2, with main merged in):

- the three shipped docks draw from records with their buttons in order, no model problems, the speaker icon on the
  voice's on state, and every one of the 21 themes gives every token the page uses;
- the T3 Code menu is its own Program section, then the button menu's sections; an omit list drops an inherited
  entry and its emptied section; entries show their setting's value, Move to dock shows `Programs`, and "Start in
  the background" is a toggle that is on for `background` and off once the setting is `front`; the dock menu's Opacity, a fraction, shows as the mockup's percent (0.9 as `90%`);
- Jarvis HUD's effects reach the page as switches (bracket border, notched corner, scanlines, grid) and its text
  glow as a token; Rosé Pine Dawn's `t-accent-fg` reaches 4.5:1 and the "on" look uses it; Midnight's accent is left
  as it is; a switch whose value is not a plain word is refused; Jarvis HUD's heading case, tracking, label
  style, active style and depth glow, Soft Clay's neu keys on the paper and its failed key's icon at 4.5:1 (its red
  is 3.18:1), and Fluent Mica's grain and highlight reach the page;
- `draw.css` holds no size, colour or timing of its own;
- a v1 theme (daylight) takes a skin's accent on `info` and its paper on `on_accent`, a v2 theme (nord) does not, and
  emptying `tokens_to_palette_v1` in the record removes the difference;
- changing `style.dock`, a button's label or the theme in use changes the model;
- six hostile SVGs (script, event attribute, foreignObject, url fill, entity, image) are refused; a bad icon is left
  out and listed as a problem (the page shows the first letter); style values with a url, `;}` or markup are refused
  when written.

`.venv/Scripts/python.exe -m unittest discover -s tests -f`: `Ran 34 tests`, `OK` (after review A). Two tests in `tests/test_store.py`
were corrected because the seed now ships what they assumed absent: `SHIPPED_KINDS` gains `style`; the kind-delete
check removes the shipped buttons first so the reference refusal is still what it tests; the seed-upgrade check deletes
the still-empty `store.services` instead of `store.templates`, which now holds the templates and default menus.

`scripts/import_themes.py --check`: `seed files differing: 0 of 45`.

### TST-0006 renders in the Windows VM

`tests/visual/build_frames.py` builds the sheets as models (a temp store from `data/seed` plus the test-only records
in `tests/visual/specimen.json`); `tests/visual/render_vm.py` draws them in the VM through pywebview/WebView2 with the
HUD's own `draw.js`/`draw.css`, checks each sheet for cut-off text, overlaps, parts leaving the sheet, letter
fallbacks and icon contrast below 3:1 against what is really under the icon (the key's fill and tint over the
dock's backing over the desk, painted on a pixel, the worst of the desk's colours counting), and captures the
screen. Final run after review B, in a fresh Cua Windows VM on linux-host (`synhud-imp9-revb`, Windows Server 2022,
WebView2 157.0.4341.60 from the signed Evergreen bootstrapper, signature `Valid`; deleted afterwards)
(`render-report.json`). Review A round 2 rendered every sheet again in a fresh VM (`synhud-imp9-ra2`, same
image and WebView2, deleted afterwards): only the three `states-*.png` changed (the dock menu's Opacity now reads
`100%`, the shipped docks' value of 1); every other sheet was pixel-identical, and the report was the same.
The live captures differed only in the VM's own desktop behind the window, so review B's were kept:

| Render | What it shows |
| --- | --- |
| `drawing-engine/scene-fluent-mica.png`, `scene-midnight.png`, `scene-daylight.png` | The shipped scene in the default theme and the two themes the approved mockup shows: Notifications dock with 3 waiting, Control dock with the Theme tooltip, Programs dock with T3 Code open and its right-click menu open |
| `drawing-engine/states-*.png` | Every button state (normal, hover, pressed, on, off, program idle and open, running, done, failed, waiting with its badge, the first-letter fallback), out of and in edit mode (title, padlock, menu, close, resize corner), buttons as labels and as icon and label, a dock's menu with slider, toggle, choice and action |
| `drawing-engine/content-*.png` | A panel dock with every content kind (heading, text in two tones, numbered list, code, status with and without progress, toggle, choice, one-line and several-line text input, number input) and a marks layer with every mark kind (box, arrow, label, spot) over an app window |
| `drawing-engine/themes-1.png`, `themes-2.png` | The Control and Notifications docks in all 21 themes, with each theme's border style and corner |
| `drawing-engine/effects-1.png` to `effects-4.png` | The themes whose effects draw (Jarvis HUD, Synthwave, Gruvbox Retro, Terminal CRT, Acrylic Night, Rosé Pine Dawn, Soft Clay, Ember, Tokyo Night, High contrast): a dock in edit mode with its title bar, and a key's menu open (bracket and notch, grid, scanlines, gradient, bevel and glow borders, gradient header, text glow, upper and lower case headings with their tracking, caps and mono labels, underline, glow and invert chosen options, bevel and neu keys, depth glow, glass sheen and highlight, grain) |
| `drawing-engine/live-hud.*.png` | The live page `hud.html` (under its CSP) handed each shipped dock's model through `window.synapseHud.draw`, as the window host will; it posted `ready` and `drawn` with the size it needs (120x44, 386x119 with the tooltip, 272x342 with the menu). The harness's probe line was reflowed after the final run; its behaviour is unchanged |

Problems found: none, apart from the expected letter fallback on the specimen button whose icon is missing. (The
first run found the voice key's "on" look in Rosé Pine Dawn at 2.74:1; `t-accent-fg` fixed it. Soft Clay's was 3.39:1
on its surface but 2.67:1 on the tinted key, which the sheet's check against the surface missed; fixed the same way.
With the check against the real background, review B's first run found Soft Clay's failed key at 2.75:1;
`t-alert-fg` fixed it.)
Before and after the BRN-0005 move, headless renders of the states and content sheets were pixel-identical.

Compared with `PRD/mockups/REQ-0014.html`: same structure and looks (square keys of one size in a row, the state
looks, badge, pips, open ring, tooltip with hotkey, menu with its title chip, sections, toggles, choices, picker and
the confirm entry in the alert colour, the edit-mode title bar). Differences come from the real theme records rather
than the mockup's two invented themes (for example the real Daylight has rounded corners; the default Fluent Mica has
see-through ghost keys and an underlined chosen option), and the program dock ships one button (T3 Code), as ARC-0016
says. The dock menu's Opacity reads as a percent, as the mockup does; the shipped docks show `100%` where the
mockup's invented dock defaults show `90%` (PRD: 90% is the default for docks an agent shows; the owner's own docks use
the theme's opacity).

Impeccable's detector on the changed page files and the built sheet and live pages (after review B): exit 0, no anti-patterns; one
advisory (repeating-gradient stripes), which is the scanline effect Jarvis HUD and Terminal CRT ask for. Its contrast and text-size rules need a running page, so the sheet's own
contrast check and the inspected renders stand in for them. After review A round 2 (`draw.js`, `draw.css`): exit 0.

## Not covered here

- TST-0006 stays `accepted`: it depends on the render tool (IMP-0011), which is not built. The renders above were
  made with the test harness in `tests/visual`, through the same drawing code.
- TST-0007 (window behaviour) belongs to the window host (IMP-0010); not done here. The live page was opened in
  ordinary pywebview windows without the host's flags.
- Provider and tool records listed in ARC-0016 belong to IMP-0012 and the provider tickets.
- The T3 Code path is `C:\Users\owner\AppData\Local\Programs\t3code\T3 Code (Beta).exe`, the old overlay's slot;
  starting it was not exercised (no program runs in this ticket).
