"""Build Synapse Screen, the app for screens with no browser, into runtime/tools for the screens service, ported from
Synapse_Overlay's scripts/build_screen_app.py.

  python scripts/build_screen_app.py                  build for the tool server's port (the config record's)
  python scripts/build_screen_app.py --port N         build for another port
  python scripts/build_screen_app.py --runtime DIR    another runtime folder (a test's or a worktree's)
  python scripts/build_screen_app.py --key-dir DIR    keep the signing key elsewhere (default <runtime>/screen-app)

The port is the tool server's: the config.service record in <runtime>/hud.db when that store has it (the owner's value),
else the shipped data/seed/config/service.json. The same package as the overlay's build (com.synapse.screen), so this
build replaces the retired overlay's copy on a screen (screens/app.py uninstalls a copy signed with another key).

No Gradle. The tools are fetched once into runtime/tools/screen-build, each pinned by URL, size and SHA-256 and refused
before unpacking if it is anything else: Eclipse Temurin JDK 17.0.21+9, Android build-tools 34 and platform 34 (the
overlay's pins; Temurin publishes the SHA-256, and the SHA-1 values Google's repository2-3.xml lists match the files
pinned here). Then: aapt2 links android/screen/AndroidManifest.xml, javac compiles the sources with a generated
Config.java naming the port and the hosts and network the app may load pages from (the screen list's
screens_remote, issue 335: localhost and the tailnet address it is paired with), the URL rule is checked on this PC (check/AllowedCheck.java), d8 makes the dex, zipalign
aligns it and apksigner signs and verifies it. The APK goes to runtime/tools/synapse-screen.apk with
synapse-screen.json (package, version name, port, SHA-256) beside it; the service installs only that file, and only
when it was built for its port. The version name carries a digest of the sources and the port, so the service replaces
a screen's copy whenever either changes.

The signing key is a PKCS12 file in the runtime folder (git-ignored, never committed), made on the first build; its
random password is kept beside it encrypted with DPAPI for this user, and reaches keytool and apksigner only through an
environment variable, never an argument or the output. A key folder elsewhere in the repo is refused. Every tool runs
hidden (CREATE_NO_WINDOW). Writes only runtime/tools and the key folder.
"""
from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from synapse_hud.core.screens.adb import AdbError, unpack  # noqa: E402
from synapse_hud.core.screens.app import APK, APP, INFO  # noqa: E402
from synapse_hud.core.store import SEED  # noqa: E402

CREATE_NO_WINDOW = 0x08000000
SOURCE = ROOT / "android" / "screen"
RUNTIME = ROOT / "runtime"
# The git repository this folder is in: the monorepo's top, one above ROOT, so a key folder beside Synapse_HUD/ is in it.
REPO = next((p for p in (ROOT, *ROOT.parents) if (p / ".git").exists()), ROOT)
VERSION, VERSION_CODE = "1.0", 2
MIN_SDK, TARGET_SDK = 26, 34
PASS_VAR = "SYNAPSE_SCREEN_KEY_PASS"
ENTROPY = b"synapse-screen-signing-key"
PINS = {
    "jdk": {"url": "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21%2B9/"
                   "OpenJDK17U-jdk_x64_windows_hotspot_17.0.21_9.zip",
            "size": 191_117_380, "sha256": "98518ecf554465057ee5509462631deeee374bc368c12a411d225cd29381f84b",
            "top": "jdk-17.0.21+9"},
    "build-tools": {"url": "https://dl.google.com/android/repository/build-tools_r34-windows.zip",
                    "size": 58_253_258, "sha256": "9be665ad74ef22bf0e489b37db465074484df79b95f26d759945d5c25a47b326",
                    "top": "android-14"},
    "platform": {"url": "https://dl.google.com/android/repository/platform-34-ext7_r03.zip",
                 "size": 63_180_081, "sha256": "16fdb74c55e59ae3ef52def135aec713508467bd56d7dabcd8c9be31fa8b20f3",
                 "top": "android-34"},
}


class BuildError(RuntimeError):
    pass


def service_port(runtime):
    """The tool server's port as the service reads it: the config record in runtime/hud.db when that store holds one,
    else the shipped seed record."""
    from synapse_hud.core.store import Store, StoreError
    from synapse_hud.service.server import CONFIG, ConfigError, config
    db = Path(runtime) / "hud.db"
    if db.is_file():
        try:
            with Store(db, assets=Path(runtime) / "assets") as store:
                return config(store)["port"]
        except ConfigError:
            pass
        except StoreError as e:
            raise BuildError(f"{db} cannot be read: {e}") from None
    record = json.loads((SEED / "config" / "service.json").read_text(encoding="utf-8"))
    if record.get("id") != CONFIG:
        raise BuildError(f"data/seed/config/service.json is not the {CONFIG} record")
    return record["fields"]["port"]


def app_rules(runtime):
    """The hosts and networks Synapse Screen may load pages from (issue 335): the screen list's screens_remote, its
    app_hosts and network, as the service reads them (the owner's value in runtime/hud.db when that store holds the
    screen list, else the shipped kind's default). Each checked here, so only a plain host name or an IPv4 network
    reaches the generated Java."""
    from synapse_hud.core.store import Store, StoreError
    from synapse_hud.core.tree import Tree
    rules = None
    db = Path(runtime) / "hud.db"
    if db.is_file():
        try:
            with Store(db, assets=Path(runtime) / "assets") as store:
                holders = sorted(store.nodes("screen_list"), key=lambda n: n["id"])
                if holders:
                    rules = Tree(store).settings(holders[0]["id"])["values"].get("screens_remote")
        except StoreError as e:
            raise BuildError(f"{db} cannot be read: {e}") from None
    if rules is None:
        kind = json.loads((SEED / "kinds" / "screen_list.json").read_text(encoding="utf-8"))
        rules = kind["fields"]["default_settings"]["screens_remote"]
    hosts, networks = list(rules["app_hosts"]), [rules["network"]]
    for host in hosts:
        if not (isinstance(host, str) and re.fullmatch(r"[a-z0-9]([a-z0-9.-]{0,61}[a-z0-9])?", host)):
            raise BuildError("an app host is a lower-case host name")
    for net in networks:
        try:
            parsed = ipaddress.IPv4Network(net, strict=True)
        except (ValueError, TypeError):
            raise BuildError("the network is an IPv4 network such as 100.64.0.0/10") from None
        if parsed.prefixlen == 0:
            raise BuildError("the network is never every address")
    return {"hosts": hosts, "networks": networks}


def fetch(name, pin, kit, urlopen=urllib.request.urlopen):
    """kit/name: the pinned zip's top folder, downloaded, checked and unpacked once (a .pinned file names the hash)."""
    dest, marker = kit / name, kit / f"{name}.pinned"
    if dest.is_dir() and marker.is_file() and marker.read_text(encoding="ascii").strip() == pin["sha256"]:
        return dest
    kit.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=kit, prefix=f".{name}-") as scratch:
        scratch = Path(scratch)
        zip_path, digest, size = scratch / "download.zip", hashlib.sha256(), 0
        with urlopen(pin["url"], timeout=60) as reply, open(zip_path, "wb") as out:
            while chunk := reply.read(1 << 16):
                size += len(chunk)
                if size > pin["size"]:
                    raise BuildError(f"{name}: the download is larger than the pinned {pin['size']} bytes")
                digest.update(chunk)
                out.write(chunk)
        if size != pin["size"] or digest.hexdigest() != pin["sha256"]:
            raise BuildError(f"{name}: the download is not the pinned file (size {size}, sha256 "
                             f"{digest.hexdigest()[:16]}...)")
        try:
            unpack(zip_path, scratch / "unpacked")
        except AdbError as e:
            raise BuildError(f"{name}: {e}") from None
        top = scratch / "unpacked" / pin["top"]
        if not top.is_dir():
            raise BuildError(f"{name}: the download has no {pin['top']} folder")
        marker.unlink(missing_ok=True)
        if dest.exists():
            shutil.rmtree(dest)
        os.replace(top, dest)
    marker.write_text(pin["sha256"] + "\n", encoding="ascii")
    return dest


def toolchain(tools, urlopen=urllib.request.urlopen):
    """{name: path} of the tools the build runs, fetching what is missing."""
    kit = Path(tools) / "screen-build"
    jdk, bt, platform = (fetch(name, PINS[name], kit, urlopen) for name in ("jdk", "build-tools", "platform"))
    paths = {"java": jdk / "bin" / "java.exe", "javac": jdk / "bin" / "javac.exe", "keytool": jdk / "bin" / "keytool.exe",
             "aapt2": bt / "aapt2.exe", "zipalign": bt / "zipalign.exe", "d8": bt / "lib" / "d8.jar",
             "apksigner": bt / "lib" / "apksigner.jar", "android": platform / "android.jar"}
    missing = [n for n, p in paths.items() if not p.is_file()]
    if missing:
        raise BuildError(f"the toolchain in {kit} has no {', '.join(missing)}; delete that folder to fetch it again")
    return paths


def sources(src=SOURCE):
    """The app's own files: the manifest and its Java sources (not the check), sorted."""
    return [src / "AndroidManifest.xml", *sorted((src / "src").rglob("*.java"))]


def version_name(port, src=SOURCE, rules=None):
    """VERSION, the port and a digest of the sources (line ends as LF), the port and the app's hosts and networks
    (app_rules; runtime/'s when not given): it changes when any does."""
    rules = app_rules(RUNTIME) if rules is None else rules
    digest = hashlib.sha256(f"port {port}\nhosts {' '.join(rules['hosts'])}\nnetworks {' '.join(rules['networks'])}\n"
                            .encode("ascii"))
    for path in [*sources(src), *sorted((src / "check").rglob("*.java"))]:
        digest.update(path.relative_to(src).as_posix().encode("utf-8") + b"\0")
        digest.update(path.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return f"{VERSION} port {port} {digest.hexdigest()[:12]}"


def config_java(port, rules):
    """Config.java: the port, and the hosts and networks app_rules checked (issue 335)."""
    if type(port) is not int or not 1 <= port <= 65535:
        raise BuildError("the port is a whole number from 1 to 65535")
    hosts = ", ".join(f'"{h}"' for h in rules["hosts"])
    networks = ", ".join(f'"{n}"' for n in rules["networks"])
    return ("package com.synapse.screen;\n\n"
            "/** Written by scripts/build_screen_app.py: the service port this build loads pages from, the host names it\n"
            " *  loads them on (the HUD's screens_remote app_hosts) and the networks a paired tailnet address must be in\n"
            " *  (its network). */\n"
            f"final class Config {{\n    static final int PORT = {port};\n"
            f"    static final String[] HOSTS = {{{hosts}}};\n    static final String[] NETWORKS = {{{networks}}};\n\n"
            "    private Config() {\n    }\n}\n")


def run(argv, env=None):
    """Run one tool hidden; its output, or BuildError naming the tool and the end of what it said."""
    try:
        done = subprocess.run([str(a) for a in argv], capture_output=True, text=True, encoding="utf-8",
                              errors="replace", shell=False, stdin=subprocess.DEVNULL, env=env, timeout=600,
                              creationflags=CREATE_NO_WINDOW)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise BuildError(f"{Path(str(argv[0])).name} could not run: {type(e).__name__}") from None
    if done.returncode != 0:
        said = (done.stderr.strip() or done.stdout.strip())[-600:]
        raise BuildError(f"{Path(str(argv[0])).name} failed ({done.returncode}): {said}")
    return done.stdout


def signing_key(key_dir, keytool, run=run):
    """(keystore path, password) of the signing key in key_dir, making it on the first build. BuildError when key_dir
    is inside the git repository (the monorepo, not only Synapse_HUD/) but not under the git-ignored runtime/, or only
    one of the key and its sealed password is there."""
    from synapse_hud.core.settings import _dpapi  # Windows DPAPI for this user, as Settings' secrets use.
    key_dir = Path(key_dir).resolve()
    if (key_dir == REPO or REPO in key_dir.parents) and not (RUNTIME in key_dir.parents or key_dir == RUNTIME):
        raise BuildError("the signing key is kept in runtime/ (git-ignored) or outside the repo; give --key-dir one")
    store, sealed = key_dir / "signing.p12", key_dir / "signing.pass"
    if store.is_file() and sealed.is_file():
        try:
            return store, _dpapi(False, sealed.read_bytes(), ENTROPY).decode("ascii")
        except (OSError, UnicodeDecodeError):
            raise BuildError(f"the signing key's password in {key_dir} cannot be read by this Windows user") from None
    if store.exists() or sealed.exists():
        raise BuildError(f"{key_dir} has only one of signing.p12 and signing.pass. Restore the other; a new key means "
                         f"every screen's copy is replaced on its next install")
    key_dir.mkdir(parents=True, exist_ok=True)
    password = secrets.token_urlsafe(32)
    new_store, new_sealed = key_dir / "signing.p12.new", key_dir / "signing.pass.new"
    new_store.unlink(missing_ok=True)
    run([keytool, "-genkeypair", "-keystore", new_store, "-storetype", "PKCS12", "-storepass:env", PASS_VAR,
         "-keypass:env", PASS_VAR, "-alias", "screen", "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000",
         "-dname", "CN=Synapse Screen"], env={**os.environ, PASS_VAR: password})
    new_sealed.write_bytes(_dpapi(True, password.encode("ascii"), ENTROPY))
    os.replace(new_sealed, sealed)
    os.replace(new_store, store)
    return store, password


def build(runtime, port, key_dir, urlopen=urllib.request.urlopen, run=run, out=print, src=SOURCE):
    """Build and sign the app for port into runtime/tools. Returns the record written beside the APK."""
    tools = Path(runtime) / "tools"
    rules = app_rules(runtime)
    config, name = config_java(port, rules), version_name(port, src, rules)  # Refused before anything is fetched.
    kit = toolchain(tools, urlopen)
    store, password = signing_key(key_dir, kit["keytool"], run)
    with tempfile.TemporaryDirectory(dir=tools, prefix=".screen-build-") as work:
        work = Path(work)
        gen = work / "gen" / "Config.java"
        gen.parent.mkdir(parents=True)
        gen.write_text(config, encoding="utf-8")
        java = [p for p in sources(src) if p.suffix == ".java"]
        check = work / "check"  # The URL rule, run on this PC first.
        run([kit["javac"], "-encoding", "UTF-8", "-nowarn", "-d", check, gen, src / "src" / "com" / "synapse" /
             "screen" / "Allowed.java", *sorted((src / "check").glob("*.java"))])
        out(run([kit["java"], "-cp", check, "com.synapse.screen.AllowedCheck"]).strip())
        run([kit["aapt2"], "link", "-o", work / "base.apk", "--manifest", src / "AndroidManifest.xml",
             "-I", kit["android"], "--min-sdk-version", MIN_SDK, "--target-sdk-version", TARGET_SDK,
             "--version-code", VERSION_CODE, "--version-name", name])
        classes = work / "classes"
        run([kit["javac"], "-encoding", "UTF-8", "-source", "8", "-target", "8", "-bootclasspath", kit["android"],
             "-nowarn", "-Xlint:-options", "-d", classes, gen, *java])
        (work / "dex").mkdir()
        run([kit["java"], "-cp", kit["d8"], "com.android.tools.r8.D8", "--release", "--lib", kit["android"],
             "--min-api", MIN_SDK, "--output", work / "dex", *sorted(classes.rglob("*.class"))])
        shutil.copy(work / "base.apk", work / "unsigned.apk")
        with zipfile.ZipFile(work / "unsigned.apk", "a") as z:  # Stored, as the overlay's copy that ran on the TVs.
            z.write(work / "dex" / "classes.dex", "classes.dex")
        run([kit["zipalign"], "-f", "-p", "4", work / "unsigned.apk", work / "aligned.apk"])
        signed, env = work / "signed.apk", {**os.environ, PASS_VAR: password}
        run([kit["java"], "-jar", kit["apksigner"], "sign", "--ks", store, "--ks-pass", f"env:{PASS_VAR}",
             "--ks-key-alias", "screen", "--out", signed, work / "aligned.apk"], env=env)
        run([kit["java"], "-jar", kit["apksigner"], "verify", signed])
        record = {"package": APP, "version_name": name, "version_code": VERSION_CODE, "port": port,
                  "sha256": hashlib.sha256(signed.read_bytes()).hexdigest()}
        os.replace(signed, tools / APK)
        (work / INFO).write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8")
        os.replace(work / INFO, tools / INFO)
    return record


def main(argv=None, out=print):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--runtime", type=Path, default=RUNTIME, help="the runtime folder (default runtime/)")
    parser.add_argument("--port", type=int, help="the service port (default: the config record's)")
    parser.add_argument("--key-dir", type=Path, help="where the signing key is kept (default <runtime>/screen-app)")
    args = parser.parse_args(argv)
    try:
        if args.port is None:
            args.port = service_port(args.runtime)
        (args.runtime / "tools").mkdir(parents=True, exist_ok=True)
        record = build(args.runtime, args.port, args.key_dir or args.runtime / "screen-app", out=out)
    except (BuildError, ValueError, OSError, KeyError) as e:
        out(f"not built: {e}")
        return 1
    out(f"Synapse Screen {record['version_name']} built and verified (sha256 {record['sha256'][:16]}...): "
        f"{args.runtime / 'tools' / APK}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
