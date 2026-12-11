# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0025 REQ-0031 REQ-0033 TST-0008
"""Ticket 2697: every change to the shipped setting catalogue is a version step.

capsuleer-schemas/catalogue/setting-ledger.json records, for each shipped catalogue version from 2 on, the SHA-256 of
the catalogue document's canonical JSON (capc's: keys in UTF-16 order, no spaces, JavaScript number spelling). The
shipped catalogue must match the record for its version, so adding or revising a setting without raising the version
fails here as capc's E_CATALOGUE_UNSTEPPED does. Each version from 2 also ships its migration beside the catalogue.
"""
import copy
import hashlib
import json
from pathlib import Path
import unittest

CATALOGUE = Path(__file__).resolve().parents[2] / "capsuleer-schemas" / "catalogue"


def canonical(value):
    """capc's canonical JSON for catalogue content. A non-integral number has no spelling here, so it's refused."""
    if isinstance(value, dict):
        keys = sorted(value, key=lambda key: key.encode("utf-16-be"))
        return "{" + ",".join(json.dumps(key, ensure_ascii=False) + ":" + canonical(value[key]) for key in keys) + "}"
    if isinstance(value, list):
        return "[" + ",".join(canonical(item) for item in value) + "]"
    if isinstance(value, float):
        raise ValueError(f"no canonical spelling for the number {value!r} in a catalogue")
    return json.dumps(value, ensure_ascii=False)


def sha256(catalogue):
    return hashlib.sha256(canonical(catalogue).encode("utf-8")).hexdigest()


def unstepped(catalogue, ledger):
    """Why a shipped catalogue isn't a version step from what its ledger records, or None."""
    version = catalogue["version"]
    records = {record["version"]: record["sha256"] for record in ledger.get("versions", [])}
    if len(records) != len(ledger.get("versions", [])):
        return "the ledger records a version twice"
    if any(v > version for v in records):
        return f"the ledger records a version above the catalogue's {version}"
    if version >= 2 and version not in records:
        return f"setting catalogue version {version} has no ledger record; record its sha256"
    if version in records and records[version] != sha256(catalogue):
        return (f"setting catalogue version {version} doesn't match the content the ledger records for it: raise the "
                f"version to {version + 1}, record its sha256 in the ledger and add its migration")
    return None


def read(name):
    return json.loads((CATALOGUE / name).read_text(encoding="utf-8"))


class ShippedCatalogueTests(unittest.TestCase):
    def setUp(self):
        self.catalogue, self.ledger = read("settings.json"), read("setting-ledger.json")

    def test_the_shipped_catalogue_matches_its_ledger_record(self):
        self.assertGreaterEqual(self.catalogue["version"], 2)
        self.assertIsNone(unstepped(self.catalogue, self.ledger))

    def test_each_version_ships_its_migration_beside_the_catalogue(self):
        for version in range(2, self.catalogue["version"] + 1):
            migration = read(f"setting-migration-{version}.json")
            self.assertEqual((migration["schema"], migration["layer"], migration["from_version"], migration["to_version"]),
                             ("capsuleer/migration@1", "setting-catalogue", version - 1, version))

    def test_settings_since_the_version_are_in_the_ledger_and_none_is_ahead(self):
        ids = set(self.ledger["settings"])
        for setting in self.catalogue["settings"]:
            self.assertLessEqual(setting["since"], self.catalogue["version"], setting["id"])
            self.assertIn(setting["id"], ids)
        # The settings that reached stores built at version 1 only through this step.
        since = {setting["id"] for setting in self.catalogue["settings"] if setting["since"] == 2}
        self.assertTrue({"layout.locked", "layout.collapse_order", "appearance.theme"} <= since, since)

    def test_a_setting_added_or_revised_without_a_version_step_is_refused(self):
        added = copy.deepcopy(self.catalogue)
        added["settings"].append(dict(added["settings"][0], id="appearance.badge", since=added["version"]))
        revised = copy.deepcopy(self.catalogue)
        revised["settings"][0]["default"] = 20000
        for case, catalogue in (("added", added), ("revised", revised)):
            with self.subTest(case=case):
                reason = unstepped(catalogue, self.ledger)
                self.assertIn(f"setting catalogue version {self.catalogue['version']} doesn't match", reason or "")
                self.assertIn(f"raise the version to {self.catalogue['version'] + 1}", reason)

    def test_a_new_version_needs_its_record(self):
        stepped = copy.deepcopy(self.catalogue)
        stepped["version"] += 1
        stepped["settings"].append(dict(stepped["settings"][0], id="appearance.badge", since=stepped["version"]))
        self.assertIn("has no ledger record", unstepped(stepped, self.ledger))
        ledger = copy.deepcopy(self.ledger)
        ledger["versions"].append(dict(version=stepped["version"], sha256=sha256(stepped)))
        self.assertIsNone(unstepped(stepped, ledger))
        ledger["versions"].append(dict(version=stepped["version"] + 1, sha256="0" * 64))
        self.assertIn("above the catalogue's", unstepped(stepped, ledger))

    def test_each_earlier_version_ships_its_release_with_the_content_the_ledger_records(self):
        # Goal 2: a store more than one version behind steps through every release (scripts/dev_store.py's
        # catalogue_release), so each version from 2 below the shipped one keeps its exact catalogue in releases/.
        records = {record["version"]: record["sha256"] for record in self.ledger["versions"]}
        releases = sorted(path.name for path in (CATALOGUE / "releases").glob("*.json"))
        self.assertEqual(releases, sorted(f"settings-{v}.json" for v in range(2, self.catalogue["version"])))
        for version in range(2, self.catalogue["version"]):
            with self.subTest(version=version):
                release = read(f"releases/settings-{version}.json")
                self.assertEqual(release["version"], version)
                self.assertEqual(sha256(release), records[version], f"releases/settings-{version}.json")

    def test_canonical_json_is_capcs(self):
        self.assertEqual(canonical({"b": [1, True, None], "a": "café \"x\"\n"}), '{"a":"café \\"x\\"\\n","b":[1,true,null]}')
        with self.assertRaises(ValueError):
            canonical({"a": 0.5})


# The core catalogue's content for each shipped version from 2 on. The core changes only with a release (decision
# revision_writes_rulings Q2), and a store adopts a newer core only when its version is higher than the world's
# (crates/capsule-store adopt_shipped_core, scripts/dev_store.py core_step), so a change at the same version would never
# reach an existing store: version 1 gained the layout type, the menu pop-out and dock events and the app_map renderer
# and type in place after owner's store was built (1 Nov 2026), and his store never saw them. Version 7 gives use its
# batch_approval (decision use_each_batch_approval), which PR 464 first added at version 6. Version 15 adds timer triggers and
# time_between (goal 28d), and version 16 the records_find, records_put and records_remove ops (goal 28c).
# Version 17 adds event sources (from) for triggers on events that name their capsule (#584), and version 18 the file
# effects open_file and save_file, the file.opened event, the csv_read and csv_write ops, and a set step's error_code
# and error_reason, so its catch can say why (goal 28e). Version 19 gives the app type its logic host and adds the
# launcher type (goal 28f). Version 20 lets a page take placement.order, so it is ordered among the capsules that share
# its parent like any other (#688); the rest of placement stays locked for a page. Version 21 gives a variable its
# as_of, the day its starting value was written for, so seeded dates move to today until the variable is set (#742).
# Version 22 adds folder access (BRN-0141): the open_folder, list_folder, read_folder_file and save_to_folder effects and
# the folder.listed event, a granted folder being a group capsule.
# Version 23 adds the script_text type and renderer: any script shown, edited and saved as text (BRN-0111).
# Version 24 adds the focus, hide, move, press, rename and show actions a command can give a capsule, and what an
# action needs to be in a capsule's capability list (BRN-0135).
# Version 28 adds the compute ops (BRN-0130): record_with, count, find_first, list, map_get, map_put, map_keys, join,
# interval_overlaps and interval_clamp; sort by a field, intersect, an interval's width, compare's ne, math's mod, abs
# and neg; and the scale rule for mul and div (V8).
# Version 29 adds the change handler (BRN-0152): a write effect for each of the agent tool's change operations, the
# list_types, tree, positions and screenshot read effects, and the capsule.created, types.listed, tree.read,
# positions.read and screenshot.taken events they raise.
# Version 30 adds the order effect (REQ-0008, IMP-0011): one exit of a step joined to another step of the same script
# in its running order, replacing the line already leaving that exit.
# Version 31 turns placement.map_position on for the app and page types (REQ-0008, IMP-0017), whose policies lock the
# rest of the placement group, so an app or a page keeps its place on the Map page's canvas.
# Version 32 adds the add_input effect (REQ-0009, FAIL-0112): a program gains an input port its rules read by wire, so
# the agent can make the item program a list op (map, filter, count, find_first, group, reduce) runs once per item.
# Version 33 gives a variable's as_of a by (FAIL-0115): its dates move by whole days, or by whole calendar months or
# years, so a series of months written as of a day keeps its months.
# Version 34 adds the shell and requests types, the launcher's compact form (the app switcher) and the icons list
# capc checks appearance.icon against (#659).
# Version 35 turns the platform limits on for the group type, so platform.settings can hold them (REQ-0010, ARC-0007),
# names the limit its ports copied (the change effects' value inputs logic.value_bytes, record keys data.text_bytes,
# file sizes data.file_bytes, csv_read rows data.list_items, folder.listed data.folder_files), and drops family max_members.
# Version 36 names the limit on the output ports that still copied a number (issue 985): the count and list length
# outputs, layout.box's relations and csv_read's refused rows data.list_items; the error reasons, csv_read's refused
# reason, table.row_selected's key and input.text's value data.text_bytes.
# Version 37 (REQ-0013) adds the outside calls call_web and call_web_with_secret, whose answers (a new effect field) are
# their step's outputs, the call_failed error, and the agent's add_secret and add_call change effects.
# Version 38 (REQ-0014) adds the agent harness: the agent_prompt and agent_reply change effects the app runs for a script
# in an Agent group, the agent.continued event only the app raises once a turn's tools have run, and agent_failed.
# Version 39 rewords the approvers purpose text only;
# no setting, type or operation changes.
CORE_VERSIONS = {2: "14c68d5284992fad2963b70406d77ed2c083ce0889373d89ccc09bc72ab4639f",
                 3: "038758027e5724442eb4c3e18519ffdc255ae65f5ba58b89e1e2edf4723461c0",
                 4: "fa763ace8577c6d49223d9baf7ea2df559b1f52abb8a46598b260747b51d1c33",
                 5: "a09f8f1061c4effd3de9675a364721bd07eeb43973b7b3fb7c8b899e07dd2fb6",
                 6: "f15d6555574950cf9dee81ee2b7315f58eacf2bd6a46d5e7097d8743b2915209",
                 7: "a325c9295690e67d7d12c9dffb9cedda6259ccad6bb13a4c11c19ad43256139c",
                 8: "03b4722384f8241592334cfcac07787cfc143204fc08169834bfc34494180be8",
                 9: "6926ac3dae4656ab8818e995100ac5982d82b3d3a7445c286b48602aedf4370f",
                 10: "1c193ad6d37154f5c6080e12163f4ca8a4ca5267286de2822f0c878d3c87c5df",
                 11: "594bd5b2f1c267461c06ec4e3d640df5690952903fef03dde8bf723970e6d08c",
                 12: "008ae9f45f20741e4750fcc5f72120fd1940e6afd03c256defb551cfa53cc217",
                 13: "1a65ca657a79efc5c6adc52f99fb8d0ae7e2adee9fc9b8965faae37830325efb",
                 14: "bb8ddae623ac2c12acb6585a407a42877777f2736cea6337a56c7098f48b89ec",
                 15: "4b9cabd059e79e033aa9639dc84adef199a289c9e11b2df543781acfbd8e84aa",
                 16: "6983cf19f0c9e742b6f9ddf4834acd9394fedcbe2f798547dcd1212c1386c007",
                 17: "ad7106a114f9ac5035e342e16d8f56d6d9b910e1ac44ec38ed59e042248b2202",
                 18: "9d80a703f2cbfb8fba594f4472491b0926f9095a833443b479fc330669144328",
                 19: "1b95e207e1366dd0fd5c1ae26f883136a6d927020ffa76be156112c678bc7c4c",
                 20: "065fbf0e527fadb2c806ce15ac3b4e53ebb4374fc525c2a50f9c1b2cbe292114",
                 21: "97a98381ac8a2ff36d725f8e2207fea0bcabf79fbe16eade626471e3d316a041",
                 22: "a1dc30e14c11dde5eab4dffcccb4298763da6daf927ff1b6901e3bf21817b792",
                 23: "7a24f87e29845ac4c78bfc07fec378dc747b1bffa3cc0e21dde5da8913ef9832",
                 24: "274118a03529722f6d54dff8010ed5fe8df220e22d19a0af7b7d06499cf8a1e6",
                 25: "87e7504a64407c8cfa94697f340ee6347876720bd0921cc8abccdc709685c3f4",
                 26: "f9531be4aa7eb4c39c2ef29b63b6649f79d49e8fe8f1644beef0752a504e0eb2",
                 27: "df4f170713ffeb771429b80e24afd35ed94117d6c6aec0a4b27ad03228764abe",
                 28: "9abc0a3e84475c54c9e94694bbdb1998650c4df3af182a885585ae3b7e52b83e",
                 29: "2b5234000c4f7ce7853a4b5ee48d9c63735c18e1d31558f3ce8d56571ed6bf70",
                 30: "649a35d2b37c0a8bc8e8e6e92066b1be7a799ce13e5520f94ab2ae57a884d727",
                 31: "e77f140c749c3af2d876c40986b54237d145d12bae4d5eb4b9412f61c43adc3c",
                 32: "bdd947b2ba9f44c6add95d27dd1ec439a0769310c3a06fa84a58e43ddb01d6c9",
                 33: "bb461475683d8d186123e590f28d56471afff622e2dbb129e27a835a8cd87429",
                 34: "099541fff2f99c6860b5694dc54c228bc9c1ad2bd9fc5a9160df92117a646379",
                 35: "85d77399270e3d95fadfae818c6720d97bcae70e107b8ae4a0f09603810f9967",
                 36: "2e28abc89fea74816f3bbe12c0f9292ee7c0b318046569a63dc155ce27d54ca3",
                 37: "efafc78f2023cf9124b4f5026a303337dceda961b28cb7dbe593a6b7d5ef1f7e",
                 38: "08f39e9f8353fcbfee9b928370deba7185a9bd748d72c19e377ffb68621e0a96",
                 39: "a040422f4ff76e46d139f00e21481cf14f68444db52c907736fc954b32ae31a9"}


class ShippedCoreTests(unittest.TestCase):
    def test_the_shipped_core_matches_the_content_recorded_for_its_version(self):
        core = read("core.json")
        version = core["version"]
        self.assertIn(version, CORE_VERSIONS, f"core catalogue version {version} has no record; add its sha256 to CORE_VERSIONS")
        self.assertEqual(sha256(core), CORE_VERSIONS[version],
                         f"core.json changed at version {version}: raise its version to {version + 1} and record the new "
                         f"sha256 in CORE_VERSIONS, or stores made before the change never adopt it")
        self.assertEqual(max(CORE_VERSIONS), version, "the shipped core is the newest recorded version")

    def test_a_core_change_without_a_version_step_is_refused(self):
        core = read("core.json")
        core["renderers"].append({"id": "spec", "version": 1, "forms": ["full"], "purpose": "A change at the same version."})
        self.assertNotEqual(sha256(core), CORE_VERSIONS[core["version"]])


if __name__ == "__main__":
    unittest.main()
