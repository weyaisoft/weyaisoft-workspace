# Evo_Auth

Initialized with Fleet 1.0.0, using JSON planning and working records.

Start with `PRD/README.md` and record the project intent before implementation.
Run the Fleet skill with `--check` to inspect setup (`/fleet` in Claude, `$fleet` in Codex). The PRD adoption remains in progress; generated starter files are not product acceptance or sign-off.

Local hooks provide the records brief and tracking snapshot at SessionStart, request prd-records before stopping with unreviewed changes, and save pending reviews at SessionEnd. See the prd-records skill for the validated review checkpoint. The Jev memory scout is active: it retrieves source-linked context for each prompt and replays it after compaction. It reads `JEV_API_KEY` or `TYPESAFE_API_KEY` from the environment or `.env`, which Fleet copies whole from the machine's master env file; `.env.example` lists its key names without values. Without a key it returns a manual-search notice. The Jev pre-tool guard checks each tool call against the repository rules and denies tools whenever TypeSafe is unavailable, so it stays staged under `.fleet/host-hooks/` unless setup was given `--guard-advisory` or `--guard-block`. Switch it with the Fleet skill's `--adopt` plus `--guard-advisory`, `--guard-block` or `--guard-off`; `--check` reports its state. Never commit `.env`.

`agents.json` sets which sub-agents may run here (the claude preset): each kind of work names its provider, model and effort range. The roadshow-progress mod reads and enforces it; edit it there or by hand.
