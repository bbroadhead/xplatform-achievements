import os,json,base64,urllib.request,urllib.error
def request(url,headers,body=None):
    with urllib.request.urlopen(urllib.request.Request(url,headers=headers,data=body),timeout=25) as r:
        return json.load(r)
def inspect(value,path="",depth=0):
    if depth>5: return []
    out=[]
    if isinstance(value,dict):
        for k,v in value.items():
            if not isinstance(k,str) or not k.isidentifier(): continue
            name=path+"."+k if path else k
            if "achievement" in k.lower() or "award" in k.lower():
                out.append(name+": "+type(v).__name__+(" ("+str(len(v))+")" if isinstance(v,(list,dict)) else ""))
            out.extend(inspect(v,name,depth+1))
    elif isinstance(value,list) and value:
        out.extend(inspect(value[0],path+"[]",depth+1))
    return out
def main():
    region=os.environ.get("BATTLENET_REGION") or "us"
    ids=[os.environ.get(k,"") for k in ("SC2_REGION_ID","SC2_REALM_ID","SC2_PROFILE_ID")]
    if region not in ("us","eu","kr","tw") or not all(x.isdigit() for x in ids):
        print("Invalid or missing region/profile configuration"); return 1
    auth=base64.b64encode((os.environ["BATTLENET_CLIENT_ID"]+":"+os.environ["BATTLENET_CLIENT_SECRET"]).encode()).decode()
    token=request("https://oauth.battle.net/token",{"Authorization":"Basic "+auth,"Content-Type":"application/x-www-form-urlencoded"},b"grant_type=client_credentials")["access_token"]
    headers={"Authorization":"Bearer "+token,"Accept":"application/json"}
    lines=["## SC2 capability probe","OAuth token exchange: successful"]
    for label,endpoint in [("Modern profile","profile"),("Legacy profile","legacy/profile")]:
        try:
            obj=request("https://"+region+".api.blizzard.com/sc2/"+endpoint+"/"+"/".join(ids),headers)
            lines.append("### "+label+": HTTP 200")
            lines.extend("- "+x for x in inspect(obj))
            if not inspect(obj): lines.append("No achievement-related fields detected.")
        except urllib.error.HTTPError as e:
            lines.append("### "+label+": HTTP "+str(e.code))
        except Exception as e:
            lines.append("### "+label+": "+type(e).__name__)
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f: f.write("\n".join(lines)+"\n")
    print("Probe finished; see run summary.")
    return 0
if __name__=="__main__":
    try: raise SystemExit(main())
    except urllib.error.HTTPError as e:
        print("OAuth HTTP status:",e.code); raise SystemExit(1)
    except Exception as e:
        print("Probe failed:",type(e).__name__); raise SystemExit(1)
