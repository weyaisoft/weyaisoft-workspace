# trace: BRN-0007 REQ-0024 REQ-0025 ARC-0011 ARC-0014 IMP-0009 IMP-0010
# trace: BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0028 BRN-0030 BRN-0038 BRN-0039
"""One serial native check and emit per size, reusing time.py's Windows sampler."""
import argparse
import ctypes
import hashlib
import importlib.util
import json
from pathlib import Path
import platform
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("native_worldgen_timer", Path(__file__).with_name("time.py"))
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)


def memory():
    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
            (k, ctypes.c_uint64) for k in ("total", "available", "commit", "free_commit", "virtual", "free_virtual", "extended")]
    status = Status()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise ctypes.WinError()
    return {"total_physical_bytes": status.total, "available_physical_bytes": status.available,
            "available_commit_bytes": status.free_commit}


def save(directory, result):
    temporary = directory / "capacity.next.json"
    temporary.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    temporary.replace(directory / "capacity.json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--sizes", type=int, nargs="+", default=[500, 1000, 2000, 5000, 10000, 20000, 50000])
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--seed", default="cas-s4")
    args = parser.parse_args()
    if sorted(set(args.sizes)) != args.sizes or args.sizes[0] < 500:
        parser.error("sizes must be increasing, unique, and at least 500")
    directory = args.output.resolve()
    executable = ROOT / "target/release/capc.exe"
    digest = hashlib.sha256(executable.read_bytes()).hexdigest()
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True,
                                   creationflags=subprocess.CREATE_NO_WINDOW).strip()
    utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if args.resume:
        result = json.loads((directory / "capacity.json").read_text(encoding="utf-8"))
        if (result["commit"], result["compiler_sha256"], result["seed"], result["host"]) != (commit, digest, args.seed, platform.node()):
            raise RuntimeError("Resume requires the same commit, compiler, seed and host")
        result.setdefault("resumptions", []).append({"utc": utc, "retained_measurements": len(result["measurements"]),
            "previous_stop": result.pop("stop", None), "previous_failure": result.pop("failure", None)})
    else:
        directory.mkdir(parents=True, exist_ok=False)
        result = {"commit": commit, "compiler_sha256": digest, "seed": args.seed, "utc": utc,
                  "host": platform.node(), "platform": platform.platform(), "memory_at_start": memory(), "measurements": []}
    save(directory, result)
    sizes = list(args.sizes)
    for size in sizes:
        complete = lambda kind: any(e["capsules"] == size and e["kind"] == kind for e in result["measurements"])
        if complete("emit"):
            if size == sizes[-1]:
                sizes.append(size * 2)
            continue
        available = memory()
        previous = [e["peak_working_set_bytes"] / e["capsules"] for e in result["measurements"] if e["kind"] == "emit"]
        estimate = max(previous, default=120000) * size
        if estimate > min(available["available_physical_bytes"], available["available_commit_bytes"]):
            result["stop"] = {"next_capsules": size, "estimated_emit_peak_bytes": estimate, **available,
                "reason": "Next emit estimate exceeds currently available physical/commit memory; no OOM attempted."}
            save(directory, result)
            break
        world = directory / f"world-{size}"
        try:
            if not world.exists():
                native.run(["node", "tools/worldgen/generate.mjs", str(size), str(world), args.seed], directory / f"generate-{size}.log")
            manifest = json.loads((world / "manifest.json").read_text(encoding="utf-8"))
            inputs = [str(world / p) for p in manifest["inputs"]]
            hashes = {Path(p).name: hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in inputs}
            for entry in result["measurements"]:
                if entry["capsules"] == size and entry["input_sha256"] != hashes:
                    raise RuntimeError("Saved input hashes changed")
            for kind in ("check", "emit"):
                if complete(kind):
                    continue
                image = directory / f"image-{size}.json"
                command = [str(executable), kind, "--schemas", str(ROOT / "capsuleer-schemas"), *inputs]
                if kind == "emit":
                    command += ["--output", str(image)]
                measured = native.run(command, directory / f"{kind}-{size}.log")
                entry = {"capsules": size, "kind": kind, **measured, "input_sha256": hashes, "composition": manifest}
                if kind == "emit":
                    entry.update(image_bytes=image.stat().st_size, image_sha256=hashlib.sha256(image.read_bytes()).hexdigest())
                result["measurements"].append(entry)
                save(directory, result)
                print(json.dumps({k: v for k, v in entry.items() if k not in ("composition", "input_sha256")}), flush=True)
        except Exception as error:
            result["failure"] = {"capsules": size, "error": str(error)}
            save(directory, result)
            raise
        if size == sizes[-1]:
            sizes.append(size * 2)


if __name__ == "__main__":
    main()
