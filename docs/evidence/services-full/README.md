# Services, end to end: VM proof against the overlay's pseudocode

Checked step by step against [services.md](../../reference/overlay-buttons/services.md) ("Agents", "Status from the
service itself", §5) and [settings-services.md](../../reference/overlay-buttons/settings-services.md).

Where: a fork (`synhud-svcfull`) of the base VM `synhud-win150` on linux-host (Windows at 150%). Build of
`feat/services-full`: commit `4b0f3f2f` for shots 01 to 10, then `81da61d1` (the monitor icon fix) put in over it,
keeping the database, for shots 11 on. Every click and key is a hardware event through QEMU
(`tests/vm_host/host/qclick.py`, `qtype.py`), so it counts as the owner's own; every picture is a QEMU screendump. The
fork was removed afterwards.

Test service (VM only): `tests/vm_host/services/statussvc.py`, a loopback UTCP manual with the tools `status`,
`restart`, `unload` and `stop` and a `GET /status`, every call refused without the bearer token, which it reads from a
file. Its log says "token right" or "token wrong", never the token. The token was a throwaway made for the run, typed
into Settings as hardware keys from a file; it was never on the HUD's command line or in a record.

- `svca`: run by Synapse (program, arguments, stop, status, restart and unload tools), port 8771.
- `svcb` (renamed `svcc`): started by hand in the guest on port 8772, not run by Synapse, status from its status path.

`tests/vm_host/services/svccheck.py` (run in the guest) prints each service record's owner and fields, the sealed
secret files' names, and how many times the token appears in any file under the HUD's `runtime` folder (database, logs,
secrets).

## Steps

| # | Pseudocode step | Result | Evidence |
|---|---|---|---|
| 1 | Settings has a Services group listing the service records | Pass | 01, 02 |
| 2 | Add form: the overlay's fields and help; Enabled is left out (set only by the Services menu); Token shows "Not set" | Pass | 03 |
| 3 | Token typed once, masked, never shown again; the saved row says "Token: set" and the panel status "Disabled, stopped" | Pass | 04, 05, 06 |
| 4 | Added record is the owner's; token sealed with DPAPI under `setting.services/<name>/token`; never in a record or log | Pass | svccheck: `service.svca owner … token_secret setting.services/svca/token`, sealed `setting.services_svca_token.bin`, token found in runtime files: 0 |
| 5 | A service with a token reached end to end | Pass | statussvc log: every call (status, restart, unload, stop) "token right", none "token wrong" |
| 6 | the owner's Enable acts at once; starts it; Disable and Restart offered | Pass | 07, 08 ("Enabled, running (pid 1208)") |
| 7 | Status from its status tool: `<state> · <version> · up <duration> · <detail>`, "Run by Synapse: <state>", up to 3 "<model> on <gpu>" | Pass | 09, 10 ("ok · 1.0.0 · up 35 s · serving · Run by Synapse: running · tiny-model on Test GPU") |
| 8 | At service start every enabled service is started | Pass | 11 (HUD restarted, svca running again) |
| 9 | Monitor Restart and Unload shown when the record names restart_tool / unload_tool | Pass | 11 (both icons on svca's row) |
| 10 | Unload click: ask in the overlay's words with what it has loaded; notice "Waiting for your approval: unload svca." | Pass | 12 |
| 11 | On Approve the unload tool is called; notice "Unload svca: done."; the model is gone | Pass | 13 |
| 12 | Restart click: asked; on Approve its own restart tool is called; "Restart svca: done." | Pass | 14, 15 ("up 6 s · restarted 1 times") |
| 13 | Services panel Restart asks "with its stop tool stop … starts <program line>"; on Approve stopped and started again | Pass | 16, 17, 18 (new pid 912) |
| 14 | services_list: name, runs, enabled, state, reason, doing, offers, last_request; never a token, path or command line | Pass | agent call in the guest: offers and `last_request "Restart svca: done."`, no token, path or command line |
| 15 | service_request disable: ask in the panel's Disable words; the owner approves (hardware click); `answer` gives the grant; called again with it, done | Pass | 19, 20 (panel "Disabled, stopped") |
| 16 | service_request disable again while disabled: `unchanged`, no ask | Pass | agent call reply `{"status": "unchanged"}` |
| 17 | service_request enable is asked too (the owner's own Enable is not): "Enable svca: Synapse starts it now and again whenever Synapse starts." | Pass | 21 |
| 18 | Deny: nothing happens | Pass | 21; `answer` gives "refused", svca stays disabled |
| 19 | Second service with a status path, added by hand typing (token typed once) | Pass | 22 to 26 ("Token: set", "Status path: /status") |
| 20 | Status from its status path: a GET on its own loopback host and port with "Authorization: Bearer <its token>" | Pass | 28 (svcb "ok · 1.0.0 · up 17 min · serving · tiny-model on Test GPU"); svcb log `GET /status token right` every refresh, 0 "token wrong" |
| 21 | A service Synapse does not run and with no restart/unload tool has no monitor controls | Pass | 28 |
| 22 | A disabled run service: "down (not answering on its port)", "Run by Synapse: stopped" | Pass | 28 (svca) |
| 23 | Edit: the form keeps the token without showing it ("Set: leave empty to keep it") | Pass | 29, 30 |
| 24 | Rename: the sealed token moves with the row; status still read with it | Pass | 31; svccheck `name svcc, token_secret setting.services/svcc/token`, sealed `setting.services_svcc_token.bin` only (svcb's gone); 32 (svcc ok), log "token right" |
| 25 | Remove asks for a second click; the row goes and its sealed token is deleted | Pass | 34 ("Remove svcc? Click again to confirm"), 35; svccheck sealed `['setting.services_svca_token.bin']` |
| 26 | The token is never in a record, log or the database | Pass | final svccheck: token found in runtime files: 0 |

## Built, not seen here

- "stopping" / "starting" while an approved Disable or Restart runs: each stop took under a second.
- The 600 s ask expiry: not waited out. The words and the expiry are the permission engine's, unchanged.
- "<name> no longer offers <tool>" after an approve: covered by `tests/test_services_full.py` only.
- An agent's generic `create` of a service record is asked first and gets no secret: covered by
  `tests/test_services_full.py` (`AgentTools`), not driven in the VM.
- The monitor's Logs tab and the Kept items group: not built (they belong to other parts); `log_file` and `kept` are
  kept on the record for them.

## Seen on the way, not part of this work

- Shot 27: reopening the stack monitor first showed the page it had when it was last shut (svca "up 22 s", Synapse "up
  1 min", the Services count 3) until the next refresh drew the live one (28). Not traced; logged here.

## Fixed during the run

- A long row value squeezed the row's name to a letter a line (seen on the 2f256db8 build): fixed in `draw.css` and by
  cutting the row text at `text_max` 200 (the overlay's `ROW_TEXT_MAX`).
- The monitor's Restart and Unload icons were not sent to the page and drew as overflowing words: fixed in
  `drawing.py` (81da61d1), with a regression test that fails without it.
