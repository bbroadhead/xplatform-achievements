"""Run independent provider snapshots and merge only their owned fields."""
import json, os, subprocess, sys
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
P=Path('data.json')
providers={'Steam':('steamInitialComplete','steamSyncStats'),'RetroAchievements':('raDetailsComplete','raSyncStats','raCursor','raReconciled','raAwards','raAwardsChecked')}
def run(name):
    out=Path('sync-'+name+'.json')
    out.unlink(missing_ok=True)
    env=dict(os.environ,SYNC_PROVIDER=name,SYNC_OUTPUT=str(out))
    try:
        subprocess.run([sys.executable,'scripts/sync.py'],env=env,timeout=165*60,check=True)
    except (subprocess.TimeoutExpired,subprocess.CalledProcessError) as e:
        print(name,type(e).__name__,flush=True)
    return name,out
with ThreadPoolExecutor(max_workers=2) as pool:
    results=list(pool.map(run,providers))
data=json.loads(P.read_text())
for name,out in results:
    if not out.exists(): continue
    part=json.loads(out.read_text())
    data['games']=[g for g in data['games'] if g['platform']!=name]+[g for g in part['games'] if g['platform']==name]
    for k in providers[name]:
        if k in part: data[k]=part[k]
    if name in part.get('profiles',{}): data.setdefault('profiles',{})[name]=part['profiles'][name]
    if name in part.get('providers',{}): data.setdefault('providers',{})[name]=part['providers'][name]
    data['updated']=max(data.get('updated') or '',part.get('updated') or '')
    out.unlink()
data['games'].sort(key=lambda g:(g['platform'],g['name'].lower()))
data['initialImportComplete']=bool(data.get('steamInitialComplete') and data.get('raDetailsComplete'))
tmp=P.with_suffix('.tmp')
tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
tmp.replace(P)
print('Initial import complete:',data['initialImportComplete'])
