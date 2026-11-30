import os,json,time,datetime,urllib.request,urllib.parse,urllib.error
from pathlib import Path
P=Path('data.json')
data=json.loads(P.read_text())
games={ (g['platform'],str(g['id'])):g for g in data['games'] if 'id' in g}
now=int(time.time())
initial=not data.get('initialImportComplete',False)
limit=10000 if initial else 80
budget=limit
started=time.monotonic()
def save():
    data['games']=sorted(games.values(),key=lambda g:(g['platform'],g['name'].lower()))
    data['updated']=date(now)
    tmp=P.with_suffix('.tmp');tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n');tmp.replace(P)
def get(url,params,headers=None):
    global budget
    if budget<=0 or time.monotonic()-started>4.5*3600: raise RuntimeError('budget')
    req=urllib.request.Request(url+'?'+urllib.parse.urlencode(params),headers={'User-Agent':'XPlatform-Achievements/0.1 (https://github.com/bbroadhead/xplatform-achievements)','Accept':'application/json',**(headers or {})})
    for attempt in range(4):
        if budget<=0 or time.monotonic()-started>4.5*3600: raise RuntimeError('budget')
        budget-=1
        time.sleep(1.5)
        try:
            with urllib.request.urlopen(req,timeout=25) as r: return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (429,500,502,503,504) or attempt==3: raise
            wait=30*2**attempt
            retry=e.headers.get('Retry-After','')
            if retry.isdigit(): wait=max(wait,int(retry))
            if wait>900: raise
            time.sleep(wait)
        except (TimeoutError,urllib.error.URLError):
            if attempt==3: raise
            time.sleep(15*2**attempt)
def date(t):
    return datetime.datetime.fromtimestamp(t,datetime.timezone.utc).isoformat() if t else None
def steam():
    key=os.environ['STEAM_API_KEY']; uid=os.environ['STEAM_USER_ID']
    base='https://api.steampowered.com/'
    library=get(base+'IPlayerService/GetOwnedGames/v1/',dict(key=key,steamid=uid,include_appinfo=1,include_played_free_games=1))['response']
    if 'game_count' not in library: raise ValueError()
    queue=[]
    for item in library.get('games',[]):
        k=('Steam',str(item['appid']))
        g=games.setdefault(k,dict(platform=k[0],id=k[1],achievements=[],total=0,unlocked=0))
        g.update(name=item.get('name',k[1]),playtime=item.get('playtime_forever',0),lastPlayed=item.get('rtime_last_played',0),artwork='https://cdn.cloudflare.steamstatic.com/steam/apps/'+k[1]+'/library_600x900.jpg')
        changed=g.get('syncedPlaytime')!=g['playtime'] or g.get('syncedLastPlayed')!=g['lastPlayed']
        age=now-g.get('checked',0)
        if now>=g.get('retryAfter',0) and (age>=30*86400 or (changed and age>=3600)):
            queue.append((not changed,g.get('checked',0),g))
    failures=0
    work=sorted(queue,key=lambda x:x[:2])
    if not initial: work=work[:35]
    print(f'Steam: {len(work)} games queued',flush=True)
    for index,(_,__,g) in enumerate(work,1):
        try:
            if not g.get('schemaChecked') or now-g['schemaChecked']>=30*86400:
                s=get(base+'ISteamUserStats/GetSchemaForGame/v2/',dict(key=key,appid=g['id'],l='english'))
                defs=s['game'].get('availableGameStats',{}).get('achievements',[])
                g['definitions']=[dict(id=a['name'],name=a.get('displayName',a['name']),description=a.get('description',''),icon=a.get('icon',''),lockedIcon=a.get('icongray','')) for a in defs]
                g['schemaChecked']=now
            defs=g.get('definitions',[])
            if defs:
                r=get(base+'ISteamUserStats/GetPlayerAchievements/v1/',dict(key=key,steamid=uid,appid=g['id'],l='english'))['playerstats']
                if not r.get('success'): raise ValueError()
                states={a['apiname']:a for a in r['achievements']}
                if any(a['id'] not in states for a in defs): raise ValueError()
                g['achievements']=[dict(a,unlocked=bool(states[a['id']]['achieved']),date=date(states[a['id']].get('unlocktime'))) for a in defs]
            else: g['achievements']=[]
            g.update(total=len(g['achievements']),unlocked=sum(a['unlocked'] for a in g['achievements']),checked=now,syncedPlaytime=g['playtime'],syncedLastPlayed=g['lastPlayed'],retryAfter=0,errors=0)
        except Exception as e:
            failures+=1
            g['errors']=g.get('errors',0)+1
            g['retryAfter']=now+min(7*86400,3600*2**min(g['errors'],7))
            if isinstance(e,RuntimeError) or (isinstance(e,urllib.error.HTTPError) and e.code in (403,429,503)): break
        if index%25==0:
            save()
            print(f'Steam: processed {index}/{len(work)}',flush=True)
    return 'partial' if failures or len(queue)>len(work) or any(g['platform']=='Steam' and not g.get('checked') for g in games.values()) else 'connected'
def ra():
    params=dict(y=os.environ['RA_API_KEY'],u=os.environ['RA_USERNAME'])
    offset=0
    while True:
        r=get('https://retroachievements.org/API/API_GetUserCompletionProgress.php',dict(params,c=100,o=offset))
        rows=r['Results']
        for a in rows:
            k=('RetroAchievements',str(a['GameID']))
            g=games.setdefault(k,dict(platform=k[0],id=k[1],achievements=[]))
            g.update(name=a['Title'],total=int(a['MaxPossible']),unlocked=int(a['NumAwarded']),hardcore=int(a['NumAwardedHardcore']),console=a.get('ConsoleName',''),artwork='https://media.retroachievements.org'+a['ImageIcon'] if a.get('ImageIcon','').startswith('/') else '')
        offset+=len(rows)
        save()
        print(f'RetroAchievements: processed {offset} games',flush=True)
        if len(rows)<100 or offset>=int(r.get('Total',offset)): return 'connected'
    return 'partial'
for name,fn in [('RetroAchievements',ra),('Steam',steam)]:
    try:
        status=fn()
    except Exception as e:
        status='error'
        print(name+': '+type(e).__name__)
    data['providers'][name]={'status':status}
    print(name+': '+status)
data['initialImportComplete']=all(data['providers'].get(p,{}).get('status')=='connected' for p in ('Steam','RetroAchievements')) if initial else True
save()
print('Initial import complete:',data['initialImportComplete'])
print('Requests used:',limit-budget)
