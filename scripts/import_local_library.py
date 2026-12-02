"""Upload a user-provided Epic or GOG library export. Python 3, no dependencies."""
import argparse
import getpass
import json
import urllib.request
import urllib.error

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("provider", choices=["epic", "gog"])
    p.add_argument("file", help="JSON array or object containing games with id and name")
    args = p.parse_args()
    with open(args.file, encoding="utf-8") as f:
        data = json.load(f)
    games = data if isinstance(data, list) else data["games"]
    clean = []
    for g in games:
        gid = g.get("id", g.get("app_name", g.get("appName")))
        name = g.get("name", g.get("title", g.get("app_title")))
        if gid is None or not isinstance(name, str):
            p.error("Every game must have an ID and name")
        clean.append({"id": str(gid), "name": name})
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
