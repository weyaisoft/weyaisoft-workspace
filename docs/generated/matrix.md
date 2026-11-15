# Element and tool matrix

Generated from the kind and tool records by `scripts/hud_matrix.py` (ARC-0014). Never edit by hand: change the records and run it again.

## Kinds

| Kind | Inputs | Outputs | Actions | Tools | Capabilities |
| --- | --- | --- | --- | --- | --- |
| asset | - | - | - | describe, find, act, create, move, delete | - |
| behaviour | - | result | run | describe, find, act, create, move, delete | - |
| button | - | state | press | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run, edit |
| choice | value | changed | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| code | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| comment | - | - | - | describe, find, act, create, move, delete | - |
| config | - | - | - | describe, find | - |
| dock | - | - | show, hide, edit | describe, find, act, create, move, delete | - |
| heading | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| kind | - | - | - | describe, find, act, create, move, delete | - |
| list | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_arrow | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_box | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_label | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| mark_spot | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| menu | - | - | open | describe, find, act, create, move, delete | - |
| menu_entry | - | - | choose | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run, edit |
| number_input | value | changed | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| permission | - | - | - | describe, find, act, create, move, delete | - |
| principal | - | - | - | describe, find | - |
| provider | - | - | - | describe, find, act, create, move, delete | - |
| render | - | - | - | describe, find, act, create, move, delete | - |
| service | - | - | - | describe, find, create, delete | - |
| skin | - | - | - | describe, find, act, create, move, delete | - |
| status | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| store | - | - | - | describe, find, act, create, move, delete | - |
| style | - | - | - | describe, find, act, create, move, delete | - |
| text | - | - | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| text_input | value | changed | - | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| theme | - | - | - | describe, find, act, create, move, delete | - |
| toggle | value | changed | toggle | describe, find, act, create, move, delete | event.send, open, program.close, program.start, setting.change, show, tool.run |
| tool | - | - | - | describe, find | - |

## Tools

| Tool | Permission | Capability | Works on | Description |
| --- | --- | --- | --- | --- |
| act | tool:act | node.act | * | Does one of an element's actions (press a button, show a dock, open a menu) or sets one of its inputs (a control's value). |
| answer | tool:answer | ask.answer | - | the owner's answer to one of your own asks, given on the trusted ask surface: waiting, approved (with the grant, given once: call the asking tool again with the same inputs and this grant), refused, or unknown. |
| create | tool:create | node.create | * | Creates an element under a parent (null: at the top), checked against its kind; you become its owner. |
| delete | tool:delete | node.delete | * | Deletes an element and everything under it. |
| describe | tool:describe | node.describe | * | Describes one element for you: where it is, what it holds, its kind's inputs, outputs and actions, its settings, and what you can do, what needs the owner's Approve and what you cannot. |
| find | tool:find | node.find | * | Finds elements you may see, by kind, by text in the id, label or description, and under a node. |
| matrix | tool:matrix | matrix.read | - | The element and tool matrix, generated from the kind and tool records: every kind's inputs, outputs, actions, tools and capabilities, every tool's permission, and what each tool answers for you by default. |
| move | tool:move | node.move | * | Moves an element and everything under it to another parent (null: the top); it keeps what is set on it and takes the rest from its new place. A move that would put it inside itself is refused. |
