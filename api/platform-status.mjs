import {authorized,json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
async function get(url,params){
 const r=await fetch(url+'?'+new URLSearchParams(params),{redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/json'}});
 if(!r.ok)throw Error('upstream');
 return r.json();
}
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error('cache');const d=await r.json();if(d.error)throw Error('cache');return d.result;
}
async function cached(name,fn){
 const key='xpa:owner:platform-status:'+name;
 try{const v=await redis(['GET',key]);if(v)return {...JSON.parse(v),cached:true}}catch{}
 const result=await fn();
 if(result.connected)try{await redis(['SET',key,JSON.stringify(result),'EX',300])}catch{}
 return {...result,cached:false};
}
async function steam(){
 const key=process.env.STEAM_API_KEY,steamid=process.env.STEAM_USER_ID;
 if(!key||!steamid)return {configured:false,connected:false};
 const d=await get('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/',{key,steamids:steamid});
 const p=d.response?.players?.find(p=>p.steamid===steamid);
 if(!p)throw Error('profile');
 return {configured:true,connected:true,profile:{name:p.personaname,avatar:p.avatarfull},checkedAt:new Date().toISOString()};
}
async function ra(){
 const y=process.env.RA_API_KEY,u=process.env.RA_USERNAME;
 if(!y||!u)return {configured:false,connected:false};
 const d=await get('https://retroachievements.org/API/API_GetUserProfile.php',{y,u});
 if(!d.User||d.User.toLowerCase()!==u.toLowerCase())throw Error('profile');
 return {configured:true,connected:true,profile:{name:d.User,points:d.TotalPoints??null,softcorePoints:d.TotalSoftcorePoints??null},checkedAt:new Date().toISOString()};
}
export default {async fetch(request){
 if(!authorized(request)&&!sessionValid(request))return json({error:'unauthorized'},401);
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 const entries=await Promise.all(Object.entries({steam,ra}).map(async ([name,fn])=>{
 try{return [name,await cached(name,fn)]}catch{return [name,{configured:true,connected:false,error:'profile_check_failed'}]}
 }));
 const result=Object.fromEntries(entries);
 try{const times=await redis(['MGET','xpa:owner:last-game-sync:steam','xpa:owner:last-game-sync:ra']);for(const [i,p] of ['steam','ra'].entries()){const t=Number(times[i]);if(t>0)result[p].lastGameSync=new Date(t*1000).toISOString()}}catch{}
 return json(result);
}};
