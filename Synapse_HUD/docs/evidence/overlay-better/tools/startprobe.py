"""VM-only probe (never committed into the app): how long the HUD's start-up stages take before any window, on a copy
of its runtime folder. Prints seconds for: imports, build() (store, seed, services), and the program scan the host runs
before its first draw (Host.scan_programs)."""
import shutil, sys, time
from pathlib import Path
sys.path.insert(0, "C:/hud/app")
t0 = time.perf_counter()
from synapse_hud.service import build
from synapse_hud.host.host import Host  # noqa: F401
t1 = time.perf_counter()
rt = Path("C:/hud/rtcopy")
shutil.rmtree(rt, ignore_errors=True)
shutil.copytree("C:/hud/app/runtime", rt, ignore=shutil.ignore_patterns("*.log*", "service.json"))
t2 = time.perf_counter()
store, services, server, parts = build(rt, port=0)
t3 = time.perf_counter()
print({"imports_s": round(t1 - t0, 2), "build_s": round(t3 - t2, 2)})
server.close(); services.close(); store.close()
if "--profile" in sys.argv:
    import cProfile, pstats
    shutil.rmtree(rt, ignore_errors=True)
    shutil.copytree("C:/hud/app/runtime", rt, ignore=shutil.ignore_patterns("*.log*", "service.json"))
    pr = cProfile.Profile(); pr.enable()
    store, services, server, parts = build(rt, port=0)
    pr.disable()
    pstats.Stats(pr).sort_stats("cumulative").print_stats(28)
    server.close(); services.close(); store.close()
