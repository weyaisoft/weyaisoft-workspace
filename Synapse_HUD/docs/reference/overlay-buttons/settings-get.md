# settings_get (agent tool)

## 1. What it is

An agent tool, not a button: an agent (or a service) reads the owner's settings from the settings registry. It answers
`{version, values}` for the keys asked for, or for every setting when none are named, and never a secret. Every change
to a setting raises the version, and with `after_version` the call waits up to `timeout_s` for the version to pass that
one, so an agent can follow changes without polling. It is read-only: values change only through the owner's clicks on
Synapse's own surfaces (and the exceptions REQ-0030 lists). No tool sets hotkeys; settings_get reads them (REQ-0032).

## 2. Behaviour (Synapse_Overlay)

```
TOOL settings_get  (scope settings)                                  service.py:451-460
  inputs (schema, checked before anything runs; a failure is 400 bad_args with the path and rule):
    keys?          array, 1 to 100 items, unique, each ^[a-z][a-z0-9-]{0,47}$
    after_version? integer, 0 or more
    timeout_s?     number, 0 to WAIT_MAX_S (300)                       hub.py:79
  output: {version: integer, values: object}
  scope check: the token must carry the settings scope, else 403 out_of_scope   service.py:814-816

_settings_get(who, keys, after_version, timeout_s = WAIT_DEFAULT_S (30))   service.py:986-987, settings.py:120
  no settings registry in this service -> SettingsError "modes and settings are not available in this service"
                                                                     service.py:966-969
  -> Registry.settings_get -> Values.get                             settings.py:192-193

Values.get(keys, after_version, timeout_s):                          settings.py:2336-2356
  IF keys given:
    not a list, empty, more than 100, or repeated -> refuse "keys must be a list of 1 to 100 different setting keys"
    FOR each key:
      not a setting in the registry -> refuse "no setting <key, first 48 chars>"      settings.py:2311-2314
      a secret setting              -> refuse "<key> is a secret: secrets are never returned"
  after_version given and not a whole number 0..2^62 -> refuse "after_version must be a whole number, 0 or more"
  timeout_s not a number 0..300 -> refuse "timeout_s must be 0 to 300"
  deadline = now (monotonic) + (timeout_s IF after_version given ELSE 0)
  UNDER the hub's lock, loop:
    version = settings_meta.version (database)                       settings.py:2320-2322
    left = deadline - now
    IF after_version not given OR version > after_version OR left <= 0: stop
    wait on hub.changed (notified after each change) for min(left, 1 s), releasing the lock
  values = every setting's value but the secrets'; a key with no stored value, or a stored value that no longer
           fits its property, has its default                        settings.py:2324-2329, 2316-2318
  answer {version, values: {k: values[k] for k in keys, or every non-secret key in registry order}}

version:
  kept in the database (settings_meta.version); every value change raises it (set, row add/edit/remove, rows_set;
  a secret set or clear changes only "set or not set")               settings.py:62-68
secrets:
  sealed with DPAPI for this Windows user under runtime/secrets/, read only by the service's own code
  (Registry.secret); never returned by settings_get, never in an error, event or log line   settings.py:70-73
  a list row's secret field is sealed apart from the row (<list key>/<row label>/<field>), so a row as returned
  never carries it                                                   settings.py:72-73
```

## 3. The HUD's version

```
TOOL settings_get = record tool.settings_get (store.tools), capability settings.get (service/tools.py)
  inputs: keys? (1 to 100 unique, each ^[a-z][a-z0-9_]{0,47}$: a setting record's id after "setting.",
          the HUD's ids use _ where the overlay's keys use -), after_version? (0 to 2^62),
          timeout_s? (0 to 300, default 30, both read from the record's schema), grant?
  output: {answer, version, values} or an ask

settings_get(call):
  settings = every setting record in the registry (store.settings, groups then settings, in order), keyed by id
             after "setting."; one Synapse cannot draw (Registry.problem), or whose value sits on a node the caller
             cannot see (inside a sealed store), is left out
  IF keys given:
    a key not among them        -> 404 not_found "no setting <key>"
    a secret setting (secret)   -> 403 secret "<key> is a secret: secrets are never returned"
  permission: tool:describe (the record's permission) on store.settings, each chosen setting record and each node
              its value is read from (its target, or a records list's holder and records), strictest wins, one
              request: the existing rule for agents reading what the owner set (store.permissions allows describe to
              agent:* and provider:*; a node may tighten it). An ask returns {answer: ask, ask_id}.
  deadline = now (monotonic) + (timeout_s IF after_version given ELSE 0)
  loop:
    seen = store.generation
    version, values, sources = read()
    IF after_version not given OR version > after_version OR deadline passed: stop
    wait until a store commit (store.listeners) or 1 s, unless a commit came since seen
  checked again on the setting records and the nodes the values were read from (sources: a setting moved to another
  node while it waited, a list's new records): a node now out of sight -> 404 not_found "no setting <key>";
    one that denies the caller -> 403 denied;
    one that now asks and did not at the first check -> an ask (values withheld until the owner's grant)
  answer {answer: allow, version, values: {k: values[k] for chosen keys}}

read():  (under the store's lock, so values and version agree)
  values = for every readable setting (not secret, drawable): its value as the window shows it (Registry.value):
           the cascade's value at its target and path, or a records list's records as rows; from each list row the
           fields its words call secret or hidden, and fields its kind's schema marks writeOnly, are left out
  digest = SHA-256 of the values as canonical JSON
  kept = meta table "settings_version" {version, digest}
  none kept          -> keep {0, digest}
  digest differs     -> keep {version + 1, digest}
  sources = for each of those settings: the node ids its value was read from (its target, or a records list's
            holder and records), under the same lock
  answer (version, values, sources)
```

Differences, each because the HUD is built differently:

- Keys are the HUD's setting record ids after `setting.` (`voice_on`), not the overlay's registry keys
  (`voice-on`): the HUD's registry is records, and its other tools name groups the same way (settings_open).
- The version is kept in the database's meta table and raised when what settings_get would answer has changed, found
  on each read and on each store commit while a call waits. The HUD's values are cascading node settings and records
  written through many paths (the window, lights_set, voice_set, the cameras' and screens' lists, service records),
  so the version follows the values themselves rather than each write path. A change undone before anything reads
  the settings again raises no version, since the values are the same.
- Permission is the HUD's permission engine (tool:describe on each node read) in place of the overlay's settings
  token scope.

## 4. Sources

- Overlay tool record: `synapse_overlay/service.py:451-460`; scope check `service.py:812-816`; dispatch
  `service.py:966-969`, `service.py:986-987`.
- Overlay reading: `synapse_overlay/settings.py:120` (WAIT_DEFAULT_S), `settings.py:192-193`,
  `settings.py:2305-2356` (problem, _setting, _stored, version, values, value, get); wait limit
  `synapse_overlay/hub.py:79`; number checks `synapse_overlay/protocol.py:117-125`.
- Overlay secrets and version: module docstring `synapse_overlay/settings.py:60-75`.
- Archive: `archive/PRD/architecture.json` ARC-0013 (settings_get {keys?, after_version?, timeout_s? up to 300}
  returns {version, values}, waiting as mode_active does); `archive/decisions.json` (tokens are secret settings,
  never returned by settings_get; no tool sets hotkeys, settings_get reads them).
- HUD: REQ-0030 and REQ-0032 (PRD/prd.json); decisions permission-model, permission-model-rules, agent-writes,
  service-secrets, stores, tool-server, capability-registry.
