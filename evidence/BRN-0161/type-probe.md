# Which existing type can hold the platform's run budgets (BRN-0161, 17 Nov 2026)

Read-only probes with capc (the debug build in the main checkout D:/Projects/Capsuleer, built 16 Nov at 186f2fae, reading that checkout's catalogue; between 186f2fae and origin/main 71687f37 core.json changed outside the type policies and settings.json and the compiler's policy.rs did not change). Each checks a world-level group capsule platform.settings with no home, shaped like packages/agent/agent.claude.json, plus packages/agent/text.en-GB.json for its title key. Paths are shortened to the file names.

## 1. A group carrying run budgets as its own values: refused by the group type's policy
```text
$ capc check own.json text.en-GB.json
{"phase":"policy","code":"A_SETTING_POLICY","capsule":"platform.settings","path":"own.json.values.logic.memory_bytes","message":"setting logic.memory_bytes is off for type group","fix":"Use an enabled, unlocked setting and a scope allowed by its declaration.","nearest":[]}
{"phase":"policy","code":"A_SETTING_POLICY","capsule":"platform.settings","path":"own.json.values.logic.step_budget","message":"setting logic.step_budget is off for type group","fix":"Use an enabled, unlocked setting and a scope allowed by its declaration.","nearest":[]}
unchecked phases: acceptance, confidentiality, emit
```

## 2. A stored system value of logic.memory_bytes on that group: refused the same way
```text
$ capc check platform.settings.json text.en-GB.json sv-group.json
{"phase":"policy","code":"A_VALUE_POLICY","capsule":"platform.settings","path":"sv-group.json.setting","message":"setting is off for this capsule's type","fix":"Use an enabled, unlocked setting and a scope allowed by its declaration.","nearest":[]}
unchecked phases: acceptance, confidentiality, emit
```

## 3. A stored system value on an app (probe.app): also refused, so a run budget can't be set app-wide today
```text
$ capc check probe.app.json text.en-GB.json sv-app.json
{"phase":"policy","code":"A_VALUE_POLICY","capsule":"probe.app","path":"sv-app.json.setting","message":"setting is off for this capsule's type","fix":"Use an enabled, unlocked setting and a scope allowed by its declaration.","nearest":[]}
unchecked phases: acceptance, confidentiality, emit
```

## 4. The world-wide stored value (capsule "*") passes: today's only world layer for run budgets
```text
$ capc check platform.settings.json text.en-GB.json sv-star.json
PASS 183 documents
```

The group, app and text types all turn the logic settings off (capsuleer-schemas/catalogue/core.json, "group:logic": "off"); every type that turns them on (program, script, state_machine, variable, rule, step, use, secret, layout) is executable or a person's saved layout.
