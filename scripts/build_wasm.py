#!/usr/bin/env python3
# trace: BRN-0007 REQ-0024 ARC-0009 ARC-0014 IMP-0010 BRN-0025 BRN-0010 BRN-0011 BRN-0013 BRN-0015 BRN-0016 BRN-0019 BRN-0021 BRN-0027 BRN-0030 BRN-0023 BRN-0024 BRN-0039 BRN-0012 BRN-0038 REQ-0025
"""Build the compiler's WebAssembly module reproducibly: the same source gives the same bytes in any checkout.

Usage: python scripts/build_wasm.py [cargo build arguments ...]

Runs `cargo build -p capsule-compiler-wasm --target wasm32-unknown-unknown --release --offline` from the
repository root, with any arguments given passed on to cargo unchanged. A plain release build embeds two absolute
paths in the panic locations it keeps: the checkout's, because cargo compiles the vendored crates from
<root>/vendor/crates/..., and the toolchain's (`rustc --print sysroot`). The build's rustflags remap both:

    --remap-path-prefix=<repository root>=.
    --remap-path-prefix=<rustc sysroot>=/rustc

They are passed as CARGO_ENCODED_RUSTFLAGS (RUSTFLAGS's form that keeps a path with spaces whole) and replace any
rustflags from the environment. With --target given, cargo applies them to the wasm target only, so native builds
keep their cache. The remaps alone still leave the module's name section, whose symbol names carry hashes that
differ between checkouts, so the build also passes `--config profile.release.strip="symbols"`, which drops it. That
setting applies to this build only; native capc keeps its symbols. The module is
target/wasm32-unknown-unknown/release/capsule_compiler_wasm.wasm. Every child process starts hidden.
"""
import os
from pathlib import Path
import subprocess
import sys

HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # never open a console window on Windows
ROOT = Path(__file__).resolve().parents[1]
COMMAND = ["cargo", "build", "-p", "capsule-compiler-wasm", "--target", "wasm32-unknown-unknown", "--release", "--offline",
           "--config", 'profile.release.strip="symbols"']


def rustflags(root, sysroot):
    """The encoded rustflags remapping the checkout to `.` and the toolchain's sysroot to `/rustc`."""
    return "\x1f".join([f"--remap-path-prefix={root}=.", f"--remap-path-prefix={sysroot}=/rustc"])


def build(args, root=ROOT):
    """Runs the build and returns cargo's exit code, its output passed through; 2 if rustc or cargo can't start."""
    try:
        sysroot = subprocess.run(["rustc", "--print", "sysroot"], cwd=root, capture_output=True, text=True, check=True,
                                 creationflags=HIDDEN).stdout.strip()
        env = dict(os.environ, CARGO_ENCODED_RUSTFLAGS=rustflags(root, sysroot))
        env.pop("RUSTFLAGS", None)
        result = subprocess.run([*COMMAND, *args], cwd=root, env=env, capture_output=True, text=True, creationflags=HIDDEN)
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"build_wasm: cannot run the toolchain: {error}", file=sys.stderr)
        return 2
    sys.stdout.write(result.stdout)
    sys.stderr.write(result.stderr)
    return result.returncode


if __name__ == "__main__":
    sys.exit(build(sys.argv[1:]))
