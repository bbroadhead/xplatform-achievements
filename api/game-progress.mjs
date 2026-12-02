import {authorized,json,unseal} from '../lib/security.mjs';
import {loadCredentials} from '../lib/vault.mjs';
import {sessionValid} from './session.mjs';
async function get(url,params){
 const r=await fetch(url+'?'+new URLSearchParams(params),{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});
 if(!r.ok)throw Error('upstream');return r.json();
}
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error('cache');const d=await r.json();if(d.error)throw Error('cache');return d.result;
}
const date=t=>Number(t)>0?new Date(Number(t)*1000).toISOString():null;
async function steam(id,previous){
 const key=process.env.STEAM_API_KEY,steamid=process.env.STEAM_USER_ID;
 if(!key||!steamid)throw Error('configuration');
 let definitions=previous?.definitions,schemaChecked=previous?.schemaChecked,name=previous?.name;
 if(!Array.isArray(definitions)||Date.now()/1000-schemaChecked>86400){
 const s=await get('https://api.steampowered.com/ISteamUserStats/GetSchemaForGame/v2/',{key,appid:id,l:'english'});
 if(!s.game)throw Error('schema');
 name=s.game.gameName||name;
 definitions=(s.game.availableGameStats?.achievements||[]).map(a=>({id:a.name,name:a.displayName||a.name,description:a.description||'',icon:a.icon||'',lockedIcon:a.icongray||''}));
 schemaChecked=Math.floor(Date.now()/1000);
 }
 let achievements=[];
 if(definitions.length){
 const d=await get('https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v1/',{key,steamid,appid:id,l:'english'});
 if(!d.playerstats?.success||!Array.isArray(d.playerstats.achievements))throw Error('progress');
 const states=new Map(d.playerstats.achievements.map(a=>[a.apiname,a]));
 if(states.size!==definitions.length||definitions.some(a=>!states.has(a.id)))throw Error('schema_mismatch');
 achievements=definitions.map(a=>({...a,unlocked:Number(states.get(a.id).achieved)===1,date:date(states.get(a.id).unlocktime)}));
 }
 try{const rarity=await get('https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/',{gameid:id});const rates=new Map((rarity.achievementpercentages?.achievements||[]).map(a=>[a.name,Number(a.percent)]));for(const a of achievements){const p=rates.get(a.id);if(Number.isFinite(p)&&p>=0&&p<=100)a.rarity=p;}}catch{}
 return {platform:'Steam',id,...(name?{name}:{}),artwork:'https://cdn.cloudflare.steamstatic.com/steam/apps/'+id+'/library_600x900.jpg',definitions,schemaChecked,achievements,total:achievements.length,unlocked:achievements.filter(a=>a.unlocked).length};
}
async function ra(id){
 const y=process.env.RA_API_KEY,u=process.env.RA_USERNAME;
 if(!y||!u)throw Error('configuration');
 const d=await get('https://retroachievements.org/API/API_GetGameInfoAndUserProgress.php',{y,u,g:id});
 if(!d.Achievements||typeof d.Achievements!=='object')throw Error('progress');
 const achievements=Object.values(d.Achievements).map(a=>({id:String(a.ID),name:a.Title,description:a.Description||'',points:a.Points||0,unlocked:!!(a.DateEarned||a.DateEarnedHardcore),hardcore:!!a.DateEarnedHardcore,date:a.DateEarned||a.DateEarnedHardcore||null,hardcoreDate:a.DateEarnedHardcore||null,icon:a.BadgeName?'https://media.retroachievements.org/Badge/'+a.BadgeName+'.png':'',lockedIcon:a.BadgeName?'https://media.retroachievements.org/Badge/'+a.BadgeName+'_lock.png':''}));
 const players=Number(d.NumDistinctPlayers),hardcorePlayers=Number(d.NumDistinctPlayersHardcore);
 for(const a of Object.values(d.Achievements)){
 const record=achievements.find(x=>x.id===String(a.ID));
 if(!record)continue;
 for(const [field,count,denominator] of [['rarity',a.NumAwarded,players],['hardcoreRarity',a.NumAwardedHardcore,hardcorePlayers]]){
 if(count==null||count==='')continue;
 const n=Number(count);if(Number.isFinite(n)&&denominator>0&&n>=0&&n<=denominator)record[field]=100*n/denominator;
 }
 }
 if(!d.Title||!Number.isInteger(Number(d.NumAchievements))||Number(d.NumAchievements)!==achievements.length)throw Error('incomplete');
 return {platform:'RetroAchievements',id,name:d.Title,console:d.ConsoleName||'',artwork:d.ImageIcon?.startsWith('/')?'https://media.retroachievements.org'+d.ImageIcon:'',achievements,total:achievements.length,unlocked:achievements.filter(a=>a.unlocked).length,hardcore:achievements.filter(a=>a.hardcore).length};
}
export function classifyEpicCatalog(s){
 if(!s||!Number.isInteger(s.totalAchievements)||s.totalAchievements<0||!Array.isArray(s.achievements)||s.totalAchievements!==s.achievements.length)throw Error('incomplete');
 const ids=s.achievements.map(x=>x?.achievement?.name);
 if(ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length)throw Error('schema');
 return s.totalAchievements===0?'none':'supported';
}
async function epic(id,previous){
 const credentials=await loadCredentials('epic');
 if(!credentials||credentials.expiresAt<=Date.now()||!credentials.profile?.id)throw Error('authorization');
 const raw=await redis(['GET','xpa:owner:library:epic']),library=raw?JSON.parse(raw):{};
 const game=library.games?.find(g=>g.id===id);
 if(!game?.namespace)throw Error('missing_namespace');
 async function gql(query,variables){
 const r=await fetch('https://launcher.store.epicgames.com/graphql',{method:'POST',headers:{Authorization:'Bearer '+credentials.accessToken,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({query,variables}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('upstream');const d=await r.json();if(d.errors?.length||!d.data)throw Error('graphql');return d.data;
 }
 const sandboxId=game.namespace;
 const fetchSchema=async()=>{const schema=await gql('query Definitions($sandboxId:String!,$locale:String!){Achievement{productAchievementsRecordBySandbox(sandboxId:$sandboxId,locale:$locale){totalAchievements achievements{achievement{name hidden unlockedDisplayName lockedDisplayName unlockedDescription lockedDescription unlockedIconLink lockedIconLink XP tier rarity{percent}}}}}}',{sandboxId,locale:'en-US'});
 return schema.Achievement?.productAchievementsRecordBySandbox};
 const now=Math.floor(Date.now()/1000);let schemaChecked=previous?.epicSchemaChecked||0;
 let s=previous?.namespace===sandboxId&&now-schemaChecked<86400?previous.epicSchema:null;
 if(!s){s=await fetchSchema();schemaChecked=now}
 if(classifyEpicCatalog(s)==='none')return {...game,platform:'Epic Games',achievementCatalogPending:false,achievementSupport:'none',epicSchema:s,epicSchemaChecked:schemaChecked,achievements:[],total:0,unlocked:0};
 const progress=await gql('query PlayerAchievement($epicAccountId:String!,$sandboxId:String!){PlayerAchievement{playerAchievementGameRecordsBySandbox(epicAccountId:$epicAccountId,sandboxId:$sandboxId){records{totalUnlocked playerAchievements{playerAchievement{achievementName unlocked unlockDate}}}}}}',{sandboxId,epicAccountId:credentials.profile.id});
 const p=progress.PlayerAchievement?.playerAchievementGameRecordsBySandbox;
 if(!s||!Number.isInteger(s.totalAchievements)||!Array.isArray(s.achievements)||s.totalAchievements!==s.achievements.length||!p||!Object.hasOwn(p,'records'))throw Error('incomplete');
 const records=p.records===null?[]:p.records;if(!Array.isArray(records))throw Error('progress');
 const unlocked=new Map();
 for(const rec of records){if(!Array.isArray(rec.playerAchievements)||!Number.isInteger(rec.totalUnlocked))throw Error('progress');const rows=rec.playerAchievements.map(x=>x.playerAchievement);if(rows.some(a=>!a?.achievementName)||rows.filter(a=>a.unlocked===true).length!==rec.totalUnlocked)throw Error('progress');for(const a of rows)if(a.unlocked===true)unlocked.set(a.achievementName,a)}
 if([...unlocked.keys()].some(k=>!s.achievements.some(x=>x.achievement?.name===k))&&schemaChecked!==now){s=await fetchSchema();schemaChecked=now;if(!s||!Number.isInteger(s.totalAchievements)||!Array.isArray(s.achievements)||s.totalAchievements!==s.achievements.length)throw Error('incomplete')}
 const ids=new Set();
 const achievements=s.achievements.map(({achievement:a})=>{
 if(!a?.name||ids.has(a.name))throw Error('schema');ids.add(a.name);
 const u=unlocked.get(a.name),rarity=a.rarity?.percent;
 return {id:a.name,name:(u?a.unlockedDisplayName:a.lockedDisplayName)||a.name,description:(u?a.unlockedDescription:a.lockedDescription)||'',icon:a.unlockedIconLink||'',lockedIcon:a.lockedIconLink||'',unlocked:!!u,date:u?.unlockDate||null,hidden:!!a.hidden,xp:a.XP,tier:a.tier,...(typeof rarity==='number'&&rarity>=0&&rarity<=100?{rarity}:{})};
 });
 if([...unlocked.keys()].some(k=>!ids.has(k)))throw Error('schema_mismatch');
 return {...game,platform:'Epic Games',achievementCatalogPending:false,achievementSupport:'supported',epicSchema:s,epicSchemaChecked:schemaChecked,achievements,total:achievements.length,unlocked:unlocked.size};
}
export function parseGogAchievements(data){
 if(!Array.isArray(data?.items)||data.next||data.nextPage||data.pagination?.next)throw Error('incomplete');
 const ids=new Set();
 return data.items.map(a=>{
 const id=String(a.achievement_id??'');
 if(!id||ids.has(id)||typeof a.name!=='string'||!Object.hasOwn(a,'date_unlocked')||(a.date_unlocked!==null&&(typeof a.date_unlocked!=='string'||!Number.isFinite(Date.parse(a.date_unlocked)))))throw Error('invalid achievement');
 ids.add(id);
 return {id,name:a.name,description:a.description||'',icon:a.image_url_unlocked||'',lockedIcon:a.image_url_locked||'',unlocked:a.date_unlocked!==null,date:a.date_unlocked,hidden:a.visible===false,...(typeof a.rarity==='number'&&a.rarity>=0&&a.rarity<=100?{rarity:a.rarity}:{})};
 });
}
async function gog(id,previous){
 const credentials=await loadCredentials('gog');
 if(!credentials?.profile?.id||credentials.expiresAt<=Date.now())throw Error('authorization');
 const raw=await redis(['GET','xpa:owner:library:gog']);
 const game=raw?JSON.parse(raw).games.find(g=>String(g.id)===id):null;
 if(!game)throw Error('unknown game');
 const url='https://gameplay.gog.com/clients/'+encodeURIComponent(id)+'/users/'+encodeURIComponent(credentials.profile.id)+'/achievements';
 const response=await fetch(url,{headers:{Authorization:'Bearer '+credentials.accessToken,'X-Gog-Lc':'en-US',Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('upstream');
 const achievements=parseGogAchievements(await response.json());
 if(!achievements.length&&(previous?.total>0||game.total>0))throw Error('empty regression');
 return {...game,platform:'GOG',achievements,total:achievements.length,unlocked:achievements.filter(a=>a.unlocked).length,achievementCatalogPending:false,achievementSupport:achievements.length?'supported':'none'};
}
export function buildEpicQueue(library,done,tried,unsupported,activity,now){
 const ids=[...new Set((library.games||[]).filter(g=>g.namespace).map(g=>String(g.id)))];
 const completed=ids.filter(id=>done.has(id)).length;
 const initialComplete=!!library.updated&&library.source==='epic-cloud'&&library.pending===0&&completed===ids.length;
 const priority=new Set((library.games||[]).filter(g=>(activity.get(g.namespace)||0)>(done.get(g.id)||0)).map(g=>g.id));
 const eligible=ids.filter(id=>initialComplete?priority.has(id)||now-(done.get(id)||0)>=86400:!done.has(id)).filter(id=>now-(tried.get(id)||0)>=300);
 eligible.sort((a,b)=>Number(priority.has(b))-Number(priority.has(a))||(tried.get(a)||0)-(tried.get(b)||0));
 const noAchievements=ids.filter(id=>done.has(id)&&(unsupported||[]).includes(id)).length;
 const retryPending=ids.filter(id=>!done.has(id)&&tried.has(id)).length;
 return {initialComplete,completed,noAchievements,retryPending,total:ids.length,metadataPending:library.pending??null,eligible:eligible.length,gameIds:eligible.slice(0,5)};
}
export default {async fetch(request){
 const bearer=authorized(request);
 if(!bearer&&!sessionValid(request))return json({error:'unauthorized'},401);
 const url=new URL(request.url),provider=url.searchParams.get('provider'),id=url.searchParams.get('id')||'';
 if(provider==='epic'&&url.searchParams.get('scope')==='queue'&&request.method==='GET'){
 try{
 const raw=await redis(['GET','xpa:owner:library:epic']),library=raw?JSON.parse(raw):{};
 const ids=[...new Set((library.games||[]).filter(g=>g.namespace).map(g=>String(g.id)))];
 const [success,attempts,unsupported]=await Promise.all([redis(['ZRANGE','xpa:owner:epic:completed',0,-1,'WITHSCORES']),redis(['ZRANGE','xpa:owner:epic:attempts',0,-1,'WITHSCORES']),redis(['SMEMBERS','xpa:owner:epic:no-achievements'])]);
 const scores=a=>{const m=new Map();for(let i=0;i<(a||[]).length;i+=2)m.set(a[i],Number(a[i+1]));return m};
 const done=scores(success),tried=scores(attempts),now=Math.floor(Date.now()/1000);
 const completed=ids.filter(id=>done.has(id)).length;
 const initialComplete=!!library.updated&&library.source==='epic-cloud'&&library.pending===0&&completed===ids.length;
 // Public activity is an optional hint, never a complete unlock ledger.
 const activity=new Map();
 if(initialComplete)try{
 const storageKey='xpa:owner:epic-public-profile',savedRaw=await redis(['GET',storageKey]);
 const saved=savedRaw?unseal(savedRaw,storageKey):null,credentials=await loadCredentials('epic');
 if(saved?.id&&credentials?.profile?.id&&saved.id.toLowerCase()===credentials.profile.id.toLowerCase()){
 for(const event of saved.profile?.recentActivity||[]){
 const t=Date.parse(event.occurredAt)/1000;
 if(typeof event.sandboxId==='string'&&Number.isFinite(t)&&t<=now&&t>=now-7*86400)activity.set(event.sandboxId,Math.max(activity.get(event.sandboxId)||0,t));
 }
 }
 }catch{}
 return json(buildEpicQueue(library,done,tried,unsupported,activity,now));
 }catch{return json({error:'queue_unavailable'},503)}
 }
 if(!['steam','ra','epic','gog'].includes(provider)||!(provider==='epic'?/^[a-zA-Z0-9_-]{1,200}$/.test(id):/^\d{1,12}$/.test(id)))return json({error:'invalid_game'},400);
 const key='xpa:owner:progress:'+provider+':'+id;
 try{
 const raw=await redis(['GET',key]),previous=raw?JSON.parse(raw):null;
 if(request.method==='GET')return json({game:previous});
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 if(!bearer&&request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
 if(previous&&Date.now()/1000-previous.checked<300){if(provider==='epic')await redis(['ZADD','xpa:owner:epic:completed',previous.checked,id]);await redis(['ZADD','xpa:owner:progress:index',previous.checked,provider+':'+id]);return json({game:previous,cached:true});}
 if(await redis(['SET',key+':cooldown','1','NX','EX',60])!=='OK')return json({error:'refresh_busy',game:previous},429);
 try{
 const started=Math.floor(Date.now()/1000);
 if(provider==='epic')await redis(['ZADD','xpa:owner:epic:attempts',started,id]);
 const game={...await (provider==='steam'?steam(id,previous):provider==='epic'?epic(id,previous):provider==='gog'?gog(id,previous):ra(id)),checked:started};
 await redis(['SET',key,JSON.stringify(game)]);
 await redis(['ZADD','xpa:owner:progress:index',game.checked,provider+':'+id]);
 await redis(['SET','xpa:owner:last-game-sync:'+provider,String(game.checked)]);
 if(provider==='epic')await redis(['EVAL',"redis.call('ZADD',KEYS[1],ARGV[1],ARGV[2]); if ARGV[3]=='none' then redis.call('SADD',KEYS[2],ARGV[2]) else redis.call('SREM',KEYS[2],ARGV[2]) end return 1",2,'xpa:owner:epic:completed','xpa:owner:epic:no-achievements',game.checked,id,game.achievementSupport]);
 if(provider==='ra')await redis(['EVAL',"local s=redis.call('ZSCORE',KEYS[1],ARGV[1]); if s and tonumber(s)<tonumber(ARGV[2]) then return redis.call('ZREM',KEYS[1],ARGV[1]) end return 0",1,'xpa:owner:ra:pending',id,started]);
 return json({game,cached:false});
 }catch{return json({error:'progress_unavailable',game:previous},502)}
 }catch{return json({error:'cache_unavailable'},503)}
}};
