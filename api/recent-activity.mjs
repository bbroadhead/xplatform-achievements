import {authorized,json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
async function get(url,params){
 const r=await fetch(url+'?'+new URLSearchParams(params),{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});
 if(!r.ok)throw Error('upstream');return r.json();
}
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(4000)});
 if(!r.ok)throw Error('cache');const d=await r.json();if(d.error)throw Error('cache');return d.result;
}
async function discover(provider,library=false){
 if(provider==='steam'){
 const key=process.env.STEAM_API_KEY,steamid=process.env.STEAM_USER_ID;
 if(!key||!steamid)throw Error('configuration');
 if(library){const d=await get('https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/',{key,steamid,include_appinfo:1,include_played_free_games:1});if(!Number.isInteger(d.response?.game_count))throw Error('library');return {games:(d.response.games||[]).map(g=>({id:String(g.appid),name:g.name,playtime:g.playtime_forever,lastPlayed:g.rtime_last_played})),reportedCount:d.response.game_count};}
 const d=await get('https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v1/',{key,steamid,count:30});
 if(!Number.isInteger(d.response?.total_count))throw Error('response');
 return {games:(d.response.games||[]).map(g=>({id:String(g.appid),name:g.name,playtime:g.playtime_forever,recentPlaytime:g.playtime_2weeks})),reportedCount:d.response.total_count};
 }
 const y=process.env.RA_API_KEY,u=process.env.RA_USERNAME;
 if(!y||!u)throw Error('configuration');
 const now=Math.floor(Date.now()/1000);
 const cursor=Number(await redis(['GET','xpa:owner:ra:discovery-cursor']))||now-7*86400;
 const f=Math.max(0,Math.min(cursor,now)-300),t=Math.min(now,f+7*86400);
 const d=await get('https://retroachievements.org/API/API_GetAchievementsEarnedBetween.php',{y,u,f,t});
 if(!Array.isArray(d))throw Error('response');
 const ids=[...new Set(d.map(a=>String(a.GameID)))];
 if(ids.some(id=>!/^\d{1,12}$/.test(id)))throw Error('invalid event');
 // Persist work before advancing discovery cursor. Repeated discovery is safe.
 if(ids.length)await redis(['ZADD','xpa:owner:ra:pending','NX',...ids.flatMap(id=>[t,id])]);
 await redis(['SET','xpa:owner:ra:discovery-cursor',String(t)]);
 const pending=await redis(['ZRANGE','xpa:owner:ra:pending',0,99]);
 return {catchingUp:t<now,windowStart:new Date(f*1000).toISOString(),windowEnd:new Date(t*1000).toISOString(),events:d.map(a=>({gameId:String(a.GameID),achievementId:String(a.AchievementID),date:a.Date,hardcore:Number(a.HardcoreMode)===1})),gameIds:pending};
}
export default {async fetch(request){
 if(!authorized(request)&&!sessionValid(request))return json({error:'unauthorized'},401);
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 const provider=new URL(request.url).searchParams.get('provider');
 if(!['steam','ra'].includes(provider))return json({error:'invalid_provider'},400);
 const library=provider==='steam'&&new URL(request.url).searchParams.get('scope')==='library';
 const key='xpa:owner:recent-activity:'+provider+(library?':library':'');
 try{const cached=await redis(['GET',key]);if(cached)return json({...JSON.parse(cached),cached:true});
 const result={provider,checkedAt:new Date().toISOString(),...await discover(provider,library)};
 await redis(['SET',key,JSON.stringify(result),'EX',library?3600:300]);
 return json({...result,cached:false});
 }catch{return json({error:'activity_unavailable'},503)}
}};
