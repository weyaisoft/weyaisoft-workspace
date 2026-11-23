#!/usr/bin/env python3
# trace: REQ-0013 BRN-0138
"""Keep a secret capsule's value in the operating system's own key store (REQ-0013, BRN-0138).

The local handler beside the store (app/outside-calls.ts) runs this, hidden, for each secret it sets or uses, and passes
the value only on standard input or reads it only from standard output, never on a command line:

    python -I scripts/os_vault.py set FOLDER HANDLE REVISION   value on stdin; keeps it for that revision of the secret
    python -I scripts/os_vault.py get FOLDER HANDLE REVISION   writes the value to stdout, or exits 3 when none is kept
    python -I scripts/os_vault.py has FOLDER HANDLE            writes {"revision": n} or {"revision": null}
    python -I scripts/os_vault.py clear FOLDER HANDLE          forgets every revision of it

FOLDER is the world's own folder for its secrets (<data-dir>/secrets), which never holds a value in clear: on Windows the
value is encrypted with DPAPI (CryptProtectData, the signed-in user's key) and only that ciphertext is written there; on
Linux it is kept in the Secret Service (the login keyring, through libsecret), and the folder holds only which revision
is set and when. A value is text (UTF-8), as a header carries it. Only one revision is kept: setting a newer one (a rotation, which is a new revision of the secret
capsule) removes the older. Nothing here prints, logs or returns a value except get, to the process that asked.
On Linux it needs the system Python's libsecret binding (python3-gi with gir1.2-secret-1, as Ubuntu's desktop ships);
without it, or without a running Secret Service, every command fails saying so, and no value is kept anywhere else.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import sys
import time

NO_VALUE = 3
SCHEMA = "org.capsuleer.Secret"


class Unavailable(Exception):
    """The operating system's key store can't be reached."""


def entry_path(folder, handle):
    # The handle names the entry; its hash keeps the file name plain whatever the handle holds.
    return Path(folder) / f"{hashlib.sha256(handle.encode('utf-8')).hexdigest()}.json"


def read_entry(folder, handle):
    path = entry_path(folder, handle)
    try:
        entry = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    return entry if isinstance(entry, dict) and entry.get("handle") == handle else None


def write_entry(folder, handle, entry):
    path = entry_path(folder, handle)
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix(".next")
    pending.write_text(json.dumps(entry) + "\n", encoding="utf-8")
    pending.replace(path)


if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    UI_FORBIDDEN = 0x1

    def _blob(data):
        buffer = ctypes.create_string_buffer(data, len(data))
        return Blob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char))), buffer

    def _crypt(function, data, entropy):
        given, keep = _blob(data)
        salt, keep_salt = _blob(entropy)
        out = Blob()
        if not function(ctypes.byref(given), None, ctypes.byref(salt), None, None, UI_FORBIDDEN, ctypes.byref(out)):
            raise Unavailable(f"DPAPI refused the value (Windows error {ctypes.get_last_error()})")
        try:
            return ctypes.string_at(out.pbData, out.cbData)
        finally:
            kernel32.LocalFree(out.pbData)

    def protect(value, handle):
        return _crypt(lambda *a: crypt32.CryptProtectData(a[0], "capsuleer secret", *a[2:]), value, handle.encode("utf-8"))

    def unprotect(blob, handle):
        return _crypt(crypt32.CryptUnprotectData, blob, handle.encode("utf-8"))

    def keep(folder, handle, revision, value):
        write_entry(folder, handle, {"handle": handle, "revision": revision, "set_ms": int(time.time() * 1000),
                                     "dpapi": base64.b64encode(protect(value, handle)).decode("ascii")})

    def unwrap(folder, handle, revision):
        entry = read_entry(folder, handle)
        if not entry or entry.get("revision") != revision or not isinstance(entry.get("dpapi"), str):
            return None
        return unprotect(base64.b64decode(entry["dpapi"]), handle)

    def forget(folder, handle):
        entry_path(folder, handle).unlink(missing_ok=True)

else:
    def _secret():
        try:
            import gi
            gi.require_version("Secret", "1")
            from gi.repository import Secret
        except (ImportError, ValueError) as error:
            raise Unavailable("the system keyring can't be reached: this Python has no libsecret binding "
                              "(python3-gi and gir1.2-secret-1)") from error
        schema = Secret.Schema.new(SCHEMA, Secret.SchemaFlags.NONE, {
            "folder": Secret.SchemaAttributeType.STRING, "handle": Secret.SchemaAttributeType.STRING,
            "revision": Secret.SchemaAttributeType.STRING})
        return Secret, schema

    def _attributes(folder, handle, revision=None):
        found = {"folder": str(Path(folder).resolve()), "handle": handle}
        if revision is not None:
            found["revision"] = str(revision)
        return found

    def keep(folder, handle, revision, value):
        Secret, schema = _secret()
        try:
            stored = Secret.password_store_sync(schema, _attributes(folder, handle, revision), Secret.COLLECTION_DEFAULT,
                                                f"Capsuleer secret {handle}", value.decode("utf-8"), None)
            if not stored:
                raise Unavailable("the system keyring didn't keep the value")
            # One revision only: the older ones go.
            for item in Secret.password_search_sync(schema, _attributes(folder, handle), Secret.SearchFlags.ALL, None) or []:
                if item.get_attributes().get("revision") != str(revision):
                    Secret.password_clear_sync(schema, item.get_attributes(), None)
        except Exception as error:  # GLib.Error: no Secret Service, a locked keyring the user didn't unlock
            if isinstance(error, Unavailable):
                raise
            raise Unavailable(f"the system keyring can't be reached ({type(error).__name__})") from error
        write_entry(folder, handle, {"handle": handle, "revision": revision, "set_ms": int(time.time() * 1000), "keyring": SCHEMA})

    def unwrap(folder, handle, revision):
        entry = read_entry(folder, handle)
        if not entry or entry.get("revision") != revision:
            return None
        Secret, schema = _secret()
        try:
            found = Secret.password_lookup_sync(schema, _attributes(folder, handle, revision), None)
        except Exception as error:
            raise Unavailable(f"the system keyring can't be reached ({type(error).__name__})") from error
        return None if found is None else found.encode("utf-8")

    def forget(folder, handle):
        Secret, schema = _secret()
        try:
            Secret.password_clear_sync(schema, _attributes(folder, handle), None)
        except Exception as error:
            raise Unavailable(f"the system keyring can't be reached ({type(error).__name__})") from error
        entry_path(folder, handle).unlink(missing_ok=True)


def main(argv):
    short = ("has", "clear")
    if len(argv) < 3 or argv[0] not in ("set", "get", *short) or len(argv) != (3 if argv[0] in short else 4):
        print(__doc__.split("\n\n")[1], file=sys.stderr)
        return 2
    command, folder, handle = argv[0], argv[1], argv[2]
    try:
        if command == "has":
            entry = read_entry(folder, handle)
            print(json.dumps({"revision": entry.get("revision") if entry else None}))
            return 0
        if command == "clear":
            forget(folder, handle)
            return 0
        revision = int(argv[3])
        if revision < 1:
            raise ValueError("a revision is a whole number from 1")
        if command == "set":
            value = sys.stdin.buffer.read()
            if not value:
                print("os_vault: no value was given on standard input", file=sys.stderr)
                return 2
            try:
                value.decode("utf-8")
            except UnicodeDecodeError:
                print("os_vault: a secret's value is text (UTF-8)", file=sys.stderr)
                return 2
            keep(folder, handle, revision, value)
            print(json.dumps({"revision": revision}))
            return 0
        value = unwrap(folder, handle, revision)
        if value is None:
            return NO_VALUE
        sys.stdout.buffer.write(value)
        return 0
    except Unavailable as error:
        print(f"os_vault: {error}", file=sys.stderr)
        return 4
    except (OSError, ValueError) as error:
        # Never the value: only what failed.
        print(f"os_vault: {type(error).__name__}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
