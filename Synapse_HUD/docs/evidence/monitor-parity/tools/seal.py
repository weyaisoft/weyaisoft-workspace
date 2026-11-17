"""VM only (docs/evidence/monitor-parity): make a throwaway read token for the T3 stand-in (t3stand.py) in tokfile,
and seal it where each program keeps its T3 read token, with each program's own Secrets (DPAPI, this Windows user):
the HUD's setting.t3_read_token under C:/hud/app/runtime/secrets, the overlay's t3-read-token under
C:/ov/runtime/secrets. The token is never printed.

Run in the guest with the HUD's interpreter: python seal.py C:/hud/t3tok.txt
"""
import secrets
import sys
from pathlib import Path

tokfile = Path(sys.argv[1])
if not tokfile.exists():
    tokfile.write_text(secrets.token_hex(16), encoding="utf-8")
token = tokfile.read_text(encoding="utf-8").strip()
sys.path[:0] = ["C:/hud/app", "C:/ov"]
from synapse_hud.core.settings import Secrets as HudSecrets  # noqa: E402

HudSecrets("C:/hud/app/runtime/secrets").set("setting.t3_read_token", token)
said = ["HUD sealed"]
if Path("C:/ov/synapse_overlay").is_dir():
    from synapse_overlay.settings import Secrets as OverlaySecrets  # noqa: E402
    OverlaySecrets("C:/ov/runtime/secrets").set("t3-read-token", token)
    said.append("overlay sealed")
print(", ".join(said))
