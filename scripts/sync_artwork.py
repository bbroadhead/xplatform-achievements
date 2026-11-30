"""Cache SteamGridDB cover URLs; never expose credentials."""
import json, os, re, time, urllib.request, urllib.parse, urllib.error, unicodedata
from pathlib import Path
P=Path('data.json')
data=json.loads(P.read_text())
now=int(time.time())
key=os.environ.get('SGDB_API_KEY')
if not key:
    print('SteamGridDB not configured'); raise SystemExit(0)
budget=100
def request(path,params=None):
    global budget
    if budget<=0: raise RuntimeError('request budget')
    budget-=1
    time.sleep(1.5)
    url='https://www.steamgriddb.com/api/v2/'+path
    if params: url+='?'+urllib.parse.urlencode(params)
    req=urllib.request.Request(url,headers={'Authorization':'Bearer '+key,'Accept':'application/json','User-Agent':'XPlatform-Achievements/0.1 (https://github.com/bbroadhead/xplatform-achievements)'})
    with urllib.request.urlopen(req,timeout=25) as r:
        result=json.load(r)
    if not result.get('success'): raise ValueError('provider response')
    return result['data']
def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFKC',s).casefold() if c.isalnum())
def save():
    tmp=P.with_suffix('.tmp')
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    tmp.replace(P)
queue=[g for g in data['games'] if not g.get('sgdbCover') and now>=g.get('sgdbRetryAfter',0)]
queue.sort(key=lambda g:(not bool(g.get('unlocked')),g.get('sgdbChecked',0)))
status='connected'
for g in queue:
    if budget<2: break
    try:
        match=g.get('sgdbId')
        if not match:
            if g['platform']=='Steam':
                try: match=request('games/steam/'+str(int(g['id'])))['id']
                except urllib.error.HTTPError as e:
                    if e.code!=404: raise
            else:
                candidates=request('search/autocomplete/'+urllib.parse.quote(g['name'],safe=''))
                exact=[x for x in candidates if norm(x['name'])==norm(g['name'])]
                if len(exact)==1: match=exact[0]['id']
            if not match:
                g.update(sgdbChecked=now,sgdbRetryAfter=now+90*86400)
                continue
            g['sgdbId']=match
        covers=request('grids/game/'+str(int(match)),{'dimensions':'600x900','types':'static','nsfw':'false','humor':'false','epilepsy':'false'})
        valid=[x for x in covers if str(x.get('url','')).startswith('https://')]
        if valid:
            best=max(valid,key=lambda x:x.get('score',0))
            g.update(sgdbCover=best['url'],sgdbChecked=now,sgdbRetryAfter=0)
        else: g.update(sgdbChecked=now,sgdbRetryAfter=now+90*86400)
    except Exception as e:
        status='partial'
        g['sgdbRetryAfter']=now+86400
        if isinstance(e,urllib.error.HTTPError) and e.code in (401,403,429,503):
            print('SteamGridDB paused: HTTP',e.code)
            break
    finally:
        save()
data['providers']['SteamGridDB']={'status':status}
save()
print('SteamGridDB requests:',100-budget,'cached covers:',sum(bool(g.get('sgdbCover')) for g in data['games']))
