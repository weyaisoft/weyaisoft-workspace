"""Issue, list and revoke the tool server's tokens (ARC-0007, REQ-0052). Works while the HUD service is stopped.

  issue NAME --type agent|provider|screen|owner   makes a token, keeps only its SHA-256 in the principal record
        [--answer-to PROVIDER TARGET]              principal.NAME and prints the token this once; --answer-to (for
                                                   example provider.t3 <thread id>, provider.herdr <pane id>) is the
                                                   thread or pane the owner's answers to its asks go to, over the one the agent claims
  list                                             names, types, callers, issue dates and revoked; never a token
  revoke NAME                                      ends the token at once

--runtime DIR works on another runtime folder's database (default runtime/). The token is printed to the console only
and is never written to a file or log; give it to the agent's host as SYNAPSE_HUD_TOKEN.
Run: .venv/Scripts/python.exe scripts/hud_tokens.py list
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from synapse_hud import lifecycle  # noqa: E402
from synapse_hud.core.store import Store, StoreError  # noqa: E402
from synapse_hud.service import tokens  # noqa: E402


def main(argv=None, out=print):
    parser = argparse.ArgumentParser(description="Issue, list and revoke the HUD tool server's tokens.")
    parser.add_argument("--runtime", type=Path, default=lifecycle.RUNTIME)
    sub = parser.add_subparsers(dest="command", required=True)
    issue = sub.add_parser("issue")
    issue.add_argument("name")
    issue.add_argument("--type", choices=tokens.TYPES, default="agent")
    issue.add_argument("--answer-to", nargs=2, metavar=("PROVIDER", "TARGET"))
    sub.add_parser("list")
    revoke = sub.add_parser("revoke")
    revoke.add_argument("name")
    args = parser.parse_args(argv)
    with Store(args.runtime / "hud.db", assets=args.runtime / "assets") as store:
        store.load_seed()
        try:
            if args.command == "issue":
                answer_to = dict(zip(("provider", "target"), args.answer_to)) if args.answer_to else None
                token = tokens.issue(store, args.name, args.type, answer_to=answer_to)
                out(f"issued principal.{args.name} ({args.type}); its token, shown this once:")
                out(token)
            elif args.command == "revoke":
                tokens.revoke(store, args.name)
                out(f"revoked principal.{args.name}")
            else:
                for row in tokens.listing(store):
                    out(f"{row['name']}\t{row['type']}\t{row['caller']}\tissued {row['issued'] or '-'}\t"
                        f"{'revoked' if row['revoked'] else 'live'}")
        except StoreError as e:
            out(str(e))
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
