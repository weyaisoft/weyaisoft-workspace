# trace: BRN-0007 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0023 BRN-0024 BRN-0025 BRN-0027 BRN-0030 BRN-0038 BRN-0039 REQ-0007 REQ-0024 REQ-0025 REQ-0030 REQ-0031 REQ-0036 ARC-0014 IMP-0010
"""Time fresh native capc processes serially, using only Python's standard library."""
import argparse
import ctypes
import hashlib
import json
import os
from pathlib import Path
import platform
import statistics
import subprocess
import time

ROOT = Path(__file__).resolve().parents[2]
SIZES = (500, 1000, 2000, 5000, 10000)

if os.name == "nt":
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (name, ctypes.c_size_t) for name in (
                "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
                "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage",
                "PagefileUsage", "PeakPagefileUsage")]

    memory_info = ctypes.WinDLL("psapi", use_last_error=True).GetProcessMemoryInfo
    memory_info.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
    memory_info.restype = wintypes.BOOL


def run(command, log):
    """Retain refusals and stop at the first failed process. Children always start hidden."""
    if os.name != "nt":
        raise RuntimeError("Peak-working-set measurements require Windows; run on the ticket's PC.")
    with log.open("w", encoding="utf-8") as output:
        start = time.perf_counter()
        child = subprocess.Popen(command, cwd=ROOT, stdout=output, stderr=subprocess.STDOUT,
                                 creationflags=subprocess.CREATE_NO_WINDOW)
        peak = 0
        try:
            while True:
                counters = Counters()
                counters.cb = ctypes.sizeof(counters)
                if memory_info(int(child._handle), ctypes.byref(counters), counters.cb):
                    peak = max(peak, counters.PeakWorkingSetSize)
                elif child.poll() is None:
                    raise ctypes.WinError(ctypes.get_last_error())
                if child.poll() is not None:
                    break
                time.sleep(0.01)
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait()
        elapsed = time.perf_counter() - start
    if child.returncode:
        raise RuntimeError(f"exit {child.returncode}: {command}\n{log.read_text(encoding='utf-8')}")
    if not peak:
        raise RuntimeError(f"No memory measurement: {command}")
    return {"wall_seconds": elapsed, "peak_working_set_bytes": peak}


def save(directory, result):
    # Persist every completed trial, so an interrupted multi-minute emission does not lose earlier runs.
    temporary = directory / "results.next.json"
    temporary.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    temporary.replace(directory / "results.json")
    rows = []
    for entry in result["measurements"]:
        if len(entry["trials"]) != 3:
            continue
        entry["median_wall_seconds"] = statistics.median(t["wall_seconds"] for t in entry["trials"])
        entry["peak_working_set_bytes"] = max(t["peak_working_set_bytes"] for t in entry["trials"])
        rows.append(f"| {entry['capsules']:,} | {entry['workload']} | {entry['median_wall_seconds']:.3f} | "
                    f"{entry['peak_working_set_bytes'] / 2**20:.1f} | {entry.get('image_bytes') or '—'} |")
    (directory / "results.md").write_text(
        f"Native capc release build, {result['commit']}, seed {result['seed']}. Three fresh processes per row.\n\n"
        "| Capsules (baseline included) | Workload | Median wall s | Peak working set MiB | Image bytes |\n"
        "|---:|---|---:|---:|---:|\n" + "\n".join(rows) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new results directory, normally under temp/")
    parser.add_argument("--capc", type=Path, default=ROOT / "target/release/capc.exe")
    parser.add_argument("--seed", default="cas-s4")
    parser.add_argument("--resume", action="store_true", help="keep completed trials from this directory")
    options = parser.parse_args()
    directory, executable = options.output.resolve(), options.capc.resolve()
    if not executable.is_file():
        raise RuntimeError("Build first: cargo build --release --offline -p capsule-compiler --bin capc")
    binary_hash = hashlib.sha256(executable.read_bytes()).hexdigest()
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT,
                       creationflags=subprocess.CREATE_NO_WINDOW, text=True).strip()
    commit = git("rev-parse", "HEAD")
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if options.resume:
        result = json.loads((directory / "results.json").read_text(encoding="utf-8"))
        if (result["commit"], result["compiler_sha256"], result["seed"], result["host"]) != (commit, binary_hash, options.seed, platform.node()):
            raise RuntimeError("Resume requires the same commit, executable, seed and host")
        result.setdefault("resumptions", []).append({"utc": now, "retained_trials": sum(len(e["trials"]) for e in result["measurements"])})
    else:
        directory.mkdir(parents=True, exist_ok=False)
        result = {"commit": commit, "compiler_sha256": binary_hash, "utc_started": now,
                  "host": platform.node(), "platform": platform.platform(), "processor": platform.processor(),
                  "seed": options.seed, "memory": "Windows kernel PeakWorkingSetSize, sampled every 10 ms; maximum of three runs",
                  "runs": 3, "measurements": []}
    save(directory, result)
    for size in SIZES:
        world = directory / f"world-{size}"
        if not world.exists():
            run(["node", "tools/worldgen/generate.mjs", str(size), str(world), options.seed], directory / f"generate-{size}.log")
        manifest = json.loads((world / "manifest.json").read_text(encoding="utf-8"))
        inputs = [str(world / p) for p in manifest["inputs"]]
        change = str(world / "change-ten.json")
        fingerprints = {Path(p).name: hashlib.sha256(Path(p).read_bytes()).hexdigest()
                        for p in [*inputs, change, str(world / "manifest.json")]}
        prior = result.setdefault("world_hashes", {}).get(str(size))
        if prior is not None and prior != fingerprints:
            raise RuntimeError(f"Inputs changed since the saved measurements at N={size}")
        result["world_hashes"][str(size)] = fingerprints
        save(directory, result)
        workloads = [("check", inputs), ("emit", inputs)]
        if size == 2000:
            workloads.append(("check+ten", [*inputs, change]))
        if any(not any(e["capsules"] == size and e["workload"] == kind and len(e["trials"]) == 3 for e in result["measurements"]) for kind, _ in workloads):
            suffix = "-resume" if options.resume else ""
            # The untimed check of the world with its trial, before any timed run (capc's, since ticket 2685).
            run([str(executable), "check", "--schemas", str(ROOT / "capsuleer-schemas"), *inputs, change], directory / f"reference-{size}{suffix}.log")
        for kind, files in workloads:
            entry = next((e for e in result["measurements"] if e["capsules"] == size and e["workload"] == kind), None)
            if entry is None:
                entry = {"capsules": size, "workload": kind, "world": manifest, "trials": [], "image_bytes": None, "image_sha256": None}
                result["measurements"].append(entry)
            image = directory / f"image-{size}.json"
            for trial in range(len(entry["trials"]) + 1, 4):
                command = [str(executable), "emit" if kind == "emit" else "check", "--schemas", str(ROOT / "capsuleer-schemas"), *files]
                if kind == "emit":
                    command += ["--output", str(image)]
                suffix = "-resume" if options.resume else ""
                measured = run(command, directory / f"{kind}-{size}-{trial}{suffix}.log")
                if kind == "emit":
                    image_hash = hashlib.sha256(image.read_bytes()).hexdigest()
                    if entry["image_sha256"] is not None and entry["image_sha256"] != image_hash:
                        raise RuntimeError(f"Non-deterministic image at N={size}")
                    entry["image_sha256"] = image_hash
                    entry["image_bytes"] = measured["image_bytes"] = image.stat().st_size
                    count = len(json.loads(image.read_text(encoding="utf-8"))["capsules"])
                    if count != size:
                        raise RuntimeError(f"N={size} emitted {count} capsules")
                entry["trials"].append(measured)
                if len(entry["trials"]) == 3:
                    entry["median_wall_seconds"] = statistics.median(t["wall_seconds"] for t in entry["trials"])
                    entry["peak_working_set_bytes"] = max(t["peak_working_set_bytes"] for t in entry["trials"])
                save(directory, result)
                print(f"N={size} {kind} {trial}/3: {measured}", flush=True)
    print(f"Results: {directory / 'results.md'}", flush=True)


if __name__ == "__main__":
    main()
