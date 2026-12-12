import argparse
import json
import sys

from .stats_projection import build_report
from .stats_reader import StatsError, read_session


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise StatsError("Invalid scorecard arguments; use --help for usage")


def render_text(report):
    lines = []

    def render(value, indent):
        prefix = " " * indent
        if isinstance(value, dict):
            for key, item in value.items():
                label = json.dumps(key, ensure_ascii=True)
                if isinstance(item, (dict, list)) and item:
                    lines.append(prefix + label + ":")
                    render(item, indent + 2)
                else:
                    lines.append(prefix + label + ": " + json.dumps(item, ensure_ascii=True))
        elif isinstance(value, list):
            for index, item in enumerate(value):
                lines.append(prefix + str(index) + ":")
                render(item, indent + 2)
        else:
            lines.append(prefix + json.dumps(value, ensure_ascii=True))

    render(report, 0)
    return "\n".join(lines)


def main(argv=None):
    parser = Parser(description="Read-only local journal scorecard")
    parser.add_argument("--session-dir", required=True, help="Explicit private session directory")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    try:
        args = parser.parse_args(argv)
        report = build_report(read_session(args.session_dir))
        print(json.dumps(report, ensure_ascii=True, indent=2) if args.format == "json" else render_text(report))
        return 0
    except StatsError as error:
        print("Scorecard: " + str(error), file=sys.stderr)
        return 2
    except (ValueError, TypeError, KeyError, OSError, RecursionError):
        print("Scorecard: evidence could not be processed", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("Scorecard: cancelled; source history unchanged", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
