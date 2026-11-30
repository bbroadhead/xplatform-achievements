import os,json,urllib.request,urllib.parse
def get(url,params=None,headers=None):
    if params: url+='?'+urllib.parse.urlencode(params)
    with urllib.request.urlopen(urllib.request.Request(url,headers=headers or {}),timeout=30) as r:
        return json.load(r)
def check(name,keys,fn):
    if not all(os.getenv(k) for k in keys):
        print(name+': missing configuration'); return False
    try:
        fn()
        print(name+': API response validated'); return True
    except Exception as e:
        print(name+': failed ('+type(e).__name__+(' HTTP '+str(e.code) if hasattr(e,'code') else '')+')'); return False
def steam():
    d=get('https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/',{'key':os.environ['STEAM_API_KEY'],'steamid':os.environ['STEAM_USER_ID'],'include_appinfo':1})
    if 'game_count' not in d.get('response',{}): raise ValueError()
def ra():
    d=get('https://retroachievements.org/API/API_GetUserSummary.php',{'y':os.environ['RA_API_KEY'],'u':os.environ['RA_USERNAME']})
    if not d.get('User'): raise ValueError()
def sgdb():
    d=get('https://www.steamgriddb.com/api/v2/search/autocomplete/StarCraft',headers={'Authorization':'Bearer '+os.environ['SGDB_API_KEY']})
    if not d.get('success'): raise ValueError()
results=[check('Steam',['STEAM_API_KEY','STEAM_USER_ID'],steam),check('RetroAchievements',['RA_API_KEY','RA_USERNAME'],ra),check('SteamGridDB',['SGDB_API_KEY'],sgdb)]
raise SystemExit(0 if all(results) else 1)
