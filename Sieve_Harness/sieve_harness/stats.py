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
    parser.add_argument("--report-version", choices=("1", "2"), default="1")
    parser.add_argument("--diagnostics", action="store_true")
    parser.add_argument("--evaluation")
    try:
        args = parser.parse_args(argv)
        snapshot = read_session(args.session_dir)
        if args.report_version == "2":
            from .operational_stats import build_report as operational_report
            report = operational_report(snapshot)
        else:
            report = build_report(snapshot)
        if args.evaluation:
            if args.report_version != "2":
                raise StatsError("Evaluation links require report version 2")
            from pathlib import Path
            from .contracts import strict_json
            from .operational_stats import attach_evaluation
            attach_evaluation(report, strict_json(Path(args.evaluation).read_text()))
        if args.diagnostics:
            if args.report_version != "2":
                raise StatsError("Diagnostics require report version 2")
            from .diagnostics import findings
            report["diagnostics"] = findings(report, snapshot)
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
