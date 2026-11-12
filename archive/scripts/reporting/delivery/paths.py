# trace: BRN-0002 REQ-0002 ARC-0002 IMP-0002
"""Where the delivery audit reads and writes. Output goes to temp/delivery/ in the checkout running it; transcripts
come from Claude Code's project folder for the repository's main checkout, since sessions run there."""
import os, pathlib, re, subprocess

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = REPO_ROOT / "temp" / "delivery"
RAW = OUT / "raw"
FLAGS = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def claude_project_dir(checkout):
    """Claude Code keeps a project's transcripts under ~/.claude/projects/<path with each non-alphanumeric as '-'>."""
    return pathlib.Path.home() / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(checkout))


def main_checkout(root=REPO_ROOT):
    """The checkout that owns root's Git folder: root itself, or the main checkout when root is a worktree."""
    common = subprocess.run(["git", "-C", str(root), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                            capture_output=True, text=True, check=True, creationflags=FLAGS).stdout.strip()
    return pathlib.Path(common).resolve().parent


def transcripts_dir():
    return claude_project_dir(main_checkout())
