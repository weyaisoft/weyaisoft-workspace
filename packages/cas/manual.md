# Capsule manual

## Capsule types

### acme.heatmap

- Version: 1
- Label: Heatmap
- Purpose: A heatmap of light levels across rooms.

### app

- Version: 1
- Label: App
- Purpose: The root of an app: every capsule the app is made of sits under it. It has no home of its own.

### bar

- Version: 1
- Label: Bar
- Purpose: An edge bar that holds capsules; can be a rail, a strip, a panel or expanded.

### cell

- Version: 1
- Label: Cell
- Purpose: One data value from a table field; can feed logic.

### chart

- Version: 1
- Label: Chart
- Purpose: A chart capsule.

### control

- Version: 1
- Label: Control
- Purpose: A small control drawn as itself: button, switch, value or chip.

### dock

- Version: 1
- Label: Dock
- Purpose: A dock: shows one child at a time with the others as tabs or icons.

### group

- Version: 1
- Label: Group
- Purpose: Organises a set of capsules into a neat container. It adds no behaviour: its members count as its parent's for hosts and for programs and scripts.

### keymap

- Version: 1
- Label: Keymap
- Purpose: Hotkeys as a capsule: a set of bindings any capsule can use, shown as a cheat sheet.

### layout

- Version: 1
- Label: Named layout
- Purpose: A named layout a person saved: their placement and layout values, applied together or previewed without saving. Data only, never drawn.

### menu

- Version: 1
- Label: Menu
- Purpose: A right-click menu as a capsule: opened at the pointer, anchored, or pinned on a page as a palette.

### page

- Version: 1
- Label: Page
- Purpose: A page: the main area a navigation entry opens.

### panel

- Version: 1
- Label: Panel
- Purpose: The standard capsule: a framed panel that can hold children.

### program

- Version: 1
- Label: Program
- Purpose: A program: a wired set of logic and data capsules with a boolean verdict.

### reviewchecks.script_type

- Version: 1
- Label: Script
- Purpose: A script that explicitly hosts a nested program for effect-volume regression coverage.

### rule

- Version: 1
- Label: Rule
- Purpose: A logic capsule: runs one op from the logic engine on its ports.

### script

- Version: 1
- Label: Script
- Purpose: A script: steps joined by flow from a trigger, with rules, cells, variables and uses as its values. A capsule of capsules, with no foreign code.

### secret

- Version: 1
- Label: Secret
- Purpose: A secret: what it is for, who may use it and which effects may consume it, holding a handle on a value kept outside the app, never the value. Logic passes it on but never reads it.

### setting_field

- Version: 1
- Label: Setting field
- Purpose: One setting as its own capsule; summoned onto any page and returned home.

### state_machine

- Version: 1
- Label: State machine
- Purpose: An event-driven machine with declared states, guarded priority transitions and bounded ordered actions.

### statusline.panel

- Version: 1
- Label: Panel
- Purpose: A panel whose own program publishes its status text.

### step

- Version: 1
- Label: Step
- Purpose: A script step: trigger, branch, loop, set, return or effect, joined to the next by the script's flow.

### tab

- Version: 1
- Label: Tab
- Purpose: A tab; its family makes one per record or page it stands for.

### table

- Version: 1
- Label: Table
- Purpose: A data table capsule.

### test

- Version: 1
- Label: Component test
- Purpose: An isolated component test with fixed inputs, expectations and stub effects.

### text

- Version: 1
- Label: Text
- Purpose: A text capsule (titles, notices, help).

### trace

- Version: 1
- Label: Run trace
- Purpose: A stored run trace with typed values, decisions and redacted secret use.

### typed.rule

- Version: 1
- Label: Package comparison
- Purpose: Compares two supplied percentages.

### use

- Version: 1
- Label: Use
- Purpose: A program or script used by reference, pinned to a revision, with exactly its interface ports.

### variable

- Version: 1
- Label: Variable
- Purpose: A named, typed value, local to a program or script or shared; read by wire or binding, set only by one script's set steps.

## Capsules

### cas.app

- Type: app
- Title: CAS
- Intent: The capsule application shell.
- Description: The CAS frame holds navigation, pages, edge bars and the workspace dock.

### cas.bar.bottom

- Type: bar
- Title: Workspace status
- Intent: Hold the workspace status area.
- Description: The bottom bar provides the status area for the capsule workspace.

### cas.bar.right

- Type: bar
- Title: Workspace
- Intent: Keep workspace tools together.
- Description: The right bar holds the dock for notes, activity and reference.

### cas.dock

- Type: dock
- Title: Tools
- Intent: Choose a workspace tool.
- Description: The dock contains Notes, Activity and Reference; its first child is shown in full.

### cas.dock.activity

- Type: text
- Title: Activity
- Intent: Keep workspace activity within reach.
- Description: Activity is a workspace tool in the three-child dock.

### cas.dock.notes

- Type: text
- Title: Notes
- Intent: Keep workspace notes within reach.
- Description: Notes is a workspace tool in the three-child dock.

### cas.dock.reference

- Type: text
- Title: Reference
- Intent: Keep reference material within reach.
- Description: Reference is a workspace tool in the three-child dock.

### cas.floating

- Type: text
- Title: Floating note
- Intent: Show a floating capsule over the Home page.
- Description: A screen-check fixture for viewport-clamped floating placement.

### cas.header

- Type: bar
- Title: Capsuleer
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.help

- Type: tab
- Title: Help
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.home

- Type: tab
- Title: Home
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.settings

- Type: tab
- Title: Settings
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.title

- Type: text
- Title: CAS
- Intent: Name the application in its header.
- Description: The app title is shared with the root capsule through the base text table.

### cas.navigation

- Type: bar
- Title: Navigation
- Intent: Find the three CAS pages.
- Description: The left bar lists Home, Settings and Help.

### cas.navigation.help

- Type: tab
- Title: Help
- Intent: Find the three CAS pages.
- Description: The left bar lists Home, Settings and Help.

### cas.navigation.home

- Type: tab
- Title: Home
- Intent: Find the three CAS pages.
- Description: The left bar lists Home, Settings and Help.

### cas.navigation.settings

- Type: tab
- Title: Settings
- Intent: Find the three CAS pages.
- Description: The left bar lists Home, Settings and Help.

### cas.pages.home

- Type: page
- Title: Home
- Intent: The starting page for the workspace.
- Description: Home introduces the shell and its navigation.

### cas.pages.home.text

- Type: text
- Title: Home is the starting point for your workspace. Use the header tabs or navigation to find Settings and Help.
- Intent: Explain the purpose of Home.
- Description: This base-locale text introduces the workspace without trading content.

### cas.pages.settings

- Type: page
- Title: Settings
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.layout-lock

- Type: setting_field
- Title: Layout locked
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.navigation-thickness

- Type: setting_field
- Title: Navigation thickness
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.note-opacity

- Type: setting_field
- Title: Floating note opacity
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.status-line

- Type: setting_field
- Title: Status line
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.text

- Type: text
- Title: Settings is where you configure the workspace and the capsules you use.
- Intent: Explain the purpose of Settings.
- Description: This base-locale text describes the workspace preferences page.

### cas.pages.settings.theme

- Type: setting_field
- Title: Theme
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.support

- Type: page
- Title: Help
- Intent: Find guidance for using CAS.
- Description: Help is the page for guidance about capsules, navigation and the workspace.

### cas.pages.support.text

- Type: text
- Title: Help explains capsules, navigation and how to use the workspace.
- Intent: Explain the purpose of Help.
- Description: This base-locale text introduces the workspace guidance page.
