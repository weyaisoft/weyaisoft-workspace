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

### app_map

- Version: 1
- Label: App map
- Purpose: The app map: the shell's capsules as a tree, with search.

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

### command

- Version: 1
- Label: Command
- Purpose: Command: a text field that runs a strict command as one change set.

### control

- Version: 1
- Label: Control
- Purpose: A small control drawn as itself: button, switch, value or chip. A switch, value or chip shows the variable its value port is bound to.

### dock

- Version: 1
- Label: Dock
- Purpose: A dock: shows one child at a time with the others as tabs or icons.

### group

- Version: 1
- Label: Group
- Purpose: Organises a set of capsules into a neat container. It adds no behaviour: its members count as its parent's for hosts and for programs and scripts.

### history

- Version: 1
- Label: History
- Purpose: History: the store's saved change sets, newest first, each with its maker.

### input

- Version: 1
- Label: Input
- Purpose: Input: a labelled text, number, date or choice field whose value, on Enter or a new choice, goes to the scripts that start on its input event.

### keymap

- Version: 1
- Label: Keymap
- Purpose: Hotkeys as a capsule: a set of bindings any capsule can use, shown as a cheat sheet.

### launcher

- Version: 1
- Label: Launcher
- Purpose: Launcher: every app in the store as a tile with its mark, name and purpose; choosing one opens it. Compact, it is the app switcher: a button naming the app that is open, with a menu of the apps.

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

### requests

- Version: 1
- Label: Requests
- Purpose: Requests: what waits for the person in the app that is open (file saves to approve, with their previews, and notices), each with its actions. As an icon it shows how many wait.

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

### script_text

- Version: 1
- Label: Script as text
- Purpose: Script as text: any script in the image shown as text, one line per step, and edited, checked and saved as its capsules.

### secret

- Version: 1
- Label: Secret
- Purpose: A secret: what it is for, who may use it and which effects may consume it, holding a handle on a value kept outside the app, never the value. Logic passes it on but never reads it.

### setting_field

- Version: 1
- Label: Setting field
- Purpose: One setting as its own capsule; summoned onto any page and returned home.

### shell

- Version: 1
- Label: Shell
- Purpose: The shell: capsules every app in the store takes on (navigation, a command line, a tool rail), drawn in the frame of whichever app is open beside its own. It has no home, and holds no logic or data, so it never ties one app to another.

### state_machine

- Version: 1
- Label: State machine
- Purpose: An event-driven machine with declared states, nested and parallel states, shallow and deep history, guarded priority transitions, waits on the recorded time, bounded ordered actions and a current state other logic can read.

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
- Purpose: A program or script used by reference, pinned to an exact revision or following its latest, with exactly its interface ports.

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

### cas.bar.bottom.command

- Type: command
- Title: Command
- Intent: Run a strict command that changes capsules' settings, saved as one change set.
- Description: A command line in the bottom bar: Enter runs its text, which names a capsule, an action and its arguments, and can chain more with a colon, as one change set. A refused command saves nothing and says why, with the valid choices.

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

### cas.header.gallery

- Type: tab
- Title: Gallery
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.help

- Type: tab
- Title: Help
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.history

- Type: tab
- Title: History
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.home

- Type: tab
- Title: Home
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.map

- Type: tab
- Title: Map
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.settings

- Type: tab
- Title: Settings
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.spending

- Type: tab
- Title: Expenses
- Intent: Open the Expenses page.
- Description: The header entry for the Expenses page.

### cas.header.tally

- Type: tab
- Title: Door
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.header.title

- Type: text
- Title: CAS
- Intent: Name the application in its header.
- Description: The app title is shared with the root capsule through the base text table.

### cas.header.wholesale

- Type: tab
- Title: Wholesale
- Intent: Brand, title and page tabs for CAS.
- Description: The top bar holds the app title and one tab for each page.

### cas.machines.bar_count

- Type: state_machine
- Title: Bar visibility machine that counts openings
- Intent: Show and hide a bar as the default machine does, and count each opening.
- Description: The default bar visibility machine's states and transitions, whose visible state's entry adds one to a shared count of each lasting lifetime.

### cas.machines.bar_count.add_device

- Type: rule
- Title: Next opening count on this device
- Intent: Add one to the count.
- Description: The count so far plus one.

### cas.machines.bar_count.add_person

- Type: rule
- Title: Next opening count by you
- Intent: Add one to the count.
- Description: The count so far plus one.

### cas.machines.bar_count.add_session

- Type: rule
- Title: Next opening count this session
- Intent: Add one to the count.
- Description: The count so far plus one.

### cas.machines.bar_count.add_world

- Type: rule
- Title: Next opening count by everyone
- Intent: Add one to the count.
- Description: The count so far plus one.

### cas.machines.bar_count.allowed

- Type: rule
- Title: Bar target allowed
- Intent: Let a press close the bar only on the bar itself.
- Description: An input that is true when the press that would close the bar landed on it.

### cas.machines.bar_count.count_device

- Type: step
- Title: Count an opening on this device
- Intent: Set the count to the next one.
- Description: Sets the shared count when the bar opens.

### cas.machines.bar_count.count_person

- Type: step
- Title: Count an opening by you
- Intent: Set the count to the next one.
- Description: Sets the shared count when the bar opens.

### cas.machines.bar_count.count_session

- Type: step
- Title: Count an opening this session
- Intent: Set the count to the next one.
- Description: Sets the shared count when the bar opens.

### cas.machines.bar_count.count_world

- Type: step
- Title: Count an opening by everyone
- Intent: Set the count to the next one.
- Description: Sets the shared count when the bar opens.

### cas.machines.bar_count.one

- Type: rule
- Title: One opening
- Intent: Supply the one each opening adds.
- Description: A constant count of one.

### cas.machines.bar_count.opened_device

- Type: variable
- Title: Openings on this device
- Intent: Keep how often the bar has been opened on this device.
- Description: A shared count whose lifetime is device, so it lasts exactly as long as that lifetime says.

### cas.machines.bar_count.opened_person

- Type: variable
- Title: Openings by you
- Intent: Keep how often the bar has been opened by you.
- Description: A shared count whose lifetime is person, so it lasts exactly as long as that lifetime says.

### cas.machines.bar_count.opened_session

- Type: variable
- Title: Openings this session
- Intent: Keep how often the bar has been opened this session.
- Description: A shared count whose lifetime is session, so it lasts exactly as long as that lifetime says.

### cas.machines.bar_count.opened_world

- Type: variable
- Title: Openings by everyone
- Intent: Keep how often the bar has been opened by everyone.
- Description: A shared count whose lifetime is world, so it lasts exactly as long as that lifetime says.

### cas.navigation

- Type: group
- Title: Navigation
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.gallery

- Type: tab
- Title: Gallery
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.help

- Type: tab
- Title: Help
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.history

- Type: tab
- Title: History
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.home

- Type: tab
- Title: Home
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.map

- Type: tab
- Title: Map
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.pages

- Type: group
- Title: Pages
- Intent: Group CAS's demo pages under a heading.
- Description: A heading and the Wholesale and Door tabs.

### cas.navigation.settings

- Type: tab
- Title: Settings
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.spending

- Type: tab
- Title: Expenses
- Intent: Open the Expenses page.
- Description: The navigation entry for the Expenses page.

### cas.navigation.tally

- Type: tab
- Title: Door
- Intent: Open the Door page.
- Description: The navigation entry for the Door page.

### cas.navigation.wholesale

- Type: tab
- Title: Wholesale
- Intent: Find the six CAS pages.
- Description: CAS's page tabs in the side bar: Home, then Pages and Workspace, with Settings at the side bar's foot.

### cas.navigation.workspace

- Type: group
- Title: Workspace
- Intent: Group CAS's workspace pages under a heading.
- Description: A heading and the Map, History and Gallery tabs.

### cas.pages.home

- Type: page
- Title: Your apps
- Intent: The starting page for the workspace.
- Description: Home introduces the shell and its navigation.

### cas.pages.home.apps

- Type: launcher
- Title: Your apps
- Intent: Open any app in the store.
- Description: The store's apps as tiles, each with its mark, name and purpose; choosing one opens it.

### cas.pages.home.text

- Type: text
- Title: Home is the starting point for your workspace. Use the header tabs or navigation to find Settings and Help.
- Intent: Explain the purpose of Home.
- Description: This base-locale text introduces the workspace without trading content.

### cas.pages.map

- Type: page
- Title: Map
- Intent: Show every capsule the workspace is made of, and find one by name or id.
- Description: The Map page holds the app map: every compiled capsule in the image as a tree by its home, with search. Its id sorts after Home, so Home stays the first page.

### cas.pages.map.drives

- Type: app_map
- Title: What drives what
- Intent: Show what drives what, from the capability matrix: events, steps, effects and the values that join ports.
- Description: The app map's drives view: from the capability matrix, a section each for its dead ends (an event nothing listens to, an action nothing can trigger, from report.json), events (what raises each, the scripts it starts, what it carries), ops (what each takes and gives, its settings, whether it keeps state), effects (handler, ports, approval, money) and the kinds of value that join ports (the op ports that give and take each). Every entry is a closed row that opens to its lines. It sits after Types on the Map page, folded, so the capsule tree stays two Tab stops away.

### cas.pages.map.scripts

- Type: script_text
- Title: Scripts as text
- Intent: Read and edit any script as text, and save it as the script's own capsules.
- Description: The Map page's script text: choose any script in the store and it is shown as text, a line for each capsule in its steps host with its op, settings, bindings and ports, then its flow and wires. Edit the text and Save, and it is read back into those capsules and saved as one change set the compiler checks first; a refusal names the line it is about. The capsules stay the source: the text is drawn from them each time they change. It sits after What drives what, folded.

### cas.pages.map.tree

- Type: app_map
- Title: Capsules
- Intent: Draw the shell's capsules as a tree and find one by name or id.
- Description: The app map's structure view: one row for each compiled capsule in the image, under its home, with a search field that keeps the matching rows and their ancestors, and a minimap above it that marks the current row and the rows on screen and jumps to a row on a click.

### cas.pages.map.types

- Type: app_map
- Title: Types
- Intent: Show what every capsule type can do, contain and drive, from the capability matrix.
- Description: The app map's matrix view: one row for each capsule type in the capability matrix, which opens to its renderer, forms, parts, what each host can hold, its setting groups, the events it can raise, the actions it accepts and the abilities it can switch on (its on/off settings, by setting group). It sits first on the Map page, folded, so the capsule tree stays one Tab stop away.

### cas.pages.revisions

- Type: page
- Title: History
- Intent: Show every change saved to the store, newest first, and who made it.
- Description: The History page holds the store's history: its saved change sets, newest first, each with its revision, time, maker and what it changed. Its id sorts after Home, so Home stays the first page.

### cas.pages.revisions.list

- Type: history
- Title: Saved changes
- Intent: List the store's saved change sets, newest first, with who made each.
- Description: The store's content history: one row for each saved change set, newest first, with its revision, the time it was saved, its maker, its intent and how many entries of each kind it held. It never shows a change set's values.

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

### cas.pages.settings.limits

- Type: panel
- Title: Platform limits
- Intent: Show and change this world's platform limits.
- Description: The platform's limits for every app in this world, grouped as Runs, Program size and Data sizes, each a setting field bound to platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.data_sizes

- Type: panel
- Title: Data sizes
- Intent: Group the Data sizes limits.
- Description: The Data sizes section of Platform limits: the limits whose catalogue section is data_sizes.

### cas.pages.settings.limits.data_sizes.file-bytes

- Type: setting_field
- Title: Largest file
- Intent: Show and change this world's data.file_bytes limit.
- Description: This world's value of data.file_bytes on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.data_sizes.folder-files

- Type: setting_field
- Title: Files listed from a folder
- Intent: Show and change this world's data.folder_files limit.
- Description: This world's value of data.folder_files on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.data_sizes.list-items

- Type: setting_field
- Title: Items in a list or map
- Intent: Show and change this world's data.list_items limit.
- Description: This world's value of data.list_items on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.data_sizes.text-bytes

- Type: setting_field
- Title: Largest text
- Intent: Show and change this world's data.text_bytes limit.
- Description: This world's value of data.text_bytes on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.more

- Type: panel
- Title: Data sizes and program size
- Intent: Hold the Data sizes and Program size sections in the second column.
- Description: The second column of Platform limits: Data sizes, then Program size.

### cas.pages.settings.limits.program_size

- Type: panel
- Title: Program size
- Intent: Group the Program size limits.
- Description: The Program size section of Platform limits: the limits whose catalogue section is program_size.

### cas.pages.settings.limits.program_size.max-depth

- Type: setting_field
- Title: Nested uses
- Intent: Show and change this world's logic.max_depth limit.
- Description: This world's value of logic.max_depth on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.program_size.max-fan-in

- Type: setting_field
- Title: Wires into one node
- Intent: Show and change this world's logic.max_fan_in limit.
- Description: This world's value of logic.max_fan_in on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.program_size.max-fan-out

- Type: setting_field
- Title: Wires out of one node
- Intent: Show and change this world's logic.max_fan_out limit.
- Description: This world's value of logic.max_fan_out on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.program_size.max-nodes

- Type: setting_field
- Title: Nodes in a program
- Intent: Show and change this world's logic.max_nodes limit.
- Description: This world's value of logic.max_nodes on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs

- Type: panel
- Title: Runs
- Intent: Group the Runs limits.
- Description: The Runs section of Platform limits: the limits whose catalogue section is runs.

### cas.pages.settings.limits.runs.call-timeout-ms

- Type: setting_field
- Title: Call timeout
- Intent: Show and change this world's logic.call_timeout_ms limit.
- Description: This world's value of logic.call_timeout_ms on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.chain-length

- Type: setting_field
- Title: Runs in one event chain
- Intent: Show and change this world's logic.chain_length limit.
- Description: This world's value of logic.chain_length on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.chain-steps

- Type: setting_field
- Title: Steps in one event chain
- Intent: Show and change this world's logic.chain_steps limit.
- Description: This world's value of logic.chain_steps on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.effect-timeout-ms

- Type: setting_field
- Title: Action timeout
- Intent: Show and change this world's logic.effect_timeout_ms limit.
- Description: This world's value of logic.effect_timeout_ms on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.memory-bytes

- Type: setting_field
- Title: Memory a run may hold
- Intent: Show and change this world's logic.memory_bytes limit.
- Description: This world's value of logic.memory_bytes on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.min-period-ms

- Type: setting_field
- Title: Shortest timer period
- Intent: Show and change this world's logic.min_period_ms limit.
- Description: This world's value of logic.min_period_ms on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.queue-length

- Type: setting_field
- Title: Triggers waiting
- Intent: Show and change this world's logic.queue_length limit.
- Description: This world's value of logic.queue_length on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.step-budget

- Type: setting_field
- Title: Steps a run may take
- Intent: Show and change this world's logic.step_budget limit.
- Description: This world's value of logic.step_budget on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.time-budget-ms

- Type: setting_field
- Title: Time a run may take
- Intent: Show and change this world's logic.time_budget_ms limit.
- Description: This world's value of logic.time_budget_ms on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.value-bytes

- Type: setting_field
- Title: Largest single value
- Intent: Show and change this world's logic.value_bytes limit.
- Description: This world's value of logic.value_bytes on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.limits.runs.wait-timeout-ms

- Type: setting_field
- Title: Wait timeout
- Intent: Show and change this world's logic.wait_timeout_ms limit.
- Description: This world's value of logic.wait_timeout_ms on platform.settings, with its range, evidence and who set it.

### cas.pages.settings.navigation-thickness

- Type: setting_field
- Title: Navigation thickness
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.note-history

- Type: setting_field
- Title: Floating note history
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.note-history-count

- Type: setting_field
- Title: Floating note records kept
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.settings.note-history-keep

- Type: setting_field
- Title: Floating note history kept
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

### cas.pages.settings.theme-follow-device

- Type: setting_field
- Title: Follow device
- Intent: Configure the capsule workspace.
- Description: Settings is the page for workspace preferences.

### cas.pages.shop

- Type: page
- Title: List
- Intent: Keep a shopping list that lasts for each profile.
- Description: A shopping list built from capsules: inputs and buttons add, change and remove items, a table shows them, and the list is kept in the store for the profile, so it survives a reload and a restart and each profile has its own.

### cas.pages.shop.draft_item

- Type: variable
- Title: Item typed
- Intent: Hold what the Item field shows.
- Description: The picked item's name, or blank when adding a new one; the list script sets it.

### cas.pages.shop.draft_qty

- Type: variable
- Title: Quantity typed
- Intent: Hold what the Quantity field shows.
- Description: The quantity a new item takes, or the picked item's; the list script sets it.

### cas.pages.shop.form

- Type: panel
- Title: Add or change
- Intent: Hold the shopping list's inputs and buttons.
- Description: A panel of the inputs and buttons that act on the list.

### cas.pages.shop.form.bought

- Type: control
- Title: Bought or needed
- Intent: Mark the picked item bought or needed.
- Description: A button whose press flips the picked item between needed and bought.

### cas.pages.shop.form.fresh

- Type: control
- Title: New item
- Intent: Start a new item.
- Description: A button whose press clears the pick and the fields.

### cas.pages.shop.form.item

- Type: input
- Title: Item
- Intent: Add an item, or rename the picked one.
- Description: A text input whose Enter adds the item typed, or renames the picked item.

### cas.pages.shop.form.qty

- Type: input
- Title: Quantity
- Intent: Set the quantity.
- Description: A whole-number input from 1 to 99 whose Enter sets the quantity of the next item, or of the picked one.

### cas.pages.shop.form.remove

- Type: control
- Title: Remove
- Intent: Take the picked item off the list.
- Description: A button whose press removes the picked item.

### cas.pages.shop.how

- Type: text
- Title: How it works
- Intent: Say how to use the shopping list.
- Description: A short note on adding, changing and removing items.

### cas.pages.shop.items

- Type: variable
- Title: Shopping list
- Intent: Keep the profile's shopping list.
- Description: A list of item records (id, item, quantity, status), kept in the store per profile; the list script adds, changes and removes them by id, and the table reads them through its rows binding.

### cas.pages.shop.list_script

- Type: script
- Title: List script
- Intent: Keep the shopping list.
- Description: Starts on the Item and Quantity fields, the three buttons and a row picked, and adds, changes or removes the item records; its own state counts the next id and holds the row picked.

### cas.pages.shop.list_script.added_list

- Type: rule
- Title: List with a new item
- Intent: Put the item to add.
- Description: The list with the record put by its id: replaced in place, or added at the end.

### cas.pages.shop.list_script.added_record

- Type: rule
- Title: New item
- Intent: Make the item to add.
- Description: The record with the new item added at the end.

### cas.pages.shop.list_script.after

- Type: rule
- Title: Id after
- Intent: Count one more id.
- Description: The next id plus one, which the script keeps once an item is added.

### cas.pages.shop.list_script.blank

- Type: rule
- Title: Blank item
- Intent: Give a blank item.
- Description: An empty item, read when no item is picked.

### cas.pages.shop.list_script.blank_text

- Type: rule
- Title: Blank text
- Intent: Give blank text.
- Description: An empty item name, which clears the Item field.

### cas.pages.shop.list_script.bought_status

- Type: rule
- Title: Bought
- Intent: Give the bought status.
- Description: What the Bought or needed button marks a needed item.

### cas.pages.shop.list_script.chose

- Type: step
- Title: Row picked
- Intent: Start on a row picked.
- Description: The table.row_selected trigger, with the row's id as text on its key port.

### cas.pages.shop.list_script.chose_end

- Type: step
- Title: End
- Intent: End the run once the pick shows.
- Description: Ends the run once the pick shows.

### cas.pages.shop.list_script.chosen

- Type: rule
- Title: Picked item
- Intent: Read the picked item.
- Description: The found item, or the blank one when none is picked.

### cas.pages.shop.list_script.clear_fresh

- Type: step
- Title: Clear Item
- Intent: Clear the Item field for a new item.
- Description: Sets the item typed to blank.

### cas.pages.shop.list_script.clear_item

- Type: step
- Title: Clear Item
- Intent: Clear the Item field.
- Description: Sets the item typed to blank.

### cas.pages.shop.list_script.clear_removed

- Type: step
- Title: Clear Item
- Intent: Clear the Item field.
- Description: Sets the item typed to blank.

### cas.pages.shop.list_script.count

- Type: step
- Title: Count the id
- Intent: Move the next id on.
- Description: Writes the next id plus one to the script's own state.

### cas.pages.shop.list_script.counted

- Type: step
- Title: Quantity typed
- Intent: Start on a quantity typed.
- Description: The input.number trigger, with the number on its value port.

### cas.pages.shop.list_script.counted_end

- Type: step
- Title: End
- Intent: End the run once the quantity is kept.
- Description: Ends the run once the quantity is kept.

### cas.pages.shop.list_script.dropped

- Type: rule
- Title: List without it
- Intent: Remove the picked item.
- Description: The list without the item whose id is the one picked.

### cas.pages.shop.list_script.fill_item

- Type: step
- Title: Show its name
- Intent: Show the picked item's name.
- Description: Sets the item typed to the picked item's name.

### cas.pages.shop.list_script.fill_qty

- Type: step
- Title: Show its quantity
- Intent: Show the picked item's quantity.
- Description: Sets the quantity typed to the picked item's quantity.

### cas.pages.shop.list_script.find

- Type: rule
- Title: Find picked
- Intent: Find the picked item.
- Description: The item whose id is the one picked, and whether there is one.

### cas.pages.shop.list_script.flip

- Type: rule
- Title: Other status
- Intent: Pick the other status.
- Description: Needed when the item was bought, else bought.

### cas.pages.shop.list_script.flip_picked

- Type: step
- Title: Is one picked
- Intent: Act only on a picked item to mark it.
- Description: Takes then when the picked id names an item on the list, to mark it.

### cas.pages.shop.list_script.flipped

- Type: step
- Title: Bought pressed
- Intent: Start on Bought or needed.
- Description: The button trigger of Bought or needed.

### cas.pages.shop.list_script.flipped_end

- Type: step
- Title: End
- Intent: End the run once the status is kept.
- Description: Ends the run once the status is kept.

### cas.pages.shop.list_script.fresh

- Type: step
- Title: New item pressed
- Intent: Start on New item.
- Description: The button trigger of New item.

### cas.pages.shop.list_script.fresh_end

- Type: step
- Title: End
- Intent: End the run once the fields are clear.
- Description: Ends the run once the fields are clear.

### cas.pages.shop.list_script.id_of

- Type: rule
- Title: Picked id
- Intent: Read the picked item's id.
- Description: The id of the picked item, which a change keeps unless it sets it.

### cas.pages.shop.list_script.item_of

- Type: rule
- Title: Picked item
- Intent: Read the picked item's item.
- Description: The item of the picked item, which a change keeps unless it sets it.

### cas.pages.shop.list_script.item_picked

- Type: step
- Title: Is one picked
- Intent: Act only on a picked item to rename it.
- Description: Takes then when the picked id names an item on the list, to rename it.

### cas.pages.shop.list_script.keep_added

- Type: step
- Title: Keep with a new item
- Intent: Keep the list to add.
- Description: Sets the shopping list to the list with the new item added at the end.

### cas.pages.shop.list_script.keep_dropped

- Type: step
- Title: Keep without it
- Intent: Keep the list without it.
- Description: Sets the shopping list to the list without the picked item.

### cas.pages.shop.list_script.keep_marked

- Type: step
- Title: Keep with the item marked
- Intent: Keep the list marked.
- Description: Sets the shopping list to the list with the picked item's status flipped in place.

### cas.pages.shop.list_script.keep_recounted

- Type: step
- Title: Keep with the quantity changed
- Intent: Keep the list with its new quantity.
- Description: Sets the shopping list to the list with the picked item's quantity changed in place.

### cas.pages.shop.list_script.keep_renamed

- Type: step
- Title: Keep with the item renamed
- Intent: Keep the list renamed.
- Description: Sets the shopping list to the list with the picked item renamed in place.

### cas.pages.shop.list_script.marked_list

- Type: rule
- Title: List with the item marked
- Intent: Put the item marked.
- Description: The list with the record put by its id: replaced in place, or added at the end.

### cas.pages.shop.list_script.marked_record

- Type: rule
- Title: Marked item
- Intent: Make the item marked.
- Description: The record with the picked item's status flipped in place.

### cas.pages.shop.list_script.needed

- Type: rule
- Title: Needed
- Intent: Give the needed status.
- Description: A new item starts needed.

### cas.pages.shop.list_script.next_id

- Type: rule
- Title: Next id
- Intent: Read the next id.
- Description: The script's own count of ids given, from its state.

### cas.pages.shop.list_script.no_pick

- Type: rule
- Title: No pick
- Intent: Give no pick.
- Description: A blank id, which clears the pick.

### cas.pages.shop.list_script.one

- Type: rule
- Title: One
- Intent: Give the step between ids.
- Description: The number one, added to the next id.

### cas.pages.shop.list_script.one_qty

- Type: rule
- Title: One of each
- Intent: Give a quantity of one.
- Description: The Quantity field's starting value.

### cas.pages.shop.list_script.pick

- Type: step
- Title: Hold the pick
- Intent: Hold the row picked.
- Description: Writes the row's id to the script's own state.

### cas.pages.shop.list_script.picked

- Type: rule
- Title: Row picked
- Intent: Read the row picked.
- Description: The picked item's id as text, from the script's own state.

### cas.pages.shop.list_script.qty_of

- Type: rule
- Title: Picked qty
- Intent: Read the picked item's qty.
- Description: The qty of the picked item, which a change keeps unless it sets it.

### cas.pages.shop.list_script.qty_picked

- Type: step
- Title: Is one picked
- Intent: Act only on a picked item to change its quantity.
- Description: Takes then when the picked id names an item on the list, to change its quantity.

### cas.pages.shop.list_script.recounted_list

- Type: rule
- Title: List with the quantity changed
- Intent: Put the item with its new quantity.
- Description: The list with the record put by its id: replaced in place, or added at the end.

### cas.pages.shop.list_script.recounted_record

- Type: rule
- Title: Recounted item
- Intent: Make the item with its new quantity.
- Description: The record with the picked item's quantity changed in place.

### cas.pages.shop.list_script.remove_picked

- Type: step
- Title: Is one picked
- Intent: Act only on a picked item to remove it.
- Description: Takes then when the picked id names an item on the list, to remove it.

### cas.pages.shop.list_script.removed

- Type: step
- Title: Remove pressed
- Intent: Start on Remove.
- Description: The button trigger of Remove.

### cas.pages.shop.list_script.removed_end

- Type: step
- Title: End
- Intent: End the run once the item is gone.
- Description: Ends the run once the item is gone.

### cas.pages.shop.list_script.renamed_list

- Type: rule
- Title: List with the item renamed
- Intent: Put the item renamed.
- Description: The list with the record put by its id: replaced in place, or added at the end.

### cas.pages.shop.list_script.renamed_record

- Type: rule
- Title: Renamed item
- Intent: Make the item renamed.
- Description: The record with the picked item renamed in place.

### cas.pages.shop.list_script.reset_qty

- Type: step
- Title: Reset Quantity
- Intent: Put the quantity back to one.
- Description: Sets the quantity typed to one.

### cas.pages.shop.list_script.reset_removed

- Type: step
- Title: Reset Quantity
- Intent: Put the quantity back to one after a removal.
- Description: Sets the quantity typed to one.

### cas.pages.shop.list_script.show_name

- Type: step
- Title: Show the name
- Intent: Show the new name.
- Description: Sets the item typed to the new name.

### cas.pages.shop.list_script.show_qty

- Type: step
- Title: Show the quantity
- Intent: Keep the quantity typed.
- Description: Sets the quantity typed, which a new item takes.

### cas.pages.shop.list_script.status_of

- Type: rule
- Title: Picked status
- Intent: Read the picked item's status.
- Description: The status of the picked item, which a change keeps unless it sets it.

### cas.pages.shop.list_script.typed

- Type: step
- Title: Item typed
- Intent: Start on an item typed.
- Description: The input.text trigger, with the text on its value port.

### cas.pages.shop.list_script.typed_end

- Type: step
- Title: End
- Intent: End the run once the list is kept.
- Description: Ends the run once the list is kept.

### cas.pages.shop.list_script.unpick

- Type: step
- Title: Clear the pick
- Intent: Clear the pick.
- Description: Writes a blank id to the script's own state.

### cas.pages.shop.list_script.unpick_fresh

- Type: step
- Title: Clear the pick
- Intent: Clear the pick for a new item.
- Description: Writes a blank id to the script's own state.

### cas.pages.shop.list_script.was_bought

- Type: rule
- Title: Was bought
- Intent: Check whether the picked item is bought.
- Description: True when the picked item's status is bought.

### cas.pages.shop.table

- Type: table
- Title: Shopping list
- Intent: Show the shopping list.
- Description: A table of the profile's shopping list: item, quantity and status, needed first. Picking a row raises table.row_selected with the item's id, which the list script picks.

### cas.pages.showcase

- Type: page
- Title: Gallery
- Intent: Show one capsule in each form a capsule can take.
- Description: The Gallery page holds a capsule in every display form, and one floating, one that pops out and one frameless. Its id sorts after Home, so Home stays the first page.

### cas.pages.showcase.alerts

- Type: panel
- Title: Alerts
- Intent: Show an alert raised at each attention level.
- Description: A panel of three buttons, each with its own attention.level (quiet, normal, urgent); pressing one raises an alert from it.

### cas.pages.showcase.alerts.normal

- Type: control
- Title: Raise a normal alert
- Intent: Raise an alert at the normal attention level.
- Description: A button whose press raises an alert; its attention.level is normal, so the alert shows as normal.

### cas.pages.showcase.alerts.quiet

- Type: control
- Title: Raise a quiet alert
- Intent: Raise an alert at the quiet attention level.
- Description: A button whose press raises an alert; its attention.level is quiet, so the alert shows as quiet.

### cas.pages.showcase.alerts.raise

- Type: script
- Title: Raise alerts
- Intent: Raise an alert from the Alerts button pressed.
- Description: Starts on any of the three Alerts buttons and takes the notify effect with that button's message, so the alert is about the button and shows at its attention level.

### cas.pages.showcase.alerts.raise.end

- Type: step
- Title: End
- Intent: End the run.
- Description: Returns once the alert is raised.

### cas.pages.showcase.alerts.raise.me

- Type: rule
- Title: You
- Intent: Give the person the alerts are for.
- Description: The token owner, the profile CAS opens with (scripts/dev_store.py).

### cas.pages.showcase.alerts.raise.normal_message

- Type: rule
- Title: The normal message
- Intent: Give the normal alert's words.
- Description: The text key cas.alert.gallery.normal.

### cas.pages.showcase.alerts.raise.normal_pressed

- Type: step
- Title: Raise a normal alert pressed
- Intent: Start on Raise a normal alert.
- Description: The button trigger of Raise a normal alert.

### cas.pages.showcase.alerts.raise.quiet_message

- Type: rule
- Title: The quiet message
- Intent: Give the quiet alert's words.
- Description: The text key cas.alert.gallery.quiet.

### cas.pages.showcase.alerts.raise.quiet_pressed

- Type: step
- Title: Raise a quiet alert pressed
- Intent: Start on Raise a quiet alert.
- Description: The button trigger of Raise a quiet alert.

### cas.pages.showcase.alerts.raise.tell_normal

- Type: step
- Title: Tell (normal)
- Intent: Show the normal alert.
- Description: notify: the app shows the message as an alert about the pressed button.

### cas.pages.showcase.alerts.raise.tell_quiet

- Type: step
- Title: Tell (quiet)
- Intent: Show the quiet alert.
- Description: notify: the app shows the message as an alert about the pressed button.

### cas.pages.showcase.alerts.raise.tell_urgent

- Type: step
- Title: Tell (urgent)
- Intent: Show the urgent alert.
- Description: notify: the app shows the message as an alert about the pressed button.

### cas.pages.showcase.alerts.raise.urgent_message

- Type: rule
- Title: The urgent message
- Intent: Give the urgent alert's words.
- Description: The text key cas.alert.gallery.urgent.

### cas.pages.showcase.alerts.raise.urgent_pressed

- Type: step
- Title: Raise an urgent alert pressed
- Intent: Start on Raise an urgent alert.
- Description: The button trigger of Raise an urgent alert.

### cas.pages.showcase.alerts.text

- Type: text
- Title: Each button raises an alert at its own attention level. Quiet alerts are listed without interrupting, normal ones show, urgent ones show first and are read out at once.
- Intent: Say what the Alerts buttons do.
- Description: The body of the Alerts panel.

### cas.pages.showcase.alerts.urgent

- Type: control
- Title: Raise an urgent alert
- Intent: Raise an alert at the urgent attention level.
- Description: A button whose press raises an alert; its attention.level is urgent, so the alert shows as urgent.

### cas.pages.showcase.compact

- Type: program
- Title: Compact
- Intent: Show the compact form with a status line and a count badge.
- Description: A program drawn compact: only its heading, its count badge and its status line. Its own outputs status and count, each wired from a constant rule inside it, supply the line and the badge.

### cas.pages.showcase.compact.count

- Type: rule
- Title: Count
- Intent: Supply the compact program's count badge.
- Description: A whole-number constant wired to the program's count output.

### cas.pages.showcase.compact.status

- Type: rule
- Title: Status text
- Intent: Supply the compact program's status line.
- Description: A text constant wired to the program's status output.

### cas.pages.showcase.control

- Type: control
- Title: Control, a single control
- Intent: Show the control form.
- Description: A control drawn as a single control: a button with its label, which runs the scripts that name it.

### cas.pages.showcase.dry

- Type: program
- Title: Dry
- Intent: Say whether a moisture reading is dry.
- Description: A program used per item by count and find_first: its out is true when the item is below 30%.

### cas.pages.showcase.dry.below

- Type: rule
- Title: Below
- Intent: Compare the reading with the limit.
- Description: This rule compares the reading with the limit. It is one node of the dry showcase.

### cas.pages.showcase.dry.limit

- Type: rule
- Title: Limit
- Intent: Hold the dry limit, 30%.
- Description: This rule holds the dry limit, 30%. It is one node of the dry showcase.

### cas.pages.showcase.final

- Type: panel
- Title: Hides for good
- Intent: Show a capsule that can't be brought back once hidden.
- Description: A panel whose own lifecycle.restorable is false, so Hide warns that it can't come back and the Map offers it no Restore.

### cas.pages.showcase.final.text

- Type: text
- Title: Hide this capsule from its menu: once hidden, it can't be brought back.
- Intent: Give the final panel a line of content.
- Description: The body of the final panel.

### cas.pages.showcase.floating

- Type: panel
- Title: Floating
- Intent: Show a floating capsule.
- Description: A panel placed to float over the Gallery at its own position, width and layer.

### cas.pages.showcase.floating.text

- Type: text
- Title: Floating sits over the page at its own place.
- Intent: Give the floating panel a line of content.
- Description: The floating panel's content.

### cas.pages.showcase.frameless

- Type: panel
- Title: Frameless
- Intent: Show a frameless capsule.
- Description: A panel drawn in full with appearance.frameless on: its title and content without the frame.

### cas.pages.showcase.frameless.text

- Type: text
- Title: Frameless keeps the title and this content, without the frame.
- Intent: Give the frameless panel a line of content.
- Description: The frameless panel's content.

### cas.pages.showcase.full

- Type: panel
- Title: Full
- Intent: Show the full form, which folds.
- Description: A foldable panel drawn in full: its frame, title and body.

### cas.pages.showcase.full.text

- Type: text
- Title: Full draws the frame, the title and this content.
- Intent: Give the full panel a line of content.
- Description: The body of the full panel; folding the panel hides it.

### cas.pages.showcase.icon

- Type: panel
- Title: Icon
- Intent: Show the icon form.
- Description: A panel drawn as its icon, named by its title.

### cas.pages.showcase.icon.text

- Type: text
- Title: Icon draws only the icon, so this content is hidden.
- Intent: Give the icon panel a line of content.
- Description: The icon panel's content, which its form doesn't draw.

### cas.pages.showcase.inline

- Type: control
- Title: Inline, in the flow of text
- Intent: Show the inline form.
- Description: A control drawn inline: its label flows in the text around it.

### cas.pages.showcase.kept

- Type: program
- Title: Kept between visits
- Intent: Show how long each lifetime keeps a value.
- Description: A program drawn compact whose status line gives how often the bottom bar has been opened this session, on this device, by this profile and by everyone, read from the shared counts the bottom bar's machine keeps.

### cas.pages.showcase.kept.counts

- Type: rule
- Title: Counts
- Intent: Gather the four counts.
- Description: A record of the bottom bar's shared opening counts, one per lasting lifetime.

### cas.pages.showcase.kept.status

- Type: rule
- Title: Status
- Intent: Put the counts into the status line.
- Description: Formats the four counts into the program's status line.

### cas.pages.showcase.line

- Type: panel
- Title: Line
- Intent: Show the line form.
- Description: A panel drawn on one line.

### cas.pages.showcase.line.text

- Type: text
- Title: Line draws one line, so this content is hidden.
- Intent: Give the line panel a line of content.
- Description: The line panel's content, which its form doesn't draw.

### cas.pages.showcase.lists

- Type: program
- Title: Lists
- Intent: Show the list ops at work on four readings.
- Description: A program drawn compact whose status line gives the length, distinct count, sum, min and max of four readings, and a count and first match by the dry program.

### cas.pages.showcase.lists.different

- Type: rule
- Title: How many different
- Intent: Count the different readings.
- Description: This rule counts the different readings. It is one node of the lists showcase.

### cas.pages.showcase.lists.distinct

- Type: rule
- Title: Different
- Intent: Drop repeated readings.
- Description: This rule keeps the first of each reading, in order. It is one node of the lists showcase.

### cas.pages.showcase.lists.dry

- Type: rule
- Title: How many dry
- Intent: Count the dry readings.
- Description: This rule counts the readings the dry program keeps. It is one node of the lists showcase.

### cas.pages.showcase.lists.facts

- Type: rule
- Title: Facts
- Intent: Gather the results.
- Description: This rule gathers what the other rules worked out into one record. It is one node of the lists showcase.

### cas.pages.showcase.lists.first_dry

- Type: rule
- Title: First dry
- Intent: Find the first dry reading.
- Description: This rule finds the first reading the dry program keeps. It is one node of the lists showcase.

### cas.pages.showcase.lists.high

- Type: rule
- Title: Highest
- Intent: Work out the readings' max.
- Description: This rule finds the highest reading. It is one node of the lists showcase.

### cas.pages.showcase.lists.length

- Type: rule
- Title: How many
- Intent: Work out the readings' length.
- Description: This rule counts the readings. It is one node of the lists showcase.

### cas.pages.showcase.lists.line

- Type: rule
- Title: Line
- Intent: Write the status line.
- Description: This rule writes the results into the status line. It is one node of the lists showcase.

### cas.pages.showcase.lists.low

- Type: rule
- Title: Lowest
- Intent: Work out the readings' min.
- Description: This rule finds the lowest reading. It is one node of the lists showcase.

### cas.pages.showcase.lists.readings

- Type: rule
- Title: Readings
- Intent: Hold four soil moisture readings in percent.
- Description: This rule holds four soil moisture readings in percent. It is one node of the lists showcase.

### cas.pages.showcase.lists.total

- Type: rule
- Title: Total
- Intent: Work out the readings' sum.
- Description: This rule adds the readings up. It is one node of the lists showcase.

### cas.pages.showcase.machine

- Type: panel
- Title: State machine
- Intent: Show a state machine's nesting, regions, history and timed step working.
- Description: A panel with three buttons that send events to the machine cas.pages.showcase.machine.run, and a status line that shows the state it is in, read from its state variable.

### cas.pages.showcase.machine.next

- Type: control
- Title: Next step
- Intent: Send Next step to the state machine.
- Description: A button whose press the machine hears; its guard compares the pressed capsule with this one.

### cas.pages.showcase.machine.pause

- Type: control
- Title: Pause
- Intent: Send Pause to the state machine.
- Description: A button whose press the machine hears; its guard compares the pressed capsule with this one.

### cas.pages.showcase.machine.run

- Type: state_machine
- Title: Showcase machine
- Intent: Run the Gallery's state machine.
- Description: The machine behind the State machine panel. It lives in the app's logic host, so it starts with the app's session; its state variable holds its current state.

### cas.pages.showcase.machine.run.is_next

- Type: rule
- Title: Next step pressed
- Intent: Guard the Next step transitions.
- Description: Compares the pressed capsule with the Next step button.

### cas.pages.showcase.machine.run.is_pause

- Type: rule
- Title: Pause pressed
- Intent: Guard the Pause transitions.
- Description: Compares the pressed capsule with the Pause button.

### cas.pages.showcase.machine.run.is_start

- Type: rule
- Title: Start pressed
- Intent: Guard the Start transitions.
- Description: Compares the pressed capsule with the Start button.

### cas.pages.showcase.machine.run.next_button

- Type: rule
- Title: Next step button
- Intent: Name the Next step button.
- Description: A constant naming cas.pages.showcase.machine.next.

### cas.pages.showcase.machine.run.pause_button

- Type: rule
- Title: Pause button
- Intent: Name the Pause button.
- Description: A constant naming cas.pages.showcase.machine.pause.

### cas.pages.showcase.machine.run.pressed

- Type: rule
- Title: Pressed
- Intent: Read which capsule was pressed.
- Description: An input bound to the event's capsule.

### cas.pages.showcase.machine.run.start_button

- Type: rule
- Title: Start button
- Intent: Name the Start button.
- Description: A constant naming cas.pages.showcase.machine.start.

### cas.pages.showcase.machine.run.state

- Type: variable
- Title: State
- Intent: Hold the machine's current state.
- Description: The machine's state variable: shared, so the panel's status line reads it.

### cas.pages.showcase.machine.start

- Type: control
- Title: Start
- Intent: Send Start to the state machine.
- Description: A button whose press the machine hears; its guard compares the pressed capsule with this one.

### cas.pages.showcase.machine.state

- Type: program
- Title: Machine state
- Intent: Show the state the machine is in.
- Description: A program drawn compact whose status line reads the machine's state variable.

### cas.pages.showcase.machine.state.fields

- Type: rule
- Title: State
- Intent: Read the machine's state variable.
- Description: A record of the machine's state, bound to its state variable.

### cas.pages.showcase.machine.state.line

- Type: rule
- Title: Line
- Intent: Put the state into the status line.
- Description: Formats the state into the program's status line.

### cas.pages.showcase.machine.text

- Type: text
- Title: Start enters working, which runs two regions at once: the task (draft, review, done) and the lamp (lit, then dim on its own after 4 seconds). Pause leaves working; Start again resumes the task where it was through a history state, while the lamp starts lit again.
- Intent: Say what the State machine buttons do.
- Description: The body of the State machine panel.

### cas.pages.showcase.numbers

- Type: program
- Title: Numbers
- Intent: Show the number ops and the units rule at work.
- Description: A program drawn compact whose status line gives mul by a ratio, abs, neg, mod, ne and is_known.

### cas.pages.showcase.numbers.abs

- Type: rule
- Title: Distance
- Intent: Work out abs.
- Description: This rule gives the offset's size. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.every

- Type: rule
- Title: Every
- Intent: Hold a five-minute step.
- Description: This rule holds a five-minute step. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.facts

- Type: rule
- Title: Facts
- Intent: Gather the results.
- Description: This rule gathers the results into one record. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.known

- Type: rule
- Title: Known
- Intent: Test whether a value is known.
- Description: This rule says whether the lowest of no readings is known. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.left

- Type: rule
- Title: Left over
- Intent: Work out mod.
- Description: This rule gives what is left of 17 after whole fives. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.line

- Type: rule
- Title: Line
- Intent: Write the status line.
- Description: This rule writes the results into the status line. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.lowest

- Type: rule
- Title: Lowest
- Intent: Find the lowest of no readings.
- Description: This rule finds the lowest of no readings, which is unknown. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.minutes

- Type: rule
- Title: Minutes
- Intent: Hold 17 minutes.
- Description: This rule holds 17 minutes. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.ne

- Type: rule
- Title: Not equal
- Intent: Compare with ne.
- Description: This rule says whether the minutes and the step differ. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.neg

- Type: rule
- Title: Opposite
- Intent: Work out neg.
- Description: This rule gives the opposite offset. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.none_yet

- Type: rule
- Title: No readings
- Intent: Hold an empty list of readings.
- Description: This rule holds an empty list of readings. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.offset

- Type: rule
- Title: Offset
- Intent: Hold an offset of -12 px.
- Description: This rule holds an offset of -12 px. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.scale

- Type: rule
- Title: Scale
- Intent: Hold a scale of 0.5.
- Description: This rule holds a scale of 0.5. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.scaled

- Type: rule
- Title: Scaled
- Intent: Work out mul.
- Description: This rule scales the width by the ratio, keeping px. It is one node of the numbers showcase.

### cas.pages.showcase.numbers.width

- Type: rule
- Title: Width
- Intent: Hold a width of 300 px.
- Description: This rule holds a width of 300 px. It is one node of the numbers showcase.

### cas.pages.showcase.plain

- Type: panel
- Title: Plain
- Intent: Show the plain form.
- Description: A panel drawn plain: its content without a frame or title.

### cas.pages.showcase.plain.text

- Type: text
- Title: Plain draws this content with no frame and no title.
- Intent: Give the plain panel a line of content.
- Description: The plain panel's content, drawn without its frame.

### cas.pages.showcase.pop-out

- Type: panel
- Title: Pops out
- Intent: Show a capsule that pops out.
- Description: A panel with behaviour.pop_out on: its menu's Pop out floats it over the page through its pop-out machine.

### cas.pages.showcase.pop-out.text

- Type: text
- Title: Choose Pop out from this capsule's menu to float it.
- Intent: Give the pop-out panel a line of content.
- Description: The pop-out panel's content.

### cas.pages.showcase.protected

- Type: panel
- Title: Protected, so it can't be hidden
- Intent: Show the protected lifecycle, which can't be hidden.
- Description: A panel whose own lifecycle.protected is true, so its menu's Hide is disabled with the reason Protected.

### cas.pages.showcase.protected.text

- Type: text
- Title: Protected keeps this capsule in the shell, so its menu can't hide it.
- Intent: Give the protected panel a line of content.
- Description: The body of the protected panel.

### cas.pages.showcase.quiet

- Type: panel
- Title: Hides without asking
- Intent: Show a capsule that hides without asking first.
- Description: A panel whose own lifecycle.ask_before_remove is false, so its menu's Hide hides it at once with no question.

### cas.pages.showcase.quiet.text

- Type: text
- Title: Hide this capsule from its menu: it goes at once, with no question.
- Intent: Give the quiet panel a line of content.
- Description: The body of the quiet panel.

### cas.pages.showcase.ranges

- Type: program
- Title: Ranges
- Intent: Show the range ops at work.
- Description: A program drawn compact whose status line gives interval_overlaps, an intersect, its width, and interval_clamp.

### cas.pages.showcase.ranges.comfort

- Type: rule
- Title: Comfort
- Intent: Hold the comfortable moisture range, 30% to 70%.
- Description: This rule holds the comfortable moisture range, 30% to 70%. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.facts

- Type: rule
- Title: Facts
- Intent: Gather the results.
- Description: This rule gathers the results into one record. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.held

- Type: rule
- Title: Held
- Intent: Clamp the reading.
- Description: This rule holds the reading inside the comfortable range. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.line

- Type: rule
- Title: Line
- Intent: Write the status line.
- Description: This rule writes the results into the status line. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.overlaps

- Type: rule
- Title: Overlaps
- Intent: Test the ranges for overlap.
- Description: This rule says whether the two ranges share a value. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.read

- Type: rule
- Title: Read
- Intent: Read the shared range.
- Description: This rule reads the shared range's ends and width. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.reading

- Type: rule
- Title: Reading
- Intent: Hold a reading of 85%.
- Description: This rule holds a reading of 85%. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.shared

- Type: rule
- Title: Shared
- Intent: Intersect the ranges.
- Description: This rule gives the values both ranges hold. It is one node of the ranges showcase.

### cas.pages.showcase.ranges.today

- Type: rule
- Title: Today
- Intent: Hold today's moisture range, 55% to 90%.
- Description: This rule holds today's moisture range, 55% to 90%. It is one node of the ranges showcase.

### cas.pages.showcase.records

- Type: program
- Title: Records and maps
- Intent: Show the record and map ops at work.
- Description: A program drawn compact whose status line gives a record_with copy, a map_put, the map's keys joined, and a map_get.

### cas.pages.showcase.records.basil

- Type: rule
- Title: Basil's moisture
- Intent: Look basil up.
- Description: This rule looks basil up in the map. It is one node of the records showcase.

### cas.pages.showcase.records.basil_key

- Type: rule
- Title: Basil
- Intent: Hold the key basil.
- Description: This rule holds the key basil. It is one node of the records showcase.

### cas.pages.showcase.records.board

- Type: rule
- Title: Board
- Intent: Hold a map of plants to their moisture.
- Description: This rule holds a map of plants to their moisture. It is one node of the records showcase.

### cas.pages.showcase.records.facts

- Type: rule
- Title: Facts
- Intent: Gather the results.
- Description: This rule gathers the results into one record. It is one node of the records showcase.

### cas.pages.showcase.records.join

- Type: rule
- Title: Join
- Intent: Join the plant names.
- Description: This rule joins the plant names with commas. It is one node of the records showcase.

### cas.pages.showcase.records.keys

- Type: rule
- Title: Keys
- Intent: List the plants.
- Description: This rule lists the map's keys. It is one node of the records showcase.

### cas.pages.showcase.records.line

- Type: rule
- Title: Line
- Intent: Write the status line.
- Description: This rule writes the results into the status line. It is one node of the records showcase.

### cas.pages.showcase.records.mint

- Type: rule
- Title: Mint
- Intent: Hold the key mint.
- Description: This rule holds the key mint. It is one node of the records showcase.

### cas.pages.showcase.records.mint_moisture

- Type: rule
- Title: Mint moisture
- Intent: Hold mint's moisture, 20%.
- Description: This rule holds mint's moisture, 20%. It is one node of the records showcase.

### cas.pages.showcase.records.moisture

- Type: rule
- Title: Moisture
- Intent: Read the new moisture.
- Description: This rule reads the watered plant's moisture. It is one node of the records showcase.

### cas.pages.showcase.records.name

- Type: rule
- Title: Name
- Intent: Read the plant's name.
- Description: This rule reads the plant's name. It is one node of the records showcase.

### cas.pages.showcase.records.plant

- Type: rule
- Title: Plant
- Intent: Hold a plant record, fern at 40%.
- Description: This rule holds a plant record, fern at 40%. It is one node of the records showcase.

### cas.pages.showcase.records.put

- Type: rule
- Title: Put
- Intent: Add mint to the map.
- Description: This rule adds mint to the map. It is one node of the records showcase.

### cas.pages.showcase.records.watered

- Type: rule
- Title: Watered
- Intent: Copy the plant with new moisture.
- Description: This rule copies the plant with its moisture replaced. It is one node of the records showcase.

### cas.pages.showcase.records.watered_to

- Type: rule
- Title: Watered to
- Intent: Hold the moisture after watering, 65%.
- Description: This rule holds the moisture after watering, 65%. It is one node of the records showcase.

### cas.pages.showcase.running

- Type: program
- Title: Keeps running while hidden
- Intent: Show a capsule whose logic keeps running while it is hidden.
- Description: A program drawn compact whose count badge counts up once a second, from a cycle rule inside it. Its own lifecycle.runs_hidden is true, so its count goes on while it is hidden and shows the count reached when it is restored. A cycle carries on exactly across a store refresh; a timer's state is the session's own, so a timer would restart its phase.

### cas.pages.showcase.running.badge

- Type: rule
- Title: Whole count
- Intent: Give the running program's count badge its whole number.
- Description: The cycle's count as a whole number, wired to the program's count output, which its count badge draws.

### cas.pages.showcase.running.count

- Type: rule
- Title: Count
- Intent: Count up once a second while the program runs.
- Description: A cycle that steps from 0 by 1 every second, up to 9999 and round again.

### cas.pages.showcase.runs

- Type: panel
- Title: Run behaviour
- Intent: Show how script runs behave while they are under way.
- Description: A panel of rows, each with a button whose script shows one part of how runs behave: on_retrigger queue and drop, a live wait, cancelling and a step budget.

### cas.pages.showcase.runs.ask

- Type: panel
- Title: Wait for an answer
- Intent: Show a live wait for an event.
- Description: A row of the Run behaviour panel: show a live wait for an event.

### cas.pages.showcase.runs.ask.answer

- Type: control
- Title: Answer
- Intent: Give the press the run waits for.
- Description: A button: give the press the run waits for.

### cas.pages.showcase.runs.ask.answer_script

- Type: script
- Title: Answer
- Intent: Make Answer pressable.
- Description: Starts on Answer and ends at once: the press is what the waiting run hears.

### cas.pages.showcase.runs.ask.answer_script.end

- Type: step
- Title: End the run
- Intent: End the run.
- Description: Returns, in the Run behaviour showcase.

### cas.pages.showcase.runs.ask.answer_script.pressed

- Type: step
- Title: Start on Answer
- Intent: Start on Answer.
- Description: The button trigger, in the Run behaviour showcase.

### cas.pages.showcase.runs.ask.line

- Type: program
- Title: What happened
- Intent: Say what the row's script last did.
- Description: A compact program whose status line is the row's said variable.

### cas.pages.showcase.runs.ask.line.said

- Type: variable
- Title: Said
- Intent: Hold what the row's script last said.
- Description: A session text variable the script sets when it ends.

### cas.pages.showcase.runs.ask.press

- Type: control
- Title: Ask
- Intent: Start a run that waits for a press.
- Description: A button: start a run that waits for a press.

### cas.pages.showcase.runs.ask.script

- Type: script
- Title: Ask
- Intent: Wait for an answer.
- Description: Starts on Ask and waits for gesture.press; the press that comes first (Answer's) lets it go on. A press of Ask while it waits is dropped.

### cas.pages.showcase.runs.ask.script.end

- Type: step
- Title: End the run
- Intent: End the run.
- Description: Returns, in the Run behaviour showcase.

### cas.pages.showcase.runs.ask.script.heard

- Type: rule
- Title: Answered
- Intent: Say the answer came.
- Description: The constant "The answer came while the run waited.".

### cas.pages.showcase.runs.ask.script.hold

- Type: step
- Title: Wait for a press
- Intent: Wait for a press.
- Description: Waits up to fifteen seconds for gesture.press; a live run waits here until the app hears one.

### cas.pages.showcase.runs.ask.script.late

- Type: step
- Title: Say none came
- Intent: Say no answer came.
- Description: Sets what the row says.

### cas.pages.showcase.runs.ask.script.none

- Type: rule
- Title: Not answered
- Intent: Say no answer came.
- Description: The constant "No answer came in fifteen seconds.".

### cas.pages.showcase.runs.ask.script.pressed

- Type: step
- Title: Start on Ask
- Intent: Start on Ask.
- Description: The button trigger, in the Run behaviour showcase.

### cas.pages.showcase.runs.ask.script.say

- Type: step
- Title: Say it was answered
- Intent: Say the answer came.
- Description: Sets what the row says.

### cas.pages.showcase.runs.drop

- Type: panel
- Title: Drop
- Intent: Show on_retrigger drop on a slow job.
- Description: A row of the Run behaviour panel: show on_retrigger drop on a slow job.

### cas.pages.showcase.runs.drop.line

- Type: program
- Title: What happened
- Intent: Say what the row's script last did.
- Description: A compact program whose status line is the row's said variable and whose count badge is its finished runs.

### cas.pages.showcase.runs.drop.line.badge

- Type: rule
- Title: Finished as a whole number
- Intent: Give the count as a whole number.
- Description: Converts the finished count to the badge's whole number.

### cas.pages.showcase.runs.drop.line.done

- Type: variable
- Title: Finished
- Intent: Count the runs that finished.
- Description: A session count the script adds one to as each run ends.

### cas.pages.showcase.runs.drop.line.said

- Type: variable
- Title: Said
- Intent: Hold what the row's script last said.
- Description: A session text variable the script sets when it ends.

### cas.pages.showcase.runs.drop.press

- Type: control
- Title: Start a slow job (drop)
- Intent: Start a three-second job whose script has on_retrigger drop.
- Description: A button: start a three-second job whose script has on_retrigger drop.

### cas.pages.showcase.runs.drop.script

- Type: script
- Title: Start a slow job (drop)
- Intent: Run a three-second job (drop).
- Description: Starts on Start a slow job (drop), waits three seconds, adds one to the finished count and says so. A press during a run follows on_retrigger drop.

### cas.pages.showcase.runs.drop.script.count

- Type: step
- Title: Count the job
- Intent: Count the job.
- Description: Sets the finished count one up.

### cas.pages.showcase.runs.drop.script.end

- Type: step
- Title: End the run
- Intent: End the run.
- Description: Returns, in the Run behaviour showcase.

### cas.pages.showcase.runs.drop.script.hold

- Type: step
- Title: Wait three seconds
- Intent: Wait three seconds.
- Description: A wait for a duration: a live run waits here until the app's clock reaches it.

### cas.pages.showcase.runs.drop.script.message

- Type: rule
- Title: What it says
- Intent: Say the job finished.
- Description: The constant "The job finished; presses during it were dropped.".

### cas.pages.showcase.runs.drop.script.one

- Type: rule
- Title: One
- Intent: Give one for the row.
- Description: The constant "1", in the Run behaviour showcase.

### cas.pages.showcase.runs.drop.script.plus

- Type: rule
- Title: One more
- Intent: Add one to the count.
- Description: The finished count plus one.

### cas.pages.showcase.runs.drop.script.pressed

- Type: step
- Title: Start on Start a slow job (drop)
- Intent: Start on Start a slow job (drop).
- Description: The button trigger, in the Run behaviour showcase.

### cas.pages.showcase.runs.drop.script.say

- Type: step
- Title: Say it finished
- Intent: Say the job finished.
- Description: Sets what the row says.

### cas.pages.showcase.runs.heavy

- Type: panel
- Title: Over budget
- Intent: Show a run refused over its step budget.
- Description: A row of the Run behaviour panel: show a run refused over its step budget.

### cas.pages.showcase.runs.heavy.line

- Type: program
- Title: What happened
- Intent: Say what the row's script last did.
- Description: A compact program whose status line is the row's said variable.

### cas.pages.showcase.runs.heavy.line.said

- Type: variable
- Title: Said
- Intent: Hold what the row's script last said.
- Description: A session text variable the script sets when it ends.

### cas.pages.showcase.runs.heavy.press

- Type: control
- Title: Count past the budget
- Intent: Run a script that goes over its step budget.
- Description: A button: run a script that goes over its step budget.

### cas.pages.showcase.runs.heavy.script

- Type: script
- Title: Count past the budget
- Intent: Run past a step budget.
- Description: Its own steps fit logic.step_budget 4, which capc checks; the five nodes of the program it reads take it over at run time.

### cas.pages.showcase.runs.heavy.script.end

- Type: step
- Title: End the run
- Intent: End the run.
- Description: Returns, in the Run behaviour showcase.

### cas.pages.showcase.runs.heavy.script.pressed

- Type: step
- Title: Start on Count past the budget
- Intent: Start on Count past the budget.
- Description: The button trigger, in the Run behaviour showcase.

### cas.pages.showcase.runs.heavy.script.say

- Type: step
- Title: Say the last value
- Intent: Say the last value.
- Description: Sets what the row says to the program's fifth value.

### cas.pages.showcase.runs.heavy.script.weigh

- Type: rule
- Title: Read the five values
- Intent: Read the five values.
- Description: A use of the five-value program.

### cas.pages.showcase.runs.heavy.weight

- Type: program
- Title: Five values
- Intent: Work out five values.
- Description: A program of five constants, each an output.

### cas.pages.showcase.runs.heavy.weight.n0

- Type: rule
- Title: Value 1
- Intent: Give value 1.
- Description: The constant Counted 1.

### cas.pages.showcase.runs.heavy.weight.n1

- Type: rule
- Title: Value 2
- Intent: Give value 2.
- Description: The constant Counted 2.

### cas.pages.showcase.runs.heavy.weight.n2

- Type: rule
- Title: Value 3
- Intent: Give value 3.
- Description: The constant Counted 3.

### cas.pages.showcase.runs.heavy.weight.n3

- Type: rule
- Title: Value 4
- Intent: Give value 4.
- Description: The constant Counted 4.

### cas.pages.showcase.runs.heavy.weight.n4

- Type: rule
- Title: Value 5
- Intent: Give value 5.
- Description: The constant Counted 5.

### cas.pages.showcase.runs.long

- Type: panel
- Title: Cancel a run
- Intent: Show cancelling a waiting run.
- Description: A row of the Run behaviour panel: show cancelling a waiting run.

### cas.pages.showcase.runs.long.line

- Type: program
- Title: What happened
- Intent: Say what the row's script last did.
- Description: A compact program whose status line is the row's said variable.

### cas.pages.showcase.runs.long.line.said

- Type: variable
- Title: Said
- Intent: Hold what the row's script last said.
- Description: A session text variable the script sets when it ends.

### cas.pages.showcase.runs.long.press

- Type: control
- Title: Start a long job
- Intent: Start a job you can cancel.
- Description: A button: start a job you can cancel.

### cas.pages.showcase.runs.long.script

- Type: script
- Title: Start a long job
- Intent: Run a long job that can be cancelled.
- Description: Starts on Start a long job: notify that it started (undone by another notice), a twenty-second wait, notify that it finished.

### cas.pages.showcase.runs.long.script.begin

- Type: step
- Title: Say it started
- Intent: Say the long job started.
- Description: notify; undone by Say it was undone.

### cas.pages.showcase.runs.long.script.done

- Type: rule
- Title: What it says
- Intent: Say the long job finished.
- Description: The constant "The long job finished.".

### cas.pages.showcase.runs.long.script.end

- Type: step
- Title: End the run
- Intent: End the run.
- Description: Returns, in the Run behaviour showcase.

### cas.pages.showcase.runs.long.script.finish

- Type: step
- Title: Say it finished
- Intent: Say the long job finished.
- Description: notify, in the Run behaviour showcase.

### cas.pages.showcase.runs.long.script.finished

- Type: rule
- Title: Finished
- Intent: Give the finish notice's words.
- Description: The constant "cas.alert.runs.finished".

### cas.pages.showcase.runs.long.script.hold

- Type: step
- Title: Wait twenty seconds
- Intent: Wait twenty seconds.
- Description: A wait for a duration; cancelled here, the run ends cancelled.

### cas.pages.showcase.runs.long.script.me

- Type: rule
- Title: the owner
- Intent: Give the person the notices are for.
- Description: The constant "owner".

### cas.pages.showcase.runs.long.script.pressed

- Type: step
- Title: Start on Start a long job
- Intent: Start on Start a long job.
- Description: The button trigger, in the Run behaviour showcase.

### cas.pages.showcase.runs.long.script.say

- Type: step
- Title: Say it finished
- Intent: Say the long job finished.
- Description: Sets what the row says.

### cas.pages.showcase.runs.long.script.started

- Type: rule
- Title: Started
- Intent: Give the start notice's words.
- Description: The constant "cas.alert.runs.started".

### cas.pages.showcase.runs.long.script.undo

- Type: step
- Title: Say it was undone
- Intent: Say the start was undone.
- Description: notify: the undo of Say it started.

### cas.pages.showcase.runs.long.script.undone

- Type: rule
- Title: Undone
- Intent: Give the undo notice's words.
- Description: The constant "cas.alert.runs.undone".

### cas.pages.showcase.runs.queue

- Type: panel
- Title: Queue
- Intent: Show on_retrigger queue on a slow job.
- Description: A row of the Run behaviour panel: show on_retrigger queue on a slow job.

### cas.pages.showcase.runs.queue.line

- Type: program
- Title: What happened
- Intent: Say what the row's script last did.
- Description: A compact program whose status line is the row's said variable and whose count badge is its finished runs.

### cas.pages.showcase.runs.queue.line.badge

- Type: rule
- Title: Finished as a whole number
- Intent: Give the count as a whole number.
- Description: Converts the finished count to the badge's whole number.

### cas.pages.showcase.runs.queue.line.done

- Type: variable
- Title: Finished
- Intent: Count the runs that finished.
- Description: A session count the script adds one to as each run ends.

### cas.pages.showcase.runs.queue.line.said

- Type: variable
- Title: Said
- Intent: Hold what the row's script last said.
- Description: A session text variable the script sets when it ends.

### cas.pages.showcase.runs.queue.press

- Type: control
- Title: Start a slow job (queue)
- Intent: Start a three-second job whose script has on_retrigger queue.
- Description: A button: start a three-second job whose script has on_retrigger queue.

### cas.pages.showcase.runs.queue.script

- Type: script
- Title: Start a slow job (queue)
- Intent: Run a three-second job (queue).
- Description: Starts on Start a slow job (queue), waits three seconds, adds one to the finished count and says so. A press during a run follows on_retrigger queue.

### cas.pages.showcase.runs.queue.script.count

- Type: step
- Title: Count the job
- Intent: Count the job.
- Description: Sets the finished count one up.

### cas.pages.showcase.runs.queue.script.end

- Type: step
- Title: End the run
- Intent: End the run.
- Description: Returns, in the Run behaviour showcase.

### cas.pages.showcase.runs.queue.script.hold

- Type: step
- Title: Wait three seconds
- Intent: Wait three seconds.
- Description: A wait for a duration: a live run waits here until the app's clock reaches it.

### cas.pages.showcase.runs.queue.script.message

- Type: rule
- Title: What it says
- Intent: Say the job finished.
- Description: The constant "A queued job finished.".

### cas.pages.showcase.runs.queue.script.one

- Type: rule
- Title: One
- Intent: Give one for the row.
- Description: The constant "1", in the Run behaviour showcase.

### cas.pages.showcase.runs.queue.script.plus

- Type: rule
- Title: One more
- Intent: Add one to the count.
- Description: The finished count plus one.

### cas.pages.showcase.runs.queue.script.pressed

- Type: step
- Title: Start on Start a slow job (queue)
- Intent: Start on Start a slow job (queue).
- Description: The button trigger, in the Run behaviour showcase.

### cas.pages.showcase.runs.queue.script.say

- Type: step
- Title: Say it finished
- Intent: Say the job finished.
- Description: Sets what the row says.

### cas.pages.showcase.runs.text

- Type: text
- Title: Press a button and watch the line under it. A run that waits shows where; you can cancel it there. A press during a run is queued or dropped, as its script says.
- Intent: Say what the Run behaviour rows do.
- Description: The body of the Run behaviour panel.

### cas.pages.showcase.signals

- Type: program
- Title: Its signals
- Intent: Show the signals this capsule has switched on, as they flip.
- Description: A program drawn compact with every signal switched on; a script for each signal stores the signals each flip reports for it, and its status line gives them.

### cas.pages.showcase.signals.fallback

- Type: rule
- Title: Ready
- Intent: Give a status for while none is stored.
- Description: The ready status, read only while no signal has flipped.

### cas.pages.showcase.signals.field

- Type: rule
- Title: Its status
- Intent: Read the status from the stored signals.
- Description: Reads the status field, which is absent until the first flip is stored.

### cas.pages.showcase.signals.flips

- Type: script
- Title: When a signal flips
- Intent: Store the signals each signal event reports for this capsule.
- Description: Starts on signal.changed, signal.moved, signal.visible, signal.focused and signal.status; when the event is about this capsule, sets the signals variable to the reported signals, and after signal.focused takes the retokenise effect for the capsule.

### cas.pages.showcase.signals.flips.changed

- Type: step
- Title: Changed
- Intent: Start on signal.changed.
- Description: The signal.changed trigger, with the event's payload on its ports.

### cas.pages.showcase.signals.flips.changed.keep

- Type: step
- Title: Keep the signals
- Intent: Store the reported signals.
- Description: Sets the signals variable to the signals the event reports.

### cas.pages.showcase.signals.flips.changed.mine

- Type: step
- Title: If about it
- Intent: Go on only for this capsule.
- Description: Takes then when the event is about this capsule, else otherwise.

### cas.pages.showcase.signals.flips.changed.same

- Type: rule
- Title: About it
- Intent: Check the event is about this capsule.
- Description: True when the event's capsule is this one.

### cas.pages.showcase.signals.flips.end

- Type: step
- Title: Done
- Intent: End the run.
- Description: Ends the run once the signals are stored, or at once for an event about another capsule.

### cas.pages.showcase.signals.flips.focused

- Type: step
- Title: Focused
- Intent: Start on signal.focused.
- Description: The signal.focused trigger, with the event's payload on its ports.

### cas.pages.showcase.signals.flips.focused.keep

- Type: step
- Title: Keep the signals
- Intent: Store the reported signals.
- Description: Sets the signals variable to the signals the event reports.

### cas.pages.showcase.signals.flips.focused.mine

- Type: step
- Title: If about it
- Intent: Go on only for this capsule.
- Description: Takes then when the event is about this capsule, else otherwise.

### cas.pages.showcase.signals.flips.focused.same

- Type: rule
- Title: About it
- Intent: Check the event is about this capsule.
- Description: True when the event's capsule is this one.

### cas.pages.showcase.signals.flips.me

- Type: rule
- Title: This capsule
- Intent: Name this capsule.
- Description: The signals program, as a capsule reference.

### cas.pages.showcase.signals.flips.moved

- Type: step
- Title: Moved
- Intent: Start on signal.moved.
- Description: The signal.moved trigger, with the event's payload on its ports.

### cas.pages.showcase.signals.flips.moved.keep

- Type: step
- Title: Keep the signals
- Intent: Store the reported signals.
- Description: Sets the signals variable to the signals the event reports.

### cas.pages.showcase.signals.flips.moved.mine

- Type: step
- Title: If about it
- Intent: Go on only for this capsule.
- Description: Takes then when the event is about this capsule, else otherwise.

### cas.pages.showcase.signals.flips.moved.same

- Type: rule
- Title: About it
- Intent: Check the event is about this capsule.
- Description: True when the event's capsule is this one.

### cas.pages.showcase.signals.flips.retoken

- Type: step
- Title: Work out its token
- Intent: Retokenise this capsule.
- Description: Takes the retokenise effect for the capsule the signal.focused event is about.

### cas.pages.showcase.signals.flips.status

- Type: step
- Title: Status
- Intent: Start on signal.status.
- Description: The signal.status trigger, with the event's payload on its ports.

### cas.pages.showcase.signals.flips.status.keep

- Type: step
- Title: Keep the signals
- Intent: Store the reported signals.
- Description: Sets the signals variable to the signals the event reports.

### cas.pages.showcase.signals.flips.status.mine

- Type: step
- Title: If about it
- Intent: Go on only for this capsule.
- Description: Takes then when the event is about this capsule, else otherwise.

### cas.pages.showcase.signals.flips.status.same

- Type: rule
- Title: About it
- Intent: Check the event is about this capsule.
- Description: True when the event's capsule is this one.

### cas.pages.showcase.signals.flips.visible

- Type: step
- Title: Visible
- Intent: Start on signal.visible.
- Description: The signal.visible trigger, with the event's payload on its ports.

### cas.pages.showcase.signals.flips.visible.keep

- Type: step
- Title: Keep the signals
- Intent: Store the reported signals.
- Description: Sets the signals variable to the signals the event reports.

### cas.pages.showcase.signals.flips.visible.mine

- Type: step
- Title: If about it
- Intent: Go on only for this capsule.
- Description: Takes then when the event is about this capsule, else otherwise.

### cas.pages.showcase.signals.flips.visible.same

- Type: rule
- Title: About it
- Intent: Check the event is about this capsule.
- Description: True when the event's capsule is this one.

### cas.pages.showcase.signals.line

- Type: rule
- Title: Signals line
- Intent: Write the stored signals into a line.
- Description: Formats each stored signal into the status line.

### cas.pages.showcase.signals.present

- Type: rule
- Title: Any flip yet
- Intent: Tell whether a signal has flipped yet.
- Description: True once the stored signals have a status, so once a signal has flipped.

### cas.pages.showcase.signals.seen

- Type: variable
- Title: Signals
- Intent: Hold the signals the last flip reported.
- Description: The signals object from the last signal event about this capsule; empty until one flips.

### cas.pages.showcase.signals.status

- Type: rule
- Title: Status
- Intent: Choose the status line.
- Description: Gives the signals line once a signal has flipped, otherwise the waiting line.

### cas.pages.showcase.signals.waiting

- Type: rule
- Title: Waiting line
- Intent: Give the line shown until a signal flips.
- Description: The waiting line; its template names no signal.

### cas.pages.showcase.toolbar

- Type: control
- Title: Toolbar, a row
- Intent: Show the toolbar form.
- Description: A control drawn in the toolbar form: its parts laid out as one row.

### cas.pages.showcase.trace

- Type: panel
- Title: Trace
- Intent: Show the trace of a script run that fails.
- Description: A panel with one button whose script logs a note, checks the stock and fails; the failure shows with its trace.

### cas.pages.showcase.trace.order

- Type: control
- Title: Order more
- Intent: Run the traced script.
- Description: A button whose press runs the stock-check script.

### cas.pages.showcase.trace.run

- Type: script
- Title: Order more
- Intent: Check the stock before ordering, and fail with a reason when there is none.
- Description: Starts on Order more; logs a note to its trace, compares the stock with zero and, with none left, fails with refused.

### cas.pages.showcase.trace.run.end

- Type: step
- Title: End
- Intent: End the run.
- Description: Returns once there is stock to order.

### cas.pages.showcase.trace.run.enough

- Type: step
- Title: Enough?
- Intent: Branch on whether any are left.
- Description: A boolean branch on Any left.

### cas.pages.showcase.trace.run.has

- Type: rule
- Title: Any left
- Intent: Compare the stock with zero.
- Description: True when the stock left is more than zero.

### cas.pages.showcase.trace.run.none

- Type: rule
- Title: Zero
- Intent: Give zero.
- Description: A constant zero to compare the stock with.

### cas.pages.showcase.trace.run.note

- Type: step
- Title: Note
- Intent: Log that the stock is being checked.
- Description: An info log step: it writes only to the trace.

### cas.pages.showcase.trace.run.pressed

- Type: step
- Title: Order more pressed
- Intent: Start on Order more.
- Description: The button trigger for Order more.

### cas.pages.showcase.trace.run.refuse

- Type: step
- Title: Refuse
- Intent: Fail when there is no stock.
- Description: A fail step with code refused.

### cas.pages.showcase.trace.run.stock

- Type: rule
- Title: Stock left
- Intent: Give the stock left.
- Description: A constant stock of zero.

### cas.pages.showcase.trace.text

- Type: text
- Title: Press Order more to run a script that checks the stock first. It fails, and Show trace lists each step it took, with the time it took each, the note it logged and the values it read and gave.
- Intent: Say what the Trace button does.
- Description: The body of the Trace panel.

### cas.pages.showcase.transient

- Type: panel
- Title: Goes for good when closed
- Intent: Show a transient capsule, removed for good when it is closed.
- Description: A panel whose own lifecycle.transient is true, so once Hide closes it, it is gone: the Map doesn't list it and a reload doesn't bring it back. Only changing the person's own Shown value brings it back: History's Undo of the Hide, a reset from the command line, or a saved layout.

### cas.pages.showcase.transient.text

- Type: text
- Title: Hide this capsule from its menu: it goes for good.
- Intent: Give the transient panel a line of content.
- Description: The body of the transient panel.

### cas.pages.showcase.unremovable

- Type: panel
- Title: Can't be removed
- Intent: Show a capsule that can't be removed.
- Description: A panel whose own lifecycle.removable is false, so its menu's Hide is disabled with the reason that it can't be removed.

### cas.pages.showcase.unremovable.text

- Type: text
- Title: This capsule can't be removed: its menu's Hide is disabled.
- Intent: Give the unremovable panel a line of content.
- Description: The body of the unremovable panel.

### cas.pages.showcase.where

- Type: program
- Title: Where it is
- Intent: Show the box layout.box reports for this capsule, as fractions of the screen, and where the capsule it names is.
- Description: A program drawn compact with spatial awareness on; its script stores the box, the fraction of the screen and the relation to the capsule its beside field names (Kept between visits) from each layout.box event about it, and its status line gives all three.

### cas.pages.showcase.where.across

- Type: rule
- Title: Across
- Intent: Read the fraction’s x.
- Description: The x of the stored fraction of the screen.

### cas.pages.showcase.where.across_rounded

- Type: rule
- Title: Across, rounded
- Intent: Round the fraction’s x.
- Description: The x of the stored fraction, rounded half to even to 0.01.

### cas.pages.showcase.where.at

- Type: rule
- Title: Box line
- Intent: Put the box into a line.
- Description: Formats the stored box: its top left corner and its width and height, in px.

### cas.pages.showcase.where.beside

- Type: variable
- Title: Beside it
- Intent: Hold where the named capsule sits against this one.
- Description: The relation the last layout.box event reported for the capsule this one names (its beside field); all false and zero until the first one.

### cas.pages.showcase.where.beside_line

- Type: rule
- Title: Beside line
- Intent: Put the relation into a line.
- Description: Formats the stored relation: whether the named capsule is above, left of, inside or overlapping this one, and the gap between them in px.

### cas.pages.showcase.where.box

- Type: variable
- Title: Box
- Intent: Hold the box last reported for the capsule.
- Description: The box the last layout.box event reported for the capsule, in px; zero until the first one.

### cas.pages.showcase.where.down

- Type: rule
- Title: Down
- Intent: Read the fraction’s y.
- Description: The y of the stored fraction of the screen.

### cas.pages.showcase.where.down_rounded

- Type: rule
- Title: Down, rounded
- Intent: Round the fraction’s y.
- Description: The y of the stored fraction, rounded half to even to 0.01.

### cas.pages.showcase.where.fraction

- Type: variable
- Title: Share of the screen
- Intent: Hold the box last reported for the capsule, as fractions of the screen.
- Description: The fraction the last layout.box event reported: the box divided by the window's width and height; zero until the first one.

### cas.pages.showcase.where.high

- Type: rule
- Title: High
- Intent: Read the fraction’s height.
- Description: The height of the stored fraction of the screen.

### cas.pages.showcase.where.high_rounded

- Type: rule
- Title: High, rounded
- Intent: Round the fraction’s height.
- Description: The height of the stored fraction, rounded half to even to 0.01.

### cas.pages.showcase.where.moved

- Type: script
- Title: When it moves
- Intent: Store what layout.box reports for this capsule.
- Description: Starts on layout.box; when the event is about this capsule, sets the box and fraction variables to the reported ones, and the beside variable to the relation about the capsule its beside field names.

### cas.pages.showcase.where.moved.each

- Type: step
- Title: Each neighbour
- Intent: Look at each reported relation.
- Description: Runs its body once for each of the event's relations.

### cas.pages.showcase.where.moved.end

- Type: step
- Title: Done
- Intent: End the run.
- Description: Ends the run once everything is stored, or at once for an event about another capsule.

### cas.pages.showcase.where.moved.found

- Type: step
- Title: If it is
- Intent: Go on only for the named capsule.
- Description: Branches on whether the relation is about the named capsule.

### cas.pages.showcase.where.moved.is

- Type: rule
- Title: Is it the one
- Intent: Check the relation is about the named capsule.
- Description: True when the relation's capsule is the one named.

### cas.pages.showcase.where.moved.keep

- Type: step
- Title: Keep the box
- Intent: Store the reported box.
- Description: Sets the box variable to the event's box.

### cas.pages.showcase.where.moved.me

- Type: rule
- Title: This capsule
- Intent: Name this capsule.
- Description: The capsule's own id, to compare with the event's.

### cas.pages.showcase.where.moved.mine

- Type: step
- Title: If about it
- Intent: Go on only for this capsule.
- Description: Branches on whether the event is about this capsule.

### cas.pages.showcase.where.moved.name

- Type: rule
- Title: Its name
- Intent: Read the relation’s capsule.
- Description: The capsule the relation is about.

### cas.pages.showcase.where.moved.near

- Type: step
- Title: Keep the relation
- Intent: Store the relation.
- Description: Sets the beside variable to the relation about the named capsule.

### cas.pages.showcase.where.moved.same

- Type: rule
- Title: About it
- Intent: Check the event is about this capsule.
- Description: True when the event's capsule is this one.

### cas.pages.showcase.where.moved.share

- Type: step
- Title: Keep the share
- Intent: Store the reported fraction.
- Description: Sets the fraction variable to the event's fraction.

### cas.pages.showcase.where.moved.start

- Type: step
- Title: Moved
- Intent: Start on layout.box.
- Description: The layout.box trigger, with the event's payload on its ports.

### cas.pages.showcase.where.moved.wanted

- Type: rule
- Title: The one it names
- Intent: Read the capsule this one names.
- Description: The where-it-is capsule's beside field: Kept between visits.

### cas.pages.showcase.where.parts

- Type: rule
- Title: Parts
- Intent: Gather the lines.
- Description: The box line, the share line and the beside line, for the status line.

### cas.pages.showcase.where.share

- Type: rule
- Title: Rounded share
- Intent: Make the rounded fraction.
- Description: The stored fraction with each value rounded to two places.

### cas.pages.showcase.where.share_line

- Type: rule
- Title: Share line
- Intent: Put the fraction into a line.
- Description: Formats the rounded fraction: how far across and down the screen its top left corner is, and its width and height.

### cas.pages.showcase.where.status

- Type: rule
- Title: Status
- Intent: Put the three lines into the status line.
- Description: Joins the box line, the share line and the beside line into the program's status line.

### cas.pages.showcase.where.wide

- Type: rule
- Title: Wide
- Intent: Read the fraction’s width.
- Description: The width of the stored fraction of the screen.

### cas.pages.showcase.where.wide_rounded

- Type: rule
- Title: Wide, rounded
- Intent: Round the fraction’s width.
- Description: The width of the stored fraction, rounded half to even to 0.01.

### cas.pages.spending

- Type: page
- Title: Expenses
- Intent: Import expenses from a CSV file and export them to one.
- Description: An expenses list built from capsules: a button asks you to pick a CSV file, its rows are previewed with those that don't fit listed and why, Import keeps them for your profile, and Export writes them to a file you choose once you approve a preview.

### cas.pages.spending.files_script

- Type: script
- Title: Open and export files
- Intent: Open a statement and export the expenses.
- Description: Starts on Choose a CSV file, asking you to pick one; on the file you picked, reads its rows into the preview with those that don't fit listed, or, when the file is refused whole, says why and clears the preview; on Import ready rows, puts the preview into the expenses by reference; on Export to CSV, writes the expenses as CSV and asks to save them, which waits for your approval; on Choose a folder, asks you to grant a folder to the page and keeps its files as listed; on a file picked in that folder, reads it into the preview as a picked file; and on Save expenses to folder, asks to save the expenses CSV into that folder, which waits for your approval.

### cas.pages.spending.files_script.choose

- Type: step
- Title: Choose pressed
- Intent: Start on Choose a CSV file.
- Description: The button trigger of Choose a CSV file.

### cas.pages.spending.files_script.choose_end

- Type: step
- Title: Asked
- Intent: End the run.
- Description: Returns once the file picker is asked for.

### cas.pages.spending.files_script.choose_folder

- Type: step
- Title: Choose a folder pressed
- Intent: Start on Choose a folder.
- Description: The button trigger of Choose a folder.

### cas.pages.spending.files_script.choose_folder_end

- Type: step
- Title: Folder asked
- Intent: End once asked.
- Description: Ends the run once the folder picker is asked for.

### cas.pages.spending.files_script.clear_preview

- Type: step
- Title: Clear the preview
- Intent: Clear the preview.
- Description: Sets the preview to nothing.

### cas.pages.spending.files_script.clear_problem

- Type: step
- Title: Clear why it was not read
- Intent: Say nothing is wrong with the file.
- Description: Clears why the file was not read, once its rows are previewed.

### cas.pages.spending.files_script.csv

- Type: rule
- Title: CSV files
- Intent: Offer CSV files.
- Description: The accept list for the file picker: CSV only.

### cas.pages.spending.files_script.drop_preview

- Type: step
- Title: Clear the preview
- Intent: Clear the preview of a file not read.
- Description: Clears the rows ready to import, so none from an earlier file stay beside this one.

### cas.pages.spending.files_script.drop_refused

- Type: step
- Title: Clear the rows not imported
- Intent: Clear the rows not imported.
- Description: Clears the rows not imported, so none from an earlier file stay beside this one.

### cas.pages.spending.files_script.drop_rows

- Type: step
- Title: Count no rows
- Intent: Count no rows read.
- Description: Sets the rows read to 0 for a file that could not be read.

### cas.pages.spending.files_script.export

- Type: step
- Title: Export pressed
- Intent: Start on Export to CSV.
- Description: The button trigger of Export to CSV.

### cas.pages.spending.files_script.export_end

- Type: step
- Title: Asked to save
- Intent: End the run.
- Description: Returns once the save waits for your approval.

### cas.pages.spending.files_script.folder

- Type: rule
- Title: This folder
- Intent: Name the folder's group capsule.
- Description: The group capsule every folder effect names: the folder granted to it is the only one this script reaches.

### cas.pages.spending.files_script.import

- Type: step
- Title: Import pressed
- Intent: Start on Import ready rows.
- Description: The button trigger of Import ready rows.

### cas.pages.spending.files_script.import_end

- Type: step
- Title: Imported
- Intent: End the run.
- Description: Returns once the preview is kept and cleared.

### cas.pages.spending.files_script.keep_folder_files

- Type: step
- Title: Keep the files
- Intent: Keep the folder's files.
- Description: Sets the files in the folder to those listed.

### cas.pages.spending.files_script.keep_folder_name

- Type: step
- Title: Keep the folder name
- Intent: Keep the folder's name.
- Description: Sets the folder granted to its name.

### cas.pages.spending.files_script.keep_items

- Type: step
- Title: Keep the expenses
- Intent: Keep the expenses.
- Description: Sets the expenses to the merged list.

### cas.pages.spending.files_script.keep_name

- Type: step
- Title: Keep the name
- Intent: Keep the file's name.
- Description: Sets the file opened to its name.

### cas.pages.spending.files_script.keep_preview

- Type: step
- Title: Keep the preview
- Intent: Keep the rows ready to import.
- Description: Sets the preview to the rows that fit.

### cas.pages.spending.files_script.keep_problem

- Type: step
- Title: Keep why it was not read
- Intent: Keep why the file was not read.
- Description: Sets why the file was not read to the reason the preview couldn't be kept: csv_read refused the file whole.

### cas.pages.spending.files_script.keep_refused

- Type: step
- Title: Keep the rows not imported
- Intent: Keep the rows that don't fit.
- Description: Sets the refused rows to those that don't fit, with why.

### cas.pages.spending.files_script.keep_rows

- Type: step
- Title: Keep the row count
- Intent: Keep the row count.
- Description: Sets the rows read to the file's row count.

### cas.pages.spending.files_script.list

- Type: step
- Title: List the folder
- Intent: List the folder again.
- Description: list_folder: the app lists the granted folder's files again and raises folder.listed.

### cas.pages.spending.files_script.listed

- Type: step
- Title: Folder listed
- Intent: Start on a folder listed.
- Description: A folder.listed trigger carrying the folder's name and its files, heard only from this page's folder.

### cas.pages.spending.files_script.listed_end

- Type: step
- Title: Listed
- Intent: End once listed.
- Description: Ends the run once the folder's files are kept.

### cas.pages.spending.files_script.me

- Type: rule
- Title: This script
- Intent: Name this script.
- Description: The capsule open_file names, which file.opened names back.

### cas.pages.spending.files_script.merged

- Type: rule
- Title: Expenses with the preview
- Intent: Put the preview into the expenses.
- Description: A reduce over the preview, starting from the expenses, putting each row in by reference, so importing a statement twice adds nothing twice.

### cas.pages.spending.files_script.name

- Type: rule
- Title: Export file name
- Intent: Name the exported file.
- Description: The file name the save offers: expenses.csv.

### cas.pages.spending.files_script.name_of

- Type: rule
- Title: File name
- Intent: Read the file's name.
- Description: The name field of the picked file's handle.

### cas.pages.spending.files_script.no_problem

- Type: rule
- Title: No reason
- Intent: No reason.
- Description: An empty reason: nothing is wrong with the file.

### cas.pages.spending.files_script.no_refused

- Type: rule
- Title: No rows not imported
- Intent: No rows not imported.
- Description: An empty list of rows not imported.

### cas.pages.spending.files_script.no_rows

- Type: rule
- Title: No rows
- Intent: Count no rows read.
- Description: A row count of 0, for a file whose rows could not be read.

### cas.pages.spending.files_script.none

- Type: rule
- Title: Nothing
- Intent: Give an empty list.
- Description: An empty list of expenses, which clears the preview.

### cas.pages.spending.files_script.open

- Type: step
- Title: Ask for a file
- Intent: Ask the person to pick a CSV file.
- Description: open_file: the app shows the file picker and reads only the file picked.

### cas.pages.spending.files_script.open_folder

- Type: step
- Title: Ask for a folder
- Intent: Ask the person to pick a folder.
- Description: open_folder: the app shows the folder picker, grants only the folder picked to the group capsule, and lists its files.

### cas.pages.spending.files_script.opened

- Type: step
- Title: File picked
- Intent: Start on a file picked.
- Description: A file.opened trigger carrying the picked file's handle, heard only from this script's own open_file.

### cas.pages.spending.files_script.opened_end

- Type: step
- Title: Previewed
- Intent: End the run.
- Description: Returns once the file is previewed.

### cas.pages.spending.files_script.pick

- Type: step
- Title: File picked in the folder
- Intent: Start on a file picked in the folder.
- Description: A table.row_selected trigger on the folder's table, whose key is the file's name.

### cas.pages.spending.files_script.pick_end

- Type: step
- Title: Asked to read
- Intent: End once asked.
- Description: Ends the run once the file is asked for; its rows come with file.opened.

### cas.pages.spending.files_script.read

- Type: rule
- Title: Read the rows
- Intent: Read the file's rows.
- Description: csv_read: the picked file's content parsed as CSV into expense records, dates written dd/mm/yyyy and amounts that may carry £ and commas, with each row that doesn't fit and why.

### cas.pages.spending.files_script.read_file

- Type: step
- Title: Read the file
- Intent: Read the picked file from the folder.
- Description: read_folder_file: the app reads the named file directly in the granted folder, keeps its content by hash and raises file.opened for this script.

### cas.pages.spending.files_script.refresh

- Type: step
- Title: List again pressed
- Intent: Start on List files again.
- Description: The button trigger of List files again.

### cas.pages.spending.files_script.refresh_end

- Type: step
- Title: Asked to list
- Intent: End once asked.
- Description: Ends the run once the listing is asked for.

### cas.pages.spending.files_script.refused_end

- Type: step
- Title: Not read
- Intent: End once the reason is shown.
- Description: Ends the run once why the file could not be read is shown.

### cas.pages.spending.files_script.save

- Type: step
- Title: Ask to save
- Intent: Ask to save the expenses.
- Description: save_file: the save waits as a request until you approve its preview and choose where it goes.

### cas.pages.spending.files_script.save_folder

- Type: step
- Title: Ask to save into the folder
- Intent: Ask to save the expenses into the folder.
- Description: save_to_folder: the save waits as a request until you approve its preview, which says where it goes and whether it replaces a file there.

### cas.pages.spending.files_script.save_here

- Type: step
- Title: Save to folder pressed
- Intent: Start on Save expenses to folder.
- Description: The button trigger of Save expenses to folder.

### cas.pages.spending.files_script.save_here_end

- Type: step
- Title: Asked to save
- Intent: End once asked.
- Description: Ends the run once the save waits for your approval.

### cas.pages.spending.files_script.write

- Type: rule
- Title: Write the CSV
- Intent: Write the expenses as CSV.
- Description: csv_write: the expenses as CSV content, a header row then one row each, in the table's column order with dates written dd/mm/yyyy, so the file imports again; with a handle to it.

### cas.pages.spending.folder

- Type: group
- Title: Folder
- Intent: Be the folder you grant.
- Description: The group capsule a folder you pick is granted to: its status line, the buttons that choose it, list it again and save into it, and the table of its files. The page reaches only this folder, and only while it is open.

### cas.pages.spending.folder.actions

- Type: panel
- Title: Folder actions
- Intent: Hold the folder's buttons.
- Description: A panel of the three buttons that choose the folder, list it again and save into it.

### cas.pages.spending.folder.actions.choose

- Type: control
- Title: Choose a folder
- Intent: Grant a folder.
- Description: A button whose press asks you to pick a folder; only the folder you pick is granted, and only to this page while it is open.

### cas.pages.spending.folder.actions.refresh

- Type: control
- Title: List files again
- Intent: List the folder again.
- Description: A button whose press lists the files in the granted folder again.

### cas.pages.spending.folder.actions.save

- Type: control
- Title: Save expenses to folder
- Intent: Save into the folder.
- Description: A button whose press asks to save your expenses as expenses.csv in the granted folder; it waits for your approval of a preview.

### cas.pages.spending.folder.files

- Type: table
- Title: Files in the folder
- Intent: List the folder's files.
- Description: A table of the files directly in the granted folder, by name; picking a row reads that file into the preview.

### cas.pages.spending.folder.status

- Type: text
- Title: Folder status
- Intent: Say which folder is granted.
- Description: A text whose body names the folder granted to the page, filled from a session variable.

### cas.pages.spending.folder_files

- Type: variable
- Title: Files in the folder
- Intent: List the folder's files.
- Description: The files directly in the folder granted to the page, each with its name, type and size, as folder.listed gave them; the folder's table shows them.

### cas.pages.spending.folder_name

- Type: variable
- Title: Folder granted
- Intent: Name the folder granted.
- Description: The name of the folder granted to the page, which the folder's status line shows.

### cas.pages.spending.form

- Type: panel
- Title: Import and export
- Intent: Hold the page's buttons.
- Description: A panel of the three buttons that open, import and export.

### cas.pages.spending.form.choose

- Type: control
- Title: Choose a CSV file
- Intent: Pick a CSV file to preview.
- Description: A button whose press asks you to pick a CSV file; only the file you pick is read.

### cas.pages.spending.form.export

- Type: control
- Title: Export to CSV
- Intent: Export the expenses.
- Description: A button whose press asks to save your expenses as a CSV file; it waits for your approval of a preview.

### cas.pages.spending.form.import

- Type: control
- Title: Import ready rows
- Intent: Import the previewed rows.
- Description: A button whose press adds the previewed rows to your expenses by reference.

### cas.pages.spending.how

- Type: text
- Title: How it works
- Intent: Say how to import and export expenses.
- Description: A short note on picking a CSV file, the preview, Import and Export.

### cas.pages.spending.items

- Type: variable
- Title: Expenses
- Intent: Keep the profile's expenses.
- Description: A list of expense records (reference, date, description, amount), kept in the store per profile; Import adds the previewed rows by reference and the table reads them.

### cas.pages.spending.merge

- Type: program
- Title: Add one row
- Intent: Add a row to the expenses by reference.
- Description: Replaces the expense with the row's reference, or adds the row at the end: a reduce over the preview uses it to import every row.

### cas.pages.spending.merge.put

- Type: rule
- Title: Put the row
- Intent: Put the row in by reference.
- Description: records_put keyed by reference: the expense with the row's reference replaced, or the row added at the end.

### cas.pages.spending.not_imported

- Type: table
- Title: Rows not imported
- Intent: Show the rows that don't fit.
- Description: A table of each row of the last CSV file opened that doesn't fit an expense record, with why.

### cas.pages.spending.opened

- Type: variable
- Title: File opened
- Intent: Name the file opened last.
- Description: The name of the last CSV file opened, which the status line shows.

### cas.pages.spending.preview

- Type: variable
- Title: Ready to import
- Intent: Hold the rows ready to import.
- Description: The rows of the last CSV file opened that fit an expense record, until Import keeps them.

### cas.pages.spending.problem

- Type: variable
- Title: Why the file was not read
- Intent: Say why the file was not read.
- Description: Why the last file opened was refused whole (not CSV, empty, or a required column missing), which the status line shows; empty when it was read.

### cas.pages.spending.read

- Type: variable
- Title: Rows read
- Intent: Count the rows read.
- Description: How many data rows the last CSV file opened has, which the status line shows.

### cas.pages.spending.ready

- Type: table
- Title: Ready to import
- Intent: Preview the rows to import.
- Description: A table of the rows of the last CSV file opened that fit an expense record.

### cas.pages.spending.refused

- Type: variable
- Title: Rows not imported
- Intent: Hold the rows that don't fit.
- Description: Each row of the last CSV file opened that doesn't fit an expense record, with its row number and why.

### cas.pages.spending.status

- Type: text
- Title: Last file
- Intent: Say what was opened last.
- Description: A text whose body names the last CSV file opened, how many rows it had and, when it was refused whole, why, each filled from a session variable.

### cas.pages.spending.table

- Type: table
- Title: Your expenses
- Intent: Show the profile's expenses.
- Description: A table of the profile's expenses, kept in the store: date, description, amount and reference.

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

### cas.pages.tally

- Type: page
- Title: Door
- Intent: Count guests in at the door.
- Description: A check-in desk built from capsules: buttons, a switch and a value field act on the tally, inputs add guests, and chips and a summary show the result.

### cas.pages.tally.add

- Type: panel
- Title: Quick add
- Intent: Hold the quick-add inputs.
- Description: A panel of inputs that add guests and set the night's details.

### cas.pages.tally.add.date

- Type: input
- Title: Event date
- Intent: Set the event's date.
- Description: A date input whose Enter sets the event's date.

### cas.pages.tally.add.group

- Type: input
- Title: Group size
- Intent: Check a group in.
- Description: A number input whose Enter adds the group to the count.

### cas.pages.tally.add.guest

- Type: input
- Title: Guest name
- Intent: Check a guest in by name.
- Description: A text input whose Enter checks the guest in and shows their name.

### cas.pages.tally.add.ticket_type

- Type: input
- Title: Ticket
- Intent: Pick the next guest's ticket type.
- Description: A choice input that sends the ticket type picked.

### cas.pages.tally.capacity

- Type: control
- Title: Capacity
- Intent: Set the room's capacity.
- Description: A value field that reads and sets the capacity.

### cas.pages.tally.check_in

- Type: control
- Title: Check one in
- Intent: Check one guest in.
- Description: A button whose press runs the tally script, which adds one to the count.

### cas.pages.tally.desk

- Type: panel
- Title: Check-in
- Intent: Hold the door controls.
- Description: A panel of the door's controls.

### cas.pages.tally.details_script

- Type: script
- Title: Details
- Intent: Keep the night's details.
- Description: Starts on a ticket type picked or a date entered, and sets that detail.

### cas.pages.tally.details_script.dated

- Type: step
- Title: Date set
- Intent: Start on a date.
- Description: The input.date trigger, with the date on its value port.

### cas.pages.tally.details_script.end

- Type: step
- Title: Done
- Intent: End the run.
- Description: Ends the run once the detail is set.

### cas.pages.tally.details_script.picked

- Type: step
- Title: Ticket picked
- Intent: Start on a ticket type.
- Description: The input.choice trigger, with the ticket type on its value port.

### cas.pages.tally.details_script.set_date

- Type: step
- Title: Keep the date
- Intent: Keep the date.
- Description: Sets the event's date to the one entered.

### cas.pages.tally.details_script.set_ticket

- Type: step
- Title: Keep the ticket
- Intent: Keep the ticket type.
- Description: Sets the ticket type to the one picked.

### cas.pages.tally.now

- Type: panel
- Title: At the door
- Intent: Show who came in last.
- Description: A panel of chips that show the night's details.

### cas.pages.tally.now.date_chip

- Type: control
- Title: Event date
- Intent: Show the event date.
- Description: A chip that shows the event's date.

### cas.pages.tally.now.last_chip

- Type: control
- Title: Last in
- Intent: Show the last in.
- Description: A chip that shows the last guest added by name.

### cas.pages.tally.now.ticket_chip

- Type: control
- Title: Ticket
- Intent: Show the ticket.
- Description: A chip that shows the ticket type picked.

### cas.pages.tally.open

- Type: control
- Title: Doors open
- Intent: Open and close the doors.
- Description: A switch that flips whether the doors are open.

### cas.pages.tally.tally_script

- Type: script
- Title: Tally
- Intent: Keep the count.
- Description: Starts on Check one in, Undo one, a guest's name or a group's size, and sets the count (and the last guest's name) to match.

### cas.pages.tally.tally_script.end

- Type: step
- Title: Done
- Intent: End the run.
- Description: Ends the run once the count is set.

### cas.pages.tally.tally_script.floor

- Type: rule
- Title: Not below zero
- Intent: Keep the count at zero or more.
- Description: The count less one, or zero if that is lower.

### cas.pages.tally.tally_script.grouped

- Type: step
- Title: Group sized
- Intent: Start on a group's size.
- Description: The input.number trigger, with the group size on its value port.

### cas.pages.tally.tally_script.minus_one

- Type: rule
- Title: Count less one
- Intent: Take one off the count.
- Description: The count less one, for a guest taken off.

### cas.pages.tally.tally_script.named

- Type: step
- Title: Guest named
- Intent: Start on a guest's name.
- Description: The input.text trigger, with the name typed on its value port.

### cas.pages.tally.tally_script.none

- Type: rule
- Title: None
- Intent: Give the number zero.
- Description: The number zero, the lowest the count goes.

### cas.pages.tally.tally_script.one

- Type: rule
- Title: One
- Intent: Give the number one.
- Description: The number one, the step the count moves by.

### cas.pages.tally.tally_script.plus_group

- Type: rule
- Title: Count plus group
- Intent: Add the group to the count.
- Description: The count plus the group size.

### cas.pages.tally.tally_script.plus_one

- Type: rule
- Title: Count plus one
- Intent: Add one to the count.
- Description: The count plus one, for a guest checked in.

### cas.pages.tally.tally_script.pressed_in

- Type: step
- Title: Check one in pressed
- Intent: Start on Check one in.
- Description: The button trigger for Check one in.

### cas.pages.tally.tally_script.pressed_out

- Type: step
- Title: Undo one pressed
- Intent: Start on Undo one.
- Description: The button trigger for Undo one.

### cas.pages.tally.tally_script.set_group

- Type: step
- Title: Count the group
- Intent: Count the group in.
- Description: Sets the count to include the group.

### cas.pages.tally.tally_script.set_in

- Type: step
- Title: Count one in
- Intent: Set the count one up.
- Description: Sets the count to one more.

### cas.pages.tally.tally_script.set_name

- Type: step
- Title: Keep the name
- Intent: Keep the guest's name.
- Description: Sets the last guest to the name typed.

### cas.pages.tally.tally_script.set_named

- Type: step
- Title: Count the guest
- Intent: Count the named guest in.
- Description: Sets the count to one more for the named guest.

### cas.pages.tally.tally_script.set_out

- Type: step
- Title: Count one out
- Intent: Set the count one down.
- Description: Sets the count to one less, not below zero.

### cas.pages.tally.tonight

- Type: program
- Title: Tonight
- Intent: Sum up the night so far.
- Description: A program drawn compact whose status line gives the guests checked in, the places left and the capacity.

### cas.pages.tally.tonight.capacity

- Type: variable
- Title: Capacity
- Intent: Keep the room's capacity.
- Description: How many guests the room holds, kept on this device.

### cas.pages.tally.tonight.count

- Type: variable
- Title: Checked in
- Intent: Keep how many guests are in.
- Description: How many guests are checked in, kept on this device.

### cas.pages.tally.tonight.date

- Type: variable
- Title: Event date
- Intent: Keep the event's date.
- Description: The date of the event, kept on this device.

### cas.pages.tally.tonight.figures

- Type: rule
- Title: Figures
- Intent: Gather the figures.
- Description: A record of the guests in, the places left and the capacity.

### cas.pages.tally.tonight.last_guest

- Type: variable
- Title: Last in
- Intent: Keep the last guest's name.
- Description: The name of the last guest added by name, kept on this device.

### cas.pages.tally.tonight.left

- Type: rule
- Title: Places left
- Intent: Work out the places left.
- Description: The capacity less the guests checked in.

### cas.pages.tally.tonight.line

- Type: rule
- Title: Summary
- Intent: Write the summary line.
- Description: Formats the figures into the program's status line.

### cas.pages.tally.tonight.open

- Type: variable
- Title: Doors open
- Intent: Keep whether the doors are open.
- Description: Whether the doors are open, kept on this device.

### cas.pages.tally.tonight.ticket

- Type: variable
- Title: Ticket
- Intent: Keep the ticket type picked.
- Description: The ticket type picked for the next guest, kept on this device.

### cas.pages.tally.undo

- Type: control
- Title: Undo one
- Intent: Take one guest off.
- Description: A button whose press runs the tally script, which takes one off the count but not below zero.

### cas.pages.tea

- Type: page
- Title: Brew
- Intent: Time a pot of tea.
- Description: A tea timer built from capsules: a button starts a one-minute steep, a countdown runs down on its own, the page says when to pour, and a breathing count steps while you wait.

### cas.pages.tea.breath

- Type: program
- Title: While you wait
- Intent: Pace a slow breath.
- Description: A program drawn compact whose status line counts 1 to 4 and back, a step each second, from a cycle.

### cas.pages.tea.breath.figures

- Type: rule
- Title: Figures
- Intent: Gather the count.
- Description: The count as the line's one field.

### cas.pages.tea.breath.level

- Type: rule
- Title: Count
- Intent: Step the count.
- Description: A cycle from 1 up to 4 and back down, one step each second.

### cas.pages.tea.breath.line

- Type: rule
- Title: Line
- Intent: Write the line.
- Description: The breathing line with the count in it.

### cas.pages.tea.brew_script

- Type: script
- Title: Tea
- Intent: Time the steep.
- Description: Starts on the steep button, unless the tea is steeping, and starts the one-minute timer; the timer's trigger wakes it when the minute is up, with no input, and it says the tea is ready and counts the pot.

### cas.pages.tea.brew_script.busy

- Type: step
- Title: Already steeping
- Intent: Leave a running steep alone.
- Description: Takes then while the tea steeps, so a second press changes nothing.

### cas.pages.tea.brew_script.done

- Type: step
- Title: Steep done
- Intent: Wake when the minute is up.
- Description: The timer trigger for the steep timer.

### cas.pages.tea.brew_script.end

- Type: step
- Title: End
- Intent: End the run.
- Description: Where every path ends.

### cas.pages.tea.brew_script.ends

- Type: rule
- Title: Ends at
- Intent: Work out the end.
- Description: A minute after the steep starts, the timer's due time.

### cas.pages.tea.brew_script.minute

- Type: rule
- Title: A minute
- Intent: Hold the steep's length.
- Description: One minute, the length of a steep.

### cas.pages.tea.brew_script.no

- Type: rule
- Title: No
- Intent: Hold false for steeping.
- Description: False, for the steeping flag.

### cas.pages.tea.brew_script.now

- Type: rule
- Title: Now
- Intent: Read the start time.
- Description: The run's clock, the time the steep starts.

### cas.pages.tea.brew_script.one

- Type: rule
- Title: One
- Intent: Hold the number one.
- Description: One, for the pots made.

### cas.pages.tea.brew_script.plus_one

- Type: rule
- Title: One more pot
- Intent: Add one pot.
- Description: The pots made plus one.

### cas.pages.tea.brew_script.pressed

- Type: step
- Title: Steep pressed
- Intent: Start on the steep button.
- Description: The button trigger for Steep for a minute.

### cas.pages.tea.brew_script.ready_line

- Type: rule
- Title: Ready line
- Intent: Hold the ready line.
- Description: The line once the tea is ready.

### cas.pages.tea.brew_script.set_pots

- Type: step
- Title: Count the pot
- Intent: Count the pot.
- Description: Sets the pots made one up.

### cas.pages.tea.brew_script.set_ready

- Type: step
- Title: Say it is ready
- Intent: Say it is ready.
- Description: Sets what to do to the ready line.

### cas.pages.tea.brew_script.set_ready_at

- Type: step
- Title: Set ready at
- Intent: Keep the end time.
- Description: Sets ready at to the end time.

### cas.pages.tea.brew_script.set_rested

- Type: step
- Title: Set not steeping
- Intent: Mark it over.
- Description: Sets steeping to false.

### cas.pages.tea.brew_script.set_said

- Type: step
- Title: Say it steeps
- Intent: Say it steeps.
- Description: Sets what to do to the steeping line.

### cas.pages.tea.brew_script.set_steeping

- Type: step
- Title: Set steeping
- Intent: Mark it steeping.
- Description: Sets steeping to true.

### cas.pages.tea.brew_script.start

- Type: step
- Title: Start the timer
- Intent: Start the timer.
- Description: Starts the steep's timer.

### cas.pages.tea.brew_script.steep_line

- Type: rule
- Title: Steeping line
- Intent: Hold the steeping line.
- Description: The line while the tea steeps.

### cas.pages.tea.brew_script.timer

- Type: rule
- Title: Steep timer
- Intent: Time the minute.
- Description: A one-minute timer that wakes the script's timer trigger when it comes due.

### cas.pages.tea.brew_script.utc

- Type: rule
- Title: UTC
- Intent: Name the zone.
- Description: UTC: adding elapsed time needs no zone rules.

### cas.pages.tea.brew_script.yes

- Type: rule
- Title: Yes
- Intent: Hold true for steeping.
- Description: True, for the steeping flag.

### cas.pages.tea.countdown

- Type: text
- Title: Time left
- Intent: Show the time left.
- Description: A text whose body fills in the pot's left output, which counts down each second on its own.

### cas.pages.tea.countdown_words

- Type: text
- Title: Left in the steep
- Intent: Say what the large number is.
- Description: The words beside the countdown: the time shown is what is left in the steep.

### cas.pages.tea.desk

- Type: panel
- Title: Steep
- Intent: Hold the timer controls.
- Description: A panel with the steep button and the pots made.

### cas.pages.tea.pot

- Type: program
- Title: The pot
- Intent: Say what the pot needs.
- Description: A program drawn compact whose status line says what to do with the pot; its left output is the time until the steep ends, from the clock.

### cas.pages.tea.pot.now

- Type: rule
- Title: Now
- Intent: Read the time now.
- Description: The clock, read each second while the pot is drawn.

### cas.pages.tea.pot.pots

- Type: variable
- Title: Pots made
- Intent: Count the pots made.
- Description: How many steeps have run to the end, kept on this device.

### cas.pages.tea.pot.ready_at

- Type: variable
- Title: Ready at
- Intent: Keep when the tea is ready.
- Description: The time the steep ends, set when it starts, kept on this device.

### cas.pages.tea.pot.said

- Type: variable
- Title: What to do
- Intent: Keep what the pot says.
- Description: The pot's line, set when the steep starts and when it ends, kept on this device.

### cas.pages.tea.pot.steeping

- Type: variable
- Title: Steeping
- Intent: Keep whether the tea is steeping.
- Description: True from the start of a steep until its timer fires, kept on this device.

### cas.pages.tea.pot.until

- Type: rule
- Title: Time left
- Intent: Work out the time left.
- Description: The time from now until the steep ends, zero once it has.

### cas.pages.tea.pots_chip

- Type: control
- Title: Pots made
- Intent: Show the pots made.
- Description: A chip that shows the pots made, one more each time the timer fires.

### cas.pages.tea.side

- Type: group
- Title: While it steeps
- Intent: Stack the pot and the breathing count beside the steep.
- Description: A plain group: the pot's state, then the breathing count.

### cas.pages.tea.steep

- Type: control
- Title: Steep for a minute
- Intent: Start the steep.
- Description: A button whose press runs the tea script, which starts the one-minute timer.

### cas.pages.tea.steep_card

- Type: panel
- Title: Steep
- Intent: Hold the countdown and its controls in one large card.
- Description: The steep card: the time left, then Steep for a minute and the pots made.

### cas.pages.tea.time

- Type: group
- Title: Time left
- Intent: Set the time left beside its words.
- Description: A plain group: the large countdown, then the words saying what it counts.

### cas.pages.wholesale

- Type: page
- Title: Wholesale
- Intent: Show the roastery's wholesale orders and revenue in one place.
- Description: The Wholesale page draws a text summary whose figures come from shared variables, a chart of monthly revenue by channel from a program's output, and the month's wholesale orders as a table bound to a shared variable. Selecting an order runs a script that names it in the summary.

### cas.pages.wholesale.awaiting

- Type: variable
- Title: Orders awaiting payment
- Intent: Count the orders waiting for payment.
- Description: The number of this month's orders still waiting for the café's payment, which the summary names.

### cas.pages.wholesale.bags

- Type: variable
- Title: Bags ordered
- Intent: Count the bags of coffee ordered this month.
- Description: The bags of roasted coffee across this month's wholesale orders, which the summary names.

### cas.pages.wholesale.cafes

- Type: variable
- Title: Cafés ordering
- Intent: Count the cafés that have ordered this month.
- Description: The number of different cafés with a wholesale order this month, which the summary names.

### cas.pages.wholesale.channels

- Type: chart
- Title: Revenue by channel (£)
- Intent: Show how each sales channel's revenue moved over the last year.
- Description: A line chart of the monthly revenue program's output: one line each for wholesale, the online shop and the roastery café, November 2025 to October 2026, in pounds.

### cas.pages.wholesale.growth

- Type: variable
- Title: Growth on October
- Intent: Compare this month's orders with October's at the same point.
- Description: How much more this month's wholesale orders are worth than October's were by the same day, as a percentage.

### cas.pages.wholesale.monthly

- Type: program
- Title: Monthly revenue
- Intent: Give the last twelve months of revenue by sales channel.
- Description: A program whose months output is one record per month with the revenue in pounds from wholesale, the online shop and the roastery café. The revenue chart reads it through an output binding.

### cas.pages.wholesale.monthly.figures

- Type: rule
- Title: Revenue figures
- Intent: Hold the monthly revenue figures from the accounts.
- Description: A constant list of twelve monthly records, November 2025 to October 2026, with wholesale, online shop and café revenue in pounds.

### cas.pages.wholesale.on_select

- Type: script
- Title: Focus the selected order
- Intent: Name the order last selected in the orders table.
- Description: Starts when a row of a table is selected and sets the order in focus to the row's key, its order number, so the summary names it.

### cas.pages.wholesale.on_select.end

- Type: step
- Title: Done
- Intent: End the script once the order is in focus.
- Description: Returns once the order in focus is set.

### cas.pages.wholesale.on_select.focus

- Type: step
- Title: Set the order in focus
- Intent: Set the order in focus to the selected order.
- Description: Writes the selected row's key to the shared order-in-focus variable.

### cas.pages.wholesale.on_select.start

- Type: step
- Title: Row selected
- Intent: Start when a row of a table is selected.
- Description: A trigger on the table.row_selected event, whose key output is the selected row's order number.

### cas.pages.wholesale.orders

- Type: variable
- Title: Wholesale orders
- Intent: Hold this month's wholesale orders for the orders table.
- Description: A shared list of order records: number, café, city, date placed, status, bags of coffee, value in pounds and whether it is a priority. The orders table reads it through its rows binding.

### cas.pages.wholesale.probe

- Type: program
- Title: Roaster probe
- Intent: Show the roaster drum's temperature, riding out short gaps in the probe's feed.
- Description: A program drawn compact whose status line gives the roaster drum's temperature from the probe's world variable. A cache keeps the last reading through a gap in the feed for up to 30 seconds, and the line says it is the last reading; once the gap is longer, the line says there is no reading.

### cas.pages.wholesale.probe.args

- Type: rule
- Title: Temperature
- Intent: Gather the temperature for the line.
- Description: A record of the kept reading for the line's text.

### cas.pages.wholesale.probe.fresh

- Type: rule
- Title: Live line
- Intent: Word a live reading.
- Description: Formats a live reading into the status line.

### cas.pages.wholesale.probe.gap

- Type: rule
- Title: Gap in the feed
- Intent: Stand for a missing reading.
- Description: Always unknown, so a missing reading reaches the cache as unknown rather than as the fallback 0.

### cas.pages.wholesale.probe.held

- Type: rule
- Title: Held line
- Intent: Word a kept reading.
- Description: Formats the kept reading into the status line, saying it is the last reading.

### cas.pages.wholesale.probe.kept

- Type: rule
- Title: Last reading
- Intent: Ride out a short gap in the probe's feed.
- Description: Passes the live reading through and remembers it; while the reading is unknown it gives the last one until that is 30 seconds old, then unknown.

### cas.pages.wholesale.probe.line

- Type: rule
- Title: Reading line
- Intent: Pick the line for the reading.
- Description: Gives the live line while a reading is present, else the held line, which is unknown once the kept reading has aged out.

### cas.pages.wholesale.probe.live

- Type: rule
- Title: Live reading
- Intent: Turn a missing reading into unknown.
- Description: Gives the reading while it is present and the unknown gap while it is not.

### cas.pages.wholesale.probe.present

- Type: rule
- Title: Reading present
- Intent: Unwrap the probe's reading.
- Description: Reads the probe's reading and says whether it is there.

### cas.pages.wholesale.probe.reading

- Type: variable
- Title: Probe reading
- Intent: Hold the roaster probe's latest reading.
- Description: A world variable the probe's feed writes: the drum temperature in degrees Celsius, or none when the feed has no reading.

### cas.pages.wholesale.probe.said

- Type: rule
- Title: Status line
- Intent: Fall back to the stale line.
- Description: Gives the reading line when it is known, otherwise the stale line.

### cas.pages.wholesale.probe.stale

- Type: rule
- Title: Stale line
- Intent: Word a missing reading.
- Description: Formats the line that says there is no reading.

### cas.pages.wholesale.probe.window

- Type: rule
- Title: Gap allowed
- Intent: Give the stale line its number.
- Description: A record of the 30 seconds the cache keeps a reading for, which the stale line names.

### cas.pages.wholesale.probe.zero

- Type: rule
- Title: No reading
- Intent: Give optional_read its fallback.
- Description: A constant 0 that optional_read gives when the probe has no reading; the select below never shows it.

### cas.pages.wholesale.revenue

- Type: variable
- Title: Wholesale revenue
- Intent: Total this month's wholesale order value in pounds.
- Description: The value of this month's wholesale orders in pounds, which the summary names.

### cas.pages.wholesale.roasting

- Type: variable
- Title: Orders on the roaster
- Intent: Count the orders being roasted.
- Description: The number of this month's orders being roasted now, which the summary names.

### cas.pages.wholesale.selected

- Type: variable
- Title: Order in focus
- Intent: Hold the order last selected in the orders table.
- Description: The number of the order last selected in the orders table, set by the selection script, which the summary names.

### cas.pages.wholesale.summary

- Type: text
- Title: November so far
- Intent: Sum up this month's wholesale orders in a sentence or two.
- Description: A text whose body names this month's cafés, bags, revenue, growth on October, orders awaiting payment and on the roaster, and the order in focus, each filled from a shared variable.

### cas.pages.wholesale.table

- Type: table
- Title: Orders this month
- Intent: List this month's wholesale orders, priority orders first.
- Description: A table of the shared orders list: order number, café, city, date placed, status, bags and value, newest first, ten to a page, with priority orders pinned to the top. Selecting a row raises table.row_selected.

### cas.pages.wholesale.top

- Type: group
- Title: This month at a glance
- Intent: Put the month's summary beside the revenue chart.
- Description: A plain group of two columns: the summary card and the revenue chart.

### cas.rail

- Type: bar
- Title: Tools
- Intent: Keep the tools every app shares within reach on the right.
- Description: A thin tool rail on the right: Requests first, then notes, activity and reference, each drawn as its icon.

### cas.rail.activity

- Type: panel
- Title: Activity
- Intent: Keep activity within reach of every app.
- Description: Activity in the tool rail, drawn as its icon.

### cas.rail.notes

- Type: panel
- Title: Notes
- Intent: Keep notes within reach of every app.
- Description: Notes in the tool rail, drawn as its icon.

### cas.rail.reference

- Type: panel
- Title: Reference
- Intent: Keep reference within reach of every app.
- Description: Reference in the tool rail, drawn as its icon.

### cas.rail.requests

- Type: requests
- Title: Requests
- Intent: Show what waits for the person in the app that is open.
- Description: Requests as an icon with how many wait; it opens the saves and notices in a panel from the right, and opens by itself when a save arrives.

### cas.shell

- Type: shell
- Title: Workbench
- Intent: Give every app in the store the same side bar and tool rail.
- Description: The shell: the side bar (app switcher, command line, each app's pages, Edit layout and Help) and the tool rail with Requests, drawn in whichever app is open.

### cas.shell.editing

- Type: setting_field
- Title: Editing the layout
- Intent: Say the layout is being edited, with Undo and Done, while the shell's Edit layout switch is on.
- Description: A bar at the foot of the screen, bound to the shell's layout.locked and drawn only while it is off.

### cas.sidebar

- Type: bar
- Title: Side bar
- Intent: Hold what every app shows down its left side.
- Description: The side bar: the app switcher first, then the command line, the open app's own page tabs, and Edit layout and Help at its foot.

### cas.sidebar.foot

- Type: group
- Title: Side bar foot
- Intent: Keep Edit layout, Settings and Help at the foot of the side bar.
- Description: A plain group at the side bar's foot; each app may put its own Settings tab here.

### cas.sidebar.foot.help

- Type: tab
- Title: Help
- Intent: Keep Edit layout, Settings and Help at the foot of the side bar.
- Description: A plain group at the side bar's foot; each app may put its own Settings tab here.

### cas.sidebar.foot.lock

- Type: setting_field
- Title: Edit layout
- Intent: Keep Edit layout, Settings and Help at the foot of the side bar.
- Description: A plain group at the side bar's foot; each app may put its own Settings tab here.

### cas.sidebar.switcher

- Type: launcher
- Title: Switch app
- Intent: Name the app that is open and switch to another.
- Description: The launcher drawn compact: a button naming the open app in its own mark and type, whose menu lists the store's apps and All apps.

### cas.tests.shop.add

- Type: test
- Title: Adding an item
- Intent: Check an item typed with nothing picked is added.
- Description: Milk typed in the Item field runs through the add path: the list is kept, the next id counted and the field cleared.

### cas.tests.showcase.alerts_raise

- Type: test
- Title: Raise an alert
- Intent: Check an Alerts button raises its alert.
- Description: Urgent pressed takes the notify effect, stubbed here, and ends.

### cas.tests.showcase.compact

- Type: test
- Title: Compact program test
- Intent: Check the compact program's status line and count badge.
- Description: The program's two outputs are its rules' constants: the status line reads Two notes are waiting and the badge 2.

### cas.tests.showcase.dry

- Type: test
- Title: Dry test
- Intent: Check the dry program keeps a reading below 30%.
- Description: A reading of 20% is dry.

### cas.tests.showcase.kept

- Type: test
- Title: Kept counts test
- Intent: Check the kept program puts each lifetime's count in its status line.
- Description: Fixed counts for the bottom bar's session, device, person and world variables (1, 2, 3 and 4) give a status line naming each in its place.

### cas.tests.showcase.lists

- Type: test
- Title: Lists showcase test
- Intent: Check the lists showcase's status line gives what its list ops work out.
- Description: The four fixed readings 40, 75, 20 and 75 give their length, different count, total, lowest, highest, dry count and first dry reading.

### cas.tests.showcase.machine

- Type: test
- Title: Machine state test
- Intent: Check the machine showcase's status line shows the machine's state.
- Description: The state program reads the machine's state variable: bound to one active state in each region, its status line reads Machine state: and both dotted paths.

### cas.tests.showcase.numbers

- Type: test
- Title: Numbers showcase test
- Intent: Check the numbers showcase's status line gives what its number ops work out.
- Description: 300 px by 0.5 is 150 px, -12 px is 12 px either way, 17 mod 5 is 2, 17 differs from 5, and the lowest of no readings is unknown.

### cas.tests.showcase.ranges

- Type: test
- Title: Ranges showcase test
- Intent: Check the ranges showcase's status line gives what its range ops work out.
- Description: Comfort 30% to 70% and today 55% to 90% overlap from 55% to 70%, and 85% held to comfort is 70%.

### cas.tests.showcase.records

- Type: test
- Title: Records showcase test
- Intent: Check the records showcase's status line gives what its record and map ops work out.
- Description: Fern at 40% watered to 65%, mint added to the map, the keys joined, and basil's 75% looked up.

### cas.tests.showcase.running

- Type: test
- Title: Running count test
- Intent: Check the running program draws its count from the cycle, starting at 0.
- Description: One test run is one evaluation, so the cycle shows its first level: the count badge turns the cycle's 0 into the program's whole-number count. The cycle's stepping over time is the runtime's own test (cycles_step_their_levels_on_the_recorded_clock).

### cas.tests.showcase.runs.answer

- Type: test
- Title: Run behaviour: answer test
- Intent: Check cas.pages.showcase.runs.ask.answer_script.
- Description: A test of cas.pages.showcase.runs.ask.answer_script on a press of its button.

### cas.tests.showcase.runs.ask

- Type: test
- Title: Run behaviour: ask test
- Intent: Check cas.pages.showcase.runs.ask.script.
- Description: A test of cas.pages.showcase.runs.ask.script on a press of its button.

### cas.tests.showcase.runs.ask_line

- Type: test
- Title: Run behaviour: ask_line test
- Intent: Check cas.pages.showcase.runs.ask.line.
- Description: A test of cas.pages.showcase.runs.ask.line's outputs as it starts.

### cas.tests.showcase.runs.drop

- Type: test
- Title: Run behaviour: drop test
- Intent: Check cas.pages.showcase.runs.drop.script.
- Description: A test of cas.pages.showcase.runs.drop.script on a press of its button.

### cas.tests.showcase.runs.drop_line

- Type: test
- Title: Run behaviour: drop_line test
- Intent: Check cas.pages.showcase.runs.drop.line.
- Description: A test of cas.pages.showcase.runs.drop.line's outputs as it starts.

### cas.tests.showcase.runs.heavy

- Type: test
- Title: Run behaviour: heavy test
- Intent: Check cas.pages.showcase.runs.heavy.script.
- Description: A test of cas.pages.showcase.runs.heavy.script on a press of its button.

### cas.tests.showcase.runs.heavy_line

- Type: test
- Title: Run behaviour: heavy_line test
- Intent: Check cas.pages.showcase.runs.heavy.line.
- Description: A test of cas.pages.showcase.runs.heavy.line's outputs as it starts.

### cas.tests.showcase.runs.long

- Type: test
- Title: Run behaviour: long test
- Intent: Check cas.pages.showcase.runs.long.script.
- Description: A test of cas.pages.showcase.runs.long.script on a press of its button.

### cas.tests.showcase.runs.long_line

- Type: test
- Title: Run behaviour: long_line test
- Intent: Check cas.pages.showcase.runs.long.line.
- Description: A test of cas.pages.showcase.runs.long.line's outputs as it starts.

### cas.tests.showcase.runs.queue

- Type: test
- Title: Run behaviour: queue test
- Intent: Check cas.pages.showcase.runs.queue.script.
- Description: A test of cas.pages.showcase.runs.queue.script on a press of its button.

### cas.tests.showcase.runs.queue_line

- Type: test
- Title: Run behaviour: queue_line test
- Intent: Check cas.pages.showcase.runs.queue.line.
- Description: A test of cas.pages.showcase.runs.queue.line's outputs as it starts.

### cas.tests.showcase.runs.weight

- Type: test
- Title: Run behaviour: weight test
- Intent: Check cas.pages.showcase.runs.heavy.weight.
- Description: A test of cas.pages.showcase.runs.heavy.weight's outputs as it starts.

### cas.tests.showcase.signals

- Type: test
- Title: Its signals test
- Intent: Check the signals program puts the stored signals in its status line.
- Description: Stored signals (changed, not moved, visible, focused, ready) give a status line naming each in its place.

### cas.tests.showcase.signals.focused

- Type: test
- Title: Focus came in test
- Intent: Check the signals script stores the signals and retokenises its capsule.
- Description: A signal.focused event about the signals program goes through the keep and retokenise steps.

### cas.tests.showcase.signals.waiting

- Type: test
- Title: No signal yet test
- Intent: Check the signals program shows the waiting line before any flip.
- Description: No stored signals give the waiting line.

### cas.tests.showcase.trace

- Type: test
- Title: Order more fails
- Intent: Check Order more fails with refused after its note.
- Description: Order more pressed: the note goes on, the branch takes else with no stock, and the run fails with refused.

### cas.tests.showcase.where

- Type: test
- Title: Where it is test
- Intent: Check the where-it-is program puts the box, its share of the screen and where Kept between visits is in its status line.
- Description: A fixed box (12.5, 40, 300 by 48 px), its fraction of a 1440 by 900 window and Kept between visits 16 px above give a status line naming each value in its place, the fractions rounded to two places.

### cas.tests.showcase.where.moved

- Type: test
- Title: Where it moved test
- Intent: Check the script stores the box when the event is about its capsule.
- Description: A layout.box event about the where-it-is capsule, with its home and Kept between visits as relations, runs through the keep steps and stores the box, the fraction and the relation to Kept between visits.

### cas.tests.spending.choose

- Type: test
- Title: Choose a file
- Intent: Check Choose asks for a file.
- Description: Choose a CSV file pressed takes open_file, stubbed here, and ends.

### cas.tests.spending.export

- Type: test
- Title: Export the expenses
- Intent: Check Export asks to save.
- Description: Export to CSV pressed writes the expenses as CSV and takes save_file, stubbed here, which waits for approval.

### cas.tests.spending.folder_choose

- Type: test
- Title: Choose a folder
- Intent: Check Choose a folder asks for a folder.
- Description: Choose a folder pressed takes open_folder, stubbed here, naming the page's folder group capsule.

### cas.tests.spending.folder_listed

- Type: test
- Title: Keep a folder listed
- Intent: Check a folder listed is kept.
- Description: folder.listed for the page's folder keeps the folder's name and its two files.

### cas.tests.spending.folder_read

- Type: test
- Title: Read a file in the folder
- Intent: Check a file picked in the folder is read.
- Description: A row of the folder's table picked, keyed march.csv, takes read_folder_file, stubbed here, for this script.

### cas.tests.spending.folder_refresh

- Type: test
- Title: List a folder again
- Intent: Check List files again lists the folder.
- Description: List files again pressed takes list_folder, stubbed here, naming the page's folder.

### cas.tests.spending.folder_save

- Type: test
- Title: Save into the folder
- Intent: Check Save expenses to folder asks to save.
- Description: Save expenses to folder pressed writes the expenses as CSV and takes save_to_folder, stubbed here, which waits for approval.

### cas.tests.spending.import

- Type: test
- Title: Import the preview
- Intent: Check Import keeps the preview.
- Description: Two previewed rows over two kept expenses: TX1001 is replaced, TX1003 added at the end, TX0999 kept, and the preview cleared.

### cas.tests.spending.merge

- Type: test
- Title: Add one row
- Intent: Check a row is added by reference.
- Description: A new reference is added at the end of the expenses.

### cas.tests.spending.open

- Type: test
- Title: Open a statement
- Intent: Check a picked statement is previewed.
- Description: A three-row statement picked for the page: two rows fit and are previewed, the row with no description is listed with why, and the name and row count are kept.

### cas.tests.spending.refused

- Type: test
- Title: A file not read says why
- Intent: Check a file refused whole says why.
- Description: A file that isn't CSV picked for the page: its name is kept, the preview, the rows not imported and the row count are cleared, and why it wasn't read is kept for the status line.

### cas.tests.tally.check_in

- Type: test
- Title: Check one in test
- Intent: Check Check one in adds one guest to the count.
- Description: With 47 checked in, pressing Check one in runs the check-in path and sets the count to 48.

### cas.tests.tally.details

- Type: test
- Title: Ticket and date test
- Intent: Check the ticket type picked and the date entered become tonight's ticket and date.
- Description: Concession picked in the Ticket field sets the ticket to concession; 21 November 2026 entered in the Date field sets the date to it.

### cas.tests.tally.group

- Type: test
- Title: Group size test
- Intent: Check a group's size adds the whole group to the count.
- Description: With 47 checked in, a group of 4 sent from the Group field sets the count to 51.

### cas.tests.tally.named

- Type: test
- Title: Named guest test
- Intent: Check a guest's name is kept as the last guest and adds one to the count.
- Description: With 47 checked in, the name Ada Lovelace sent from the Guest field sets the last guest to it and the count to 48.

### cas.tests.tally.tonight

- Type: test
- Title: Tonight's line test
- Intent: Check tonight's status line counts the guests in and the places left.
- Description: 47 checked in of a capacity of 120 give the line 47 in · 73 places left of 120.

### cas.tests.tally.undo

- Type: test
- Title: Undo one test
- Intent: Check Undo one takes one guest off the count.
- Description: With 47 checked in, pressing Undo one runs the undo path and sets the count to 46.

### cas.tests.tally.undo_empty

- Type: test
- Title: Undo at nobody test
- Intent: Check Undo one never takes the count below 0.
- Description: With nobody checked in, pressing Undo one sets the count to 0, not -1.

### cas.tests.tea.breath

- Type: test
- Title: Breath line test
- Intent: Check the breath program's status line starts at the cycle's first level, 1.
- Description: One test run is one evaluation, so the cycle shows its first level and the line reads Breathe in for four, out for four: 1.

### cas.tests.tea.busy

- Type: test
- Title: Steep while steeping test
- Intent: Check pressing Steep again while the tea steeps neither restarts the timer nor changes the pot.
- Description: With the tea steeping, pressing Steep takes the busy branch straight to the end.

### cas.tests.tea.pot

- Type: test
- Title: Fresh pot test
- Intent: Check a fresh pot's status line says to start the steep and no time is left on it.
- Description: Before any steep the line is Put the kettle on, then start the steep. and the time left until the ready time, which is in the past, is 0.

### cas.tests.tea.ready

- Type: test
- Title: Tea ready test
- Intent: Check the timer wakes the script when the minute is up, says the tea is ready and adds a pot.
- Description: Steep pressed at 15:00 starts the timer; its wake at 15:01 sets steeping off, the line to Ready. Pour it now. and the pots from 2 to 3.

### cas.tests.tea.steep

- Type: test
- Title: Start the steep test
- Intent: Check the steep button starts the timer and marks the pot steeping until a minute on.
- Description: With no tea steeping, pressing Steep at 15:00 starts the timer, sets steeping, the ready time to 15:01 and the line to Steeping. Leave it be.

### cas.tests.wholesale.monthly

- Type: test
- Title: Monthly revenue test
- Intent: Check the monthly program's months output is the year of revenue by channel the chart draws.
- Description: The months output is the 12 monthly records, from 2025-11-01 to 2026-10-01, with wholesale, online and café revenue in pounds.

### cas.tests.wholesale.on_select

- Type: test
- Title: Order picked test
- Intent: Check selecting a row in the orders table sets the order in focus to that row's order number.
- Description: Selecting the second row, order AR-1141, sets the selected order to AR-1141, which the summary names.

### cas.tests.wholesale.probe

- Type: test
- Title: Roaster probe test
- Intent: Check the roaster probe's line asks for the probe to be checked when no reading has come.
- Description: With no reading the probe program gives the stale line, which says to check the probe.

### expenses.app

- Type: app
- Title: Expenses
- Intent: Keep expenses from bank statements, in an app of its own.
- Description: Expenses: import a bank statement from a CSV file, keep its rows for your profile and export them, in its own Ledger look. Its script, records and tests are its own.

### expenses.header

- Type: group
- Title: Expenses pages
- Intent: List Expenses' pages in the side bar.
- Description: Expenses' page tabs and All apps, put in the shared side bar.

### expenses.header.apps

- Type: tab
- Title: All apps
- Intent: List Expenses' pages in the side bar.
- Description: Expenses' page tabs and All apps, put in the shared side bar.

### expenses.header.how

- Type: tab
- Title: How it works
- Intent: List Expenses' pages in the side bar.
- Description: Expenses' page tabs and All apps, put in the shared side bar.

### expenses.header.list

- Type: tab
- Title: Expenses
- Intent: List Expenses' pages in the side bar.
- Description: Expenses' page tabs and All apps, put in the shared side bar.

### expenses.pages.how

- Type: page
- Title: How it works
- Intent: Explain importing and exporting expenses on a page of its own.
- Description: The Expenses app's second page: how a statement is read, what is kept and how export asks first.

### shop.app

- Type: app
- Title: Shopping
- Intent: Keep a shopping list, in an app of its own.
- Description: Shopping: a list kept for your profile, with a page on how it works, in its own Market look. Its list, drafts and script are its own.

### shop.header

- Type: group
- Title: Shopping
- Intent: Name Shopping and hold its page tabs.
- Description: The top bar holds Shopping's name, a tab for each of its pages and one back to all apps.

### shop.header.apps

- Type: tab
- Title: All apps
- Intent: Name Shopping and hold its page tabs.
- Description: The top bar holds Shopping's name, a tab for each of its pages and one back to all apps.

### shop.header.how

- Type: tab
- Title: How it works
- Intent: Name Shopping and hold its page tabs.
- Description: The top bar holds Shopping's name, a tab for each of its pages and one back to all apps.

### shop.header.list

- Type: tab
- Title: List
- Intent: Name Shopping and hold its page tabs.
- Description: The top bar holds Shopping's name, a tab for each of its pages and one back to all apps.

### shop.pages.using

- Type: page
- Title: How it works
- Intent: Say how the shopping list works.
- Description: A page with the note on adding, changing and removing items.

### tea.app

- Type: app
- Title: Tea
- Intent: Time a pot of tea, in an app of its own.
- Description: Tea: a steep timer and a breathing count on one page, a brewing guide on another, in its own Steeped look. Its script, timer and pot count are its own.

### tea.header

- Type: group
- Title: Tea
- Intent: Name Tea and hold its page tabs.
- Description: The top bar holds Tea's name, a tab for each of its pages and one back to all apps.

### tea.header.apps

- Type: tab
- Title: All apps
- Intent: Name Tea and hold its page tabs.
- Description: The top bar holds Tea's name, a tab for each of its pages and one back to all apps.

### tea.header.brew

- Type: tab
- Title: Brew
- Intent: Name Tea and hold its page tabs.
- Description: The top bar holds Tea's name, a tab for each of its pages and one back to all apps.

### tea.header.guide

- Type: tab
- Title: Guide
- Intent: Name Tea and hold its page tabs.
- Description: The top bar holds Tea's name, a tab for each of its pages and one back to all apps.

### tea.pages.guide

- Type: page
- Title: Guide
- Intent: Say how long each tea steeps.
- Description: A short guide to water and steeping times by tea.

### tea.pages.guide.text

- Type: text
- Title: Steeping times
- Intent: Give the steeping times.
- Description: Water temperature and steeping time for each kind of tea.
