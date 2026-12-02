"""Upload a user-provided Epic or GOG library export. Python 3, no dependencies."""
import argparse
import getpass
import os
from pathlib import Path
import json
import urllib.request
import urllib.error

def detect_heroic(provider, root=None):
    filename, key = ("legendary_library.json", "library") if provider == "epic" else ("gog_library.json", "games")
    home = Path.home()
    roots = [Path(root)] if root else [
        Path(os.environ.get("XDG_CONFIG_HOME", home / ".config")) / "heroic",
        home / ".var/app/com.heroicgameslauncher.hgl/config/heroic",
        Path(os.environ.get("APPDATA", home / "AppData/Roaming")) / "heroic",
    ]
    candidates = [r / "store_cache" / filename for r in roots]
    existing = [p for p in candidates if p.is_file()]
    if not existing:
        raise SystemExit("Heroic library cache not found. Refresh your library in Heroic first.")
    if len(existing) > 1:
        raise SystemExit("Multiple Heroic installations found. Select one with --heroic-root.")
    with existing[0].open(encoding="utf-8") as f:
        games = json.load(f)[key]
    if not isinstance(games, list):
        raise SystemExit("Unexpected Heroic cache format.")
    print("Source:", existing[0])
    return [g for g in games if g.get("app_name") != "gog-redist" and not g.get("is_dlc")]

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("provider", choices=["epic", "gog"])
    p.add_argument("file", nargs="?", help="JSON export; omit to detect Heroic automatically")
    p.add_argument("--heroic-root", help="Explicit Heroic configuration directory")
    p.add_argument("--preview", action="store_true", help="List games without uploading")
    args = p.parse_args()
    if args.file:
        with open(args.file, encoding="utf-8") as f:
            data = json.load(f)
        games = data if isinstance(data, list) else data["games"]
    else:
        games = detect_heroic(args.provider, args.heroic_root)
    clean = []
    for g in games:
        gid = g.get("id", g.get("app_name", g.get("appName")))
        name = g.get("name", g.get("title", g.get("app_title")))
        if gid is None or not isinstance(name, str):
            p.error("Every game must have an ID and name")
        clean.append({"id": str(gid), "name": name})
    if not clean or len({g["id"] for g in clean}) != len(clean):
        p.error("Empty or duplicate library; refusing to replace cloud snapshot")
    for g in sorted(clean, key=lambda g: g["name"].casefold()):
        print(g["name"])
    print(f"{len(clean)} games found.")
    if args.preview:
        return
    if input("Replace the existing cloud library with this snapshot? [y/N] ").strip().lower() != "y":
        return
    token = getpass.getpass("XPA owner token: ")
    req = urllib.request.Request(
        "https://xplatform-achievements.vercel.app/api/library-import?provider=" + args.provider,
        data=json.dumps({"games": clean}).encode(),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method="POST")
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=30) as response:
            result = json.load(response)
            print("Imported", result["imported"], "games")
    except urllib.error.HTTPError as e:
        raise SystemExit("Import failed: HTTP " + str(e.code)) from None

if __name__ == "__main__":
    main()
