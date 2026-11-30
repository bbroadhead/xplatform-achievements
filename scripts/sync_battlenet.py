import os,json,time,urllib.request,urllib.parse,urllib.error,base64
from pathlib import Path
from datetime import datetime,timezone
p=Path('data.json')
data=json.loads(p.read_text())
now=int(time.time())
previous=data.setdefault('providers',{}).get('Battle.net',{})
if now-previous.get('attemptedAt',0)<86400 and previous.get('catalogVersion')==1:
    print('Battle.net: cached status retained')
    raise SystemExit(0)
requests=0
def request(url,headers=None,body=None):
    global requests
    requests+=1
    with urllib.request.urlopen(urllib.request.Request(url,headers=headers or {},data=body),timeout=25) as response:
        return json.load(response)
status='profile setup required'
try:
    region=os.environ.get('BATTLENET_REGION','us')
    if region not in ('us','eu','kr','tw'): raise ValueError('region')
    client=os.environ.get('BATTLENET_CLIENT_ID','')
    secret=os.environ.get('BATTLENET_CLIENT_SECRET','')
    if not client or not secret:
        status='credentials missing'
    else:
        auth=base64.b64encode((client+':'+secret).encode()).decode()
        token=request('https://oauth.battle.net/token',{'Authorization':'Basic '+auth,'Content-Type':'application/x-www-form-urlencoded'},b'grant_type=client_credentials')['access_token']
        realm=os.environ.get('SC2_REALM_ID','')
        profile=os.environ.get('SC2_PROFILE_ID','')
        rid=os.environ.get('SC2_REGION_ID','1')
        if realm.isdigit() and profile.isdigit() and rid.isdigit():
            url=f'https://{region}.api.blizzard.com/sc2/profile/{rid}/{realm}/{profile}'
            result=request(url,{'Authorization':'Bearer '+token,'Accept':'application/json'})
            if not isinstance(result.get('summary'),dict): raise ValueError('profile response')
            summary=result['summary']
            data['sc2Profile']={'displayName':summary.get('displayName'),'portrait':summary.get('portrait'),'updated':datetime.now(timezone.utc).isoformat()}
            earned=result.get('earnedAchievements')
            if not isinstance(earned,list): raise ValueError('missing earned achievements')
            ids={str(a['achievementId']) for a in earned if isinstance(a,dict) and a.get('achievementId') is not None}
            data['sc2Profile'].update(totalAchievementPoints=summary.get('totalAchievementPoints'),earnedAchievementCount=len(ids))
            game=next((g for g in data['games'] if g['platform']=='Battle.net' and g['id']=='sc2'),None)
            if game is None:
                game={'platform':'Battle.net','id':'sc2','name':'StarCraft II','achievements':[]}
                data['games'].append(game)
            catalog=data.get('sc2Catalog',{})
            if now-catalog.get('attemptedAt',0)>=30*86400 or not catalog:
                catalog['attemptedAt']=now
                try:
                    static=request(f'https://{region}.api.blizzard.com/sc2/static/profile/{rid}',{'Authorization':'Bearer '+token,'Accept':'application/json'})
                    raw=static.get('achievements')
                    if not isinstance(raw,list) or not raw: raise ValueError('catalog format')
                    definitions={}
                    for a in raw:
                        aid=str(a.get('id') or a.get('achievementId') or '')
                        name=a.get('title') or a.get('name')
                        if not aid.isdigit() or not isinstance(name,str) or not name: raise ValueError('definition format')
                        icon=a.get('icon') or a.get('imageUrl') or ''
                        if isinstance(icon,dict): icon=icon.get('url','')
                        definitions[aid]={'id':aid,'name':name,'description':a.get('description',''),'points':a.get('points',0),'icon':icon if isinstance(icon,str) and icon.startswith('https://') else '', 'category':str(a.get('categoryId') or a.get('category') or '')}
                    catalog.update(definitions=definitions,checkedAt=now,status='cached')
                except urllib.error.HTTPError as e:
                    catalog['status']='HTTP '+str(e.code)
                except Exception as e:
                    catalog['status']=type(e).__name__
                data['sc2Catalog']=catalog
            definitions=catalog.get('definitions',{})
            existing={str(a['id']):a for a in game['achievements']}
            game['achievements']=[dict(definitions.get(i,existing.get(i,{'id':i,'name':'Achievement '+i})),unlocked=i in ids) for i in sorted(set(definitions)|ids)]
            known=bool(definitions) and ids.issubset(definitions)
            game.update(unlocked=len(ids),total=len(definitions) if known else 0,achievementCatalogPending=not known,achievementPoints=summary.get('totalAchievementPoints'))
            status='connected' if known else 'earned achievements imported; catalog '+catalog.get('status','pending')
        else:
            status='credentials validated; SC2 profile ID required'
except urllib.error.HTTPError as e:
    status='HTTP '+str(e.code)
except Exception as e:
    status='error: '+type(e).__name__
data['providers']['Battle.net']={'status':status,'requests':requests,'attemptedAt':now,'catalogVersion':1}
tmp=p.with_suffix('.bnet.tmp')
tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
tmp.replace(p)
print('Battle.net: '+status)
