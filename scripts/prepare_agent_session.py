import argparse
from pathlib import Path
import re


def write_missing(root, path, content):
    if not path.resolve().is_relative_to(root):
        raise ValueError("Session output is outside the checkout")
    if path.exists() or path.is_symlink():
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        stream = path.open("x", encoding="utf-8", newline="\n")
    except FileExistsError:
        return False
    try:
        with stream:
            stream.write(content)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return True


def skill_adapter(root, source):
    text = source.read_text(encoding="utf-8")
    parts = text.split("---", 2)
    if not text.startswith("---\n") or len(parts) != 3:
        raise ValueError("Skill source has no metadata header")
    relative = source.relative_to(root).as_posix()
    return ("---" + parts[1] + "---\n\n"
            "Read and follow the maintained skill source: "
            "[" + source.parent.name + "](../../../" + relative + ").\n\n"
            "Project and explicit session restrictions remain applicable.\n")


def prepare(root, project):
    root = Path(root).resolve()
    if not re.fullmatch(r"[A-Za-z0-9_-]+", project):
        raise ValueError("Invalid project folder")
    folder = root / project
    if not folder.is_dir() or not folder.resolve().is_relative_to(root):
        raise ValueError("Project is not inside the checkout")
    entry = folder / "CLAUDE.md"
    if not entry.is_file():
        raise ValueError("Project has no instruction entry point")
    written = 0
    selected = ("# Checkout for " + project + "\n\n"
                "Work in the " + project + "/ folder for this project. "
                "Other project paths remain outside scope unless explicitly authorized.\n\n"
                "@../" + project + "/CLAUDE.md\n")
    written += write_missing(root, root / ".claude/project-instructions.md", selected)
    settings = folder / ".claude/settings.json"
    if settings.is_file():
        text = settings.read_text(encoding="utf-8")
        text = text.replace("$CLAUDE_PROJECT_DIR/", "$CLAUDE_PROJECT_DIR/" + project + "/")
        written += write_missing(root, root / ".claude/settings.json", text)
    sources = {}
    for directory in [root / ".agents/skills", folder / ".agents/skills", folder / ".claude/skills"]:
        if directory.is_dir():
            for source in sorted(directory.glob("*/SKILL.md")):
                if not source.resolve().is_relative_to(root):
                    raise ValueError("Skill source is outside the checkout")
                sources[source.parent.name] = source
    for name, source in sources.items():
        if not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise ValueError("Invalid skill folder")
        output = root / ".claude/skills" / name / "SKILL.md"
        written += write_missing(root, output, skill_adapter(root, source))
    return written


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--project", required=True)
    args = parser.parse_args()
    try:
        written = prepare(args.root, args.project)
    except (ValueError, OSError) as error:
        parser.exit(1, "Session preparation failed: " + str(error) + "\n")
    print("Prepared " + str(written) + " missing session files for " + args.project)


if __name__ == "__main__":
    main()
