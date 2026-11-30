import os,json,time,datetime,urllib.request,urllib.parse,urllib.error
from pathlib import Path
P=Path('data.json')
data=json.loads(P.read_text())
games={ (g['platform'],str(g['id'])):g for g in data['games'] if 'id' in g}
now=int(time.time())
initial=not data.get('initialImportComplete',False) or not data.get('raDetailsComplete',False)
limit=10000 if initial else 80
budget=limit
provider_requests={}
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
            queue.append((bool(g.get('checked')),not changed,g.get('checked',0),g))
    failures=0
    work=sorted(queue,key=lambda x:x[:3])
    steam_initial=not data.get('steamInitialComplete',False) or any(not g.get('checked') for g in games.values() if g['platform']=='Steam')
    if not steam_initial: work=work[:35]
    print(f'Steam: {len(work)} games queued',flush=True)
    processed=0
    for index,(_,__,___,g) in enumerate(work,1):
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
            processed+=1
            g.update(total=len(g['achievements']),unlocked=sum(a['unlocked'] for a in g['achievements']),checked=now,syncedPlaytime=g['playtime'],syncedLastPlayed=g['lastPlayed'],retryAfter=0,errors=0)
        except Exception as e:
            failures+=1
            print('Steam game '+str(g['id'])+': '+('HTTP '+str(e.code) if isinstance(e,urllib.error.HTTPError) else type(e).__name__),flush=True)
            g['errors']=g.get('errors',0)+1
            g['retryAfter']=now+min(7*86400,3600*2**min(g['errors'],7))
            if isinstance(e,RuntimeError) or (isinstance(e,urllib.error.HTTPError) and e.code in (429,503)): break
        if index%25==0:
            save()
            print(f'Steam: processed {index}/{len(work)}',flush=True)
    owned=[g for g in games.values() if g['platform']=='Steam']
    remaining=sum(not g.get('checked') for g in owned)
    data['steamInitialComplete']=remaining==0
    data['steamSyncStats']={'games':len(owned),'imported':len(owned)-remaining,'remaining':remaining,'queued':len(queue),'processed':processed,'failed':failures,'deferred':sum(g.get('retryAfter',0)>now for g in owned)}
    print('Steam summary: '+json.dumps(data['steamSyncStats']),flush=True)
    return 'partial' if failures or len(queue)>len(work) or remaining else 'connected'
def ra():
    params=dict(y=os.environ['RA_API_KEY'],u=os.environ['RA_USERNAME'])
    offset=0
    reconcile=not data.get('raReconciled') or now-data['raReconciled']>=86400 or not data.get('raDetailsComplete')
    if not reconcile:
        events=get('https://retroachievements.org/API/API_GetAchievementsEarnedBetween.php',dict(params,f=max(0,data.get('raCursor',now-86400)-300),t=now))
        if not isinstance(events,list): raise ValueError('unlock response')
        for event in events:
            g=games.get(('RetroAchievements',str(event['GameID'])))
            if not g or not g.get('raChecked'):
                reconcile=True; continue
            a=next((a for a in g['achievements'] if str(a['id'])==str(event['AchievementID'])),None)
            if a is None:
                reconcile=True; continue
            a['unlocked']=True
            a['date']=min(filter(None,[a.get('date'),event['Date']]))
            if int(event['HardcoreMode']):
                a['hardcore']=True; a['hardcoreDate']=event['Date']
            g['unlocked']=sum(bool(a.get('unlocked')) for a in g['achievements'])
            g['hardcore']=sum(bool(a.get('hardcore')) for a in g['achievements'])
            g['raSignature']=[g['total'],g['unlocked'],g['hardcore']]
        if not reconcile: data['raCursor']=now; save()
    while reconcile:
        r=get('https://retroachievements.org/API/API_GetUserCompletionProgress.php',dict(params,c=500,o=offset))
        rows=r['Results']
        for a in rows:
            k=('RetroAchievements',str(a['GameID']))
            g=games.setdefault(k,dict(platform=k[0],id=k[1],achievements=[]))
            g.update(name=a['Title'],total=int(a['MaxPossible']),unlocked=int(a['NumAwarded']),hardcore=int(a['NumAwardedHardcore']),console=a.get('ConsoleName',''),raAward=a.get('HighestAwardKind'),raAwardDate=a.get('HighestAwardDate'),artwork='https://media.retroachievements.org'+a['ImageIcon'] if a.get('ImageIcon','').startswith('/') else '')
        offset+=len(rows)
        save()
        print(f'RetroAchievements: processed {offset} games',flush=True)
        if offset>=int(r['Total']):
            data['raReconciled']=now; data['raCursor']=now; break
        if not rows: raise ValueError('incomplete pagination')
    if reconcile or now-data.get('raAwardsChecked',0)>=86400:
        awards=get('https://retroachievements.org/API/API_GetUserAwards.php',params)
        data['raAwards']={k:awards[k] for k in ('MasteryAwardsCount','CompletionAwardsCount','BeatenHardcoreAwardsCount','BeatenSoftcoreAwardsCount') if k in awards}
        data['raAwardsChecked']=now
        save()
    queue=[]
    for g in games.values():
        if g['platform']!='RetroAchievements': continue
        signature=[g['total'],g['unlocked'],g['hardcore']]
        if g.get('raSignature')!=signature or now-g.get('raChecked',0)>=30*86400:
            if now>=g.get('raRetryAfter',0): queue.append(g)
    queue.sort(key=lambda g:g.get('raChecked',0))
    work=queue if initial else queue[:20]
    failures=0
    for i,g in enumerate(work,1):
        try:
            r=get('https://retroachievements.org/API/API_GetGameInfoAndUserProgress.php',dict(params,g=g['id']))
            raw=r.get('Achievements')
            if not isinstance(raw,(dict,list)): raise ValueError()
            rows=list(raw.values()) if isinstance(raw,dict) else raw
            records=[]
            for a in rows:
                earned=a.get('DateEarned') or a.get('DateEarnedHardcore')
                badge=a.get('BadgeName','')
                records.append(dict(id=str(a['ID']),name=a['Title'],description=a.get('Description',''),points=a.get('Points',0),unlocked=bool(earned),hardcore=bool(a.get('DateEarnedHardcore')),date=earned,hardcoreDate=a.get('DateEarnedHardcore'),icon='https://media.retroachievements.org/Badge/'+badge+'.png' if badge else '',lockedIcon='https://media.retroachievements.org/Badge/'+badge+'_lock.png' if badge else ''))
            if len(records)!=g['total'] or sum(a['unlocked'] for a in records)!=g['unlocked'] or sum(a['hardcore'] for a in records)!=g['hardcore']: raise ValueError()
            g.update(achievements=records,raSignature=[g['total'],g['unlocked'],g['hardcore']],raChecked=now,raRetryAfter=0,raErrors=0)
        except Exception as e:
            failures+=1
            g['raErrors']=g.get('raErrors',0)+1
            g['raRetryAfter']=now+min(7*86400,3600*2**min(g['raErrors'],7))
            if isinstance(e,RuntimeError) or (isinstance(e,urllib.error.HTTPError) and e.code in (403,429,503)): break
        if i%25==0:
            save()
            print(f'RetroAchievements details: {i}/{len(work)}',flush=True)
    data['raDetailsComplete']=all(g.get('raChecked') for g in games.values() if g['platform']=='RetroAchievements')
    return 'partial' if failures or len(queue)>len(work) or not data['raDetailsComplete'] else 'connected'
for name,fn in [('RetroAchievements',ra),('Steam',steam)]:
    started=time.monotonic()
    budget=(6000 if not data.get('raDetailsComplete') else 40) if name=='RetroAchievements' else (4000 if not data.get('steamInitialComplete') else 80)
    allocation=budget
    try:
        status=fn()
    except Exception as e:
        status='error'
        print(name+': '+type(e).__name__)
    provider_requests[name]=allocation-budget
    data['providers'][name]={'status':status,'requests':provider_requests[name],'checkedAt':date(now)}
    print(name+': '+status)
data['initialImportComplete']=bool(data.get('steamInitialComplete') and data.get('raDetailsComplete'))
save()
print('Initial import complete:',data['initialImportComplete'])
print('Requests used by provider:',provider_requests)
