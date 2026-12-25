"""Build the updater manifest (latest.json) for a release from the signed update bundles.

    python scripts/make-latest-json.py <dir with bundles and .sig files> <tag> <notes.md> > latest.json

xr11's in-app updater reads it from releases/latest/download/latest.json.
"""
import datetime
import json
import os
import pathlib
import sys

if len(sys.argv) != 4:
    sys.exit("usage: make-latest-json.py <dir with bundles and .sig files> <tag> <notes.md>")

src, tag, notes_path = pathlib.Path(sys.argv[1]), sys.argv[2], pathlib.Path(sys.argv[3])
version = tag[1:] if tag.startswith("v") else tag
base = os.environ.get("UPDATE_BASE_URL") or f"https://github.com/FortoGraphy/prism-download-manager/releases/download/{tag}/"
base = base.rstrip("/") + "/"

if not src.is_dir():
    sys.exit(f"release artifact directory does not exist: {src}")
if not notes_path.is_file():
    sys.exit(f"release notes file does not exist: {notes_path}")

# platform key -> file-name suffix of its update bundle
PLATFORMS = {
    "windows-x86_64": "_x64-setup.exe",
    "darwin-aarch64": "_aarch64.app.tar.gz",
    "darwin-x86_64": "_x64.app.tar.gz",
    "linux-x86_64": "_amd64.AppImage",
}

platforms = {}
missing = []
for key, suffix in PLATFORMS.items():
    candidates = sorted(p for p in src.rglob(f"*{suffix}") if p.is_file() and p.name.startswith("xr11_"))
    bundle = candidates[0] if candidates else None
    if bundle and not bundle.name.startswith(f"xr11_{version}_"):
        # The app would report another version than the manifest and be offered it forever.
        sys.exit(f"{bundle.name} doesn't match tag {tag}: bump the version in tauri.conf.json, Cargo.toml and app/package.json")
    sig = bundle and bundle.with_name(bundle.name + ".sig")
    if not bundle or not sig.is_file() or sig.stat().st_size == 0:
        missing.append(key)
        continue
    signature = sig.read_text(encoding="utf-8").strip()
    if not signature:
        missing.append(key)
        continue
    if bundle.stat().st_size == 0:
        sys.exit(f"update bundle is empty for {key}: {bundle}")
    platforms[key] = {"signature": signature, "url": base + bundle.name}

if missing:
    sys.exit("missing or empty signed update bundle(s) for: " + ", ".join(missing))
notes = notes_path.read_text(encoding="utf-8")
whats_new = notes.split("## What's new", 1)[-1].split("\n## ", 1)[0] if "## What's new" in notes else ""
json.dump(
    {
        "version": version,
        "notes": whats_new.split("\n", 1)[-1].strip(),
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms,
    },
    sys.stdout,
    indent=2,
)
