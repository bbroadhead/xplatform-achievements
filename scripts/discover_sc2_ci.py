import os, json, base64, urllib.request, urllib.parse, urllib.error
def request(url, headers, body=None):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers, data=body), timeout=25) as r:
        return json.load(r)
def main():
    code=os.environ.get("SC2_AUTH_CODE","").strip()
    if not code:
        print("Set the temporary SC2_AUTH_CODE Actions secret first.")
        return 1
    auth=base64.b64encode((os.environ["BATTLENET_CLIENT_ID"]+":"+os.environ["BATTLENET_CLIENT_SECRET"]).encode()).decode()
    print("Stage 1: exchanging authorization code",flush=True)
    token=request("https://oauth.battle.net/token",{"Authorization":"Basic "+auth,"Content-Type":"application/x-www-form-urlencoded"},urllib.parse.urlencode({"grant_type":"authorization_code","code":code,"redirect_uri":"http://localhost:8765/callback"}).encode())["access_token"]
    print("Stage 2: retrieving account identity",flush=True)
    headers={"Authorization":"Bearer "+token}
    identity=request("https://oauth.battle.net/userinfo",headers)
    account=str(identity.get("id") or identity.get("sub") or "")
    if not account.isdigit(): raise ValueError("missing numeric account ID")
    print("Stage 3: retrieving SC2 profiles",flush=True)
    result=request("https://us.api.blizzard.com/sc2/player/"+account,headers)
    rows=result if isinstance(result,list) else result.get("profiles",[])
    found=[]
    for row in rows:
        ids=[str(row.get(k,"")) for k in ("regionId","realmId","profileId")]
        if all(x.isdigit() for x in ids):
            found.append(ids)
    if not found:
        print("No recognized profile identifiers returned.")
        return 1
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f:
        f.write("## SC2 profile identifiers (public profile metadata)\n\n| Region | Realm | Profile |\n|---|---|---|\n")
        for ids in found:
            f.write("| "+" | ".join(ids)+" |\n")
    print("Discovery complete. See workflow summary. Remove the temporary SC2_AUTH_CODE secret.")
    return 0
if __name__=="__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as e:
        print("Blizzard HTTP status:",e.code)
        raise SystemExit(1)
    except Exception as e:
        print("Discovery failed:",type(e).__name__)
        raise SystemExit(1)
