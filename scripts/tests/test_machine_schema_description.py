# trace: BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0030 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0038 BRN-0039 REQ-0040 ARC-0012 TST-0025
"""Ticket 1725: machine documentation agrees with the one-transition runtime.

Run: python -B -m unittest discover -s scripts/tests -p test_machine_schema_description.py -f
The wording tests are red on 396de5e; the description-only and action-order
guards already pass and must stay green. Existing generate.mjs --check,
matrix.mjs --check, app and compiler digest tests cover regeneration mechanics.
"""
import hashlib
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCHEMA = ROOT / 'capsuleer-schemas/schemas/capsule.schema.json'


def prose(text):
    return ' '.join(text.replace('`', '').split())


class MachineSchemaDescriptionTests(unittest.TestCase):
    def setUp(self):
        self.schema = json.loads(SCHEMA.read_text(encoding='utf-8'))
        self.description = prose(self.schema['properties']['machine']['description'])

    def test_event_takes_at_most_one_highest_priority_eligible_transition_from_current_state(self):
        self.assertRegex(self.description, r'(?i)event takes at most one transition')
        self.assertRegex(self.description, r'(?i)highest[- ]priority eligible transition.*current state')

    def test_same_event_is_not_rechecked_from_new_state(self):
        self.assertRegex(self.description, r'(?i)(?:same )?event is not re-?checked from the new state')

    def test_transition_keeps_exit_state_change_entry_order(self):
        # Core 27 (PR 777) words the state change as leaving states then entering the target.
        self.assertRegex(self.description,
                         r'(?i)exit actions.*(?:changes state|state changes|then enters its target).*entry actions')

    def test_max_steps_is_a_static_bound_the_compiler_applies_against_logic_step_budget(self):
        # Ticket 2717: validate.mjs is retired, so the compiler is the one checker that applies the bound.
        self.assertIn('max_steps_per_event', self.description)
        self.assertRegex(self.description, r'(?i)static bound')
        self.assertRegex(self.description, r'(?i)compiler applies')
        self.assertNotRegex(self.description, r'(?i)both.*checkers|validate\.mjs')
        self.assertIn('logic.step_budget', self.description)

    def test_runtime_ignores_max_steps_per_event(self):
        self.assertRegex(self.description, r'(?i)runtime ignores max_steps_per_event')

    def test_old_runtime_step_budget_claim_is_removed_even_if_correct_wording_is_added(self):
        self.assertNotRegex(self.description, r'(?i)exceeding max_steps_per_event.*(?:fails|step_budget)')

    def test_description_does_not_repeat_the_readmes_static_cost_formula(self):
        self.assertNotRegex(self.description, r'(?i)multiply|largest transition cost|initial.*entry action count|[×*]')

    def test_only_the_description_changes_in_the_machine_property(self):
        # Freeze the parsed machine property except this exact description: its keywords, required lists and nested
        # descriptions. JSON whitespace, key ordering and CRLF are immaterial. Only the machine property is frozen;
        # freezing the whole schema failed every later ticket that added a capsule field (2229, 2536). Core 27 (PR 777)
        # deliberately added nested, parallel and history states, state_variable and after_ms, so the pin is its.
        machine = self.schema['properties']['machine']
        del machine['description']
        canonical = json.dumps(machine, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
        self.assertEqual(hashlib.sha256(canonical.encode('utf-8')).hexdigest(),
                         '1363675d5be64e96de93633280561fb507d7002e78de29d0c2f65b576b232cd6',
                         'Ticket 1725 permits only properties.machine.description to change')

    def assert_generated_description(self, relative):
        text = (ROOT / relative).read_text(encoding='utf-8')
        comments = [prose(line) for line in re.findall(r'^[ \t]*(?:///|\*) (.+)$', text, re.MULTILINE)]
        self.assertEqual(comments.count(self.description), 2,
                         f'{relative}: both the machine field and type need current documentation')
        self.assertRegex(self.description, r'(?i)event takes at most one transition')
        self.assertRegex(self.description, r'(?i)runtime ignores max_steps_per_event')

    def test_generated_rust_copies_carry_the_corrected_description(self):
        self.assert_generated_description('crates/capsule-types/src/generated.rs')

    def test_generated_typescript_copies_carry_the_corrected_description(self):
        self.assert_generated_description('crates/capsule-types/ts/capsuleer-types.ts')


if __name__ == '__main__':
    unittest.main(failfast=True)
