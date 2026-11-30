"""Run locally with Python 3; never run this interactive helper in CI."""
import base64, getpass, json, secrets, urllib.parse, urllib.request, urllib.error, webbrowser
from http.server import HTTPServer, BaseHTTPRequestHandler

client = input("Blizzard client ID: ").strip()
secret = getpass.getpass("Blizzard client secret: ")
redirect = "http://localhost:8765/callback"
state = secrets.token_urlsafe(32)
result = {}

class Callback(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/callback":
            self.send_error(404)
            return
        params = urllib.parse.parse_qs(parsed.query)
        if params.get("state", [""])[0] != state:
            self.send_error(400, "Invalid state")
            return
        result["code"] = params.get("code", [""])[0]
        result["finished"] = True
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"Authorization received. Return to your terminal.")

def request(url, headers, body=None):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers, data=body), timeout=30) as response:
        return json.load(response)

def main():
    url = "https://oauth.battle.net/authorize?" + urllib.parse.urlencode({
        "client_id": client, "redirect_uri": redirect, "response_type": "code",
        "scope": "sc2.profile", "state": state})
    with HTTPServer(("127.0.0.1", 8765), Callback) as server:
        server.timeout = 1
        print("Opening Blizzard authorization in your browser.")
        webbrowser.open(url)
        import time
        deadline = time.monotonic() + 300
        while not result.get("finished") and time.monotonic() < deadline:
            server.handle_request()
    if not result.get("code"):
        print("Authorization cancelled, denied or timed out.")
        return
    auth = base64.b64encode((client + ":" + secret).encode()).decode()
    token = request("https://oauth.battle.net/token", {
        "Authorization": "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded"},
        urllib.parse.urlencode({"grant_type": "authorization_code", "code": result["code"],
                                "redirect_uri": redirect}).encode())["access_token"]
    headers = {"Authorization": "Bearer " + token}
    identity = request("https://oauth.battle.net/userinfo", headers)
    account = str(identity.get("id") or identity.get("sub") or "")
    if not account.isdigit(): raise ValueError("missing numeric account ID")
    profiles = request("https://us.api.blizzard.com/sc2/player/" + account, headers)
    rows = profiles if isinstance(profiles, list) else profiles.get("profiles", [])
    if not rows:
        print("No recognized SC2 profiles returned.")
    for row in rows:
        print(json.dumps({k: row.get(k) for k in ("regionId", "realmId", "profileId", "name", "displayName")}))
    print("Use the matching numeric IDs in GitHub Actions secrets. No tokens have been saved.")

if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as exc:
        print("Blizzard returned HTTP", exc.code)
    except Exception as exc:
        print("Discovery failed:", type(exc).__name__)
