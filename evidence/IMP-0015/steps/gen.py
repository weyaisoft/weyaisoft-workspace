"""Writes the IMP-0015 live-run step files for app/shots.mjs (evidence/IMP-0015/steps/*.json). Typing is one press step per key."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
BASE = 'http://127.0.0.1:5811/?store=http://127.0.0.1:3811&db=capsuleer-dev&profile=owner'
WAIT_IMAGE = 15000


def typed(text):
    return [{'press': 'Space' if ch == ' ' else ch} for ch in text]


def to_canvas(*opens):
    steps = [{'click': '[data-capsule-id="cas.navigation.map"]'}, {'waitFor': '[data-map-mode="canvas"]'},
             {'click': '[data-map-mode="canvas"]'}, {'waitFor': '[data-map-canvas]'}, {'scroll': '[data-map-canvas]'}]
    for each in opens:
        steps += [{'waitFor': f'[data-map-canvas-box="{each}"]:not([data-pending])'}, {'click': f'[data-map-canvas-box="{each}"]'}, {'wait': 300}, {'press': 'Enter'},
                  {'waitFor': f'[data-map-crumb="{each}"][aria-current="location"]'}, {'wait': 600}]
    return steps


def make(at, name, kind=None):
    steps = [{'dblclick': '.map-canvas-sheet', 'at': at}, {'waitFor': '[data-map-canvas-new]'}]
    if kind:
        steps.append({'click': f'[data-map-canvas-make="{kind}"]'})
    steps += [{'click': '[data-map-canvas-new] input[name="name"]'}, *typed(name), {'click': '.map-canvas-create'}, {'wait': 800}]
    return steps


IDEAS = [((60, 60), 'Customers order cakes'), ((60, 330), 'Order form'), ((560, 330), 'Slot calendar')]
FORM, CAL, CUST = 'tea.order-form', 'tea.slot-calendar', 'tea.customers-order-cakes'
BOX = lambda id: f'[data-map-canvas-box="{id}"]'

visits = {
    'look': [{'name': '00-tea-canvas', 'page': BASE, 'steps': to_canvas('tea.app')}],
    'plans': [{'name': 'plans', 'page': BASE, 'steps': to_canvas('tea.app') + make((900, 40), 'Plans') + [
        {'shot': '01-plans-made'}, {'wait': WAIT_IMAGE}, {'shot': '02-plans-after-image'}]}],
    'ideas': [{'name': 'ideas', 'page': BASE, 'steps': to_canvas('tea.app', 'tea.plans') + [
        step for at, name in IDEAS for step in make(at, name, 'text')] + [{'shot': '03-ideas-made'}, {'wait': WAIT_IMAGE}, {'shot': '04-ideas-after-image'}]}],
    'links': [{'name': 'links', 'page': BASE, 'steps': to_canvas('tea.app', 'tea.plans') + [
        # Link in the toolbar: press Order form, then Slot calendar, choose depends on.
        {'click': '[data-map-canvas-link-tool]'}, {'click': BOX(FORM)}, {'shot': '05-link-tool-from'},
        {'click': BOX(CAL)}, {'waitFor': '[data-map-canvas-relate]'}, {'shot': '06-relation-card'},
        {'click': '[data-map-canvas-relation="depends_on"]'}, {'wait': 600}, {'shot': '07-depends-at-once'},
        {'click': '[data-map-canvas-link-tool]'},
        # A drag from Order form's top edge to Customers order cakes, choose part of.
        {'drag': BOX(FORM), 'at': [150, 2], 'to': BOX(CUST), 'hold': True}, {'shot': '08-edge-drag'}, {'release': True},
        {'waitFor': '[data-map-canvas-relate]'}, {'click': '[data-map-canvas-relation="part_of"]'}, {'wait': 600},
        # And from Slot calendar's top edge to Customers order cakes, part of.
        {'drag': BOX(CAL), 'at': [150, 2], 'to': BOX(CUST)}, {'waitFor': '[data-map-canvas-relate]'},
        {'click': '[data-map-canvas-relation="part_of"]'}, {'wait': 600}, {'shot': '09-three-links-at-once'},
        {'wait': WAIT_IMAGE}, {'shot': '10-links-after-image'}]}],
    'reload': [{'name': '11-links-reloaded', 'page': BASE, 'steps': to_canvas('tea.app', 'tea.plans')}],
    'relation': [{'name': 'relation', 'page': BASE, 'steps': to_canvas('tea.app', 'tea.plans') + [
        {'click': '[data-map-canvas-chip="tea.order-form-depends-on-slot-calendar"]'}, {'shot': '12-link-selected'},
        {'select': '.map-canvas-side select', 'value': 'part_of'}, {'wait': 600}, {'shot': '13-relation-changed-at-once'},
        {'wait': WAIT_IMAGE}, {'shot': '14-relation-after-image'}]}],
    'agent': [{'name': '17-agent-link', 'page': BASE, 'steps': to_canvas('tea.app', 'tea.plans')}],
    'page-before': [{'name': '18-tea-page-before', 'page': BASE + '&app=tea.app', 'steps': [{'wait': 1500}]}],
    'shown': [{'name': 'shown', 'page': BASE, 'steps': to_canvas('tea.app') + [
        {'click': BOX('tea.plans')}, {'waitFor': '[data-map-canvas-shown]'}, {'click': '[data-map-canvas-shown]'}, {'wait': 600},
        {'shot': '19-shown-off'}, {'wait': WAIT_IMAGE}, {'shot': '20-shown-off-after-image'}]}],
    'page-after': [{'name': '21-tea-page-after', 'page': BASE + '&app=tea.app', 'steps': [{'wait': 1500}]}],
    'history': [{'name': 'history', 'page': BASE, 'steps': [{'click': '[data-capsule-id="cas.navigation.history"]'}, {'wait': 2000},
        {'shot': '22-history'}]}],
}
for name in sys.argv[1:] or visits:
    (HERE / f'{name}.json').write_text(json.dumps(visits[name], indent=1), encoding='utf-8')
print('written', *(sys.argv[1:] or visits))
