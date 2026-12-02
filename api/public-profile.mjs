import {json,authorized,seal,unseal} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
const storageKey='xpa:owner:epic-public-profile';
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error('storage');const d=await r.json();if(d.error)throw Error('storage');return d.result;
}
const query=`query Profile($id: ID!) {
 profile(id:$id) {
 accountId displayName
 highlights { level totalXP totalGames totalAchievements totalPlatinums }
 featuredGames(limit:6) { sandboxId title completionPercent earnedXP totalXP hasPlatinum }
 recentActivity(limit:8) { type sandboxId gameTitle occurredAt }
 }
}`;
export default {async fetch(request){
 if(!authorized(request)&&!sessionValid(request))return json({error:'unauthorized'},401);
 if(!['GET','POST','DELETE'].includes(request.method))return json({error:'method_not_allowed'},405);
 if(request.method!=='GET'&&!authorized(request)&&request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
 try{
 if(request.method==='DELETE'){await redis(['DEL',storageKey]);return json({connected:false})}
 const raw=await redis(['GET',storageKey]),saved=raw?unseal(raw,storageKey):null;
 const body=request.method==='POST'?await request.json():{};
 const url=new URL(request.url);
 if(request.method==='GET'&&!url.searchParams.has('id'))return json(saved?{connected:true,profile:saved.profile,checkedAt:saved.checkedAt}:{connected:false});
 const id=body.id||(body.action==='refresh'?saved?.id:null)||url.searchParams.get('id')||'';
 if(!/^[a-f0-9]{32}$/i.test(id))return json({error:'invalid_account_id'},400);
 const r=await fetch('https://api.egdata.app/graphql',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({query,variables:{id}}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)return json({error:'upstream_failed',status:r.status},502);
 const d=await r.json();
 if(d.errors?.length)return json({error:'upstream_graphql_error'},502);
 if(!d.data?.profile)return json({error:'profile_unavailable'},404);
 const checkedAt=new Date().toISOString(),profile=d.data.profile;
 if(String(profile.accountId).toLowerCase()!==id.toLowerCase())return json({error:'profile_mismatch'},502);
 if(request.method==='POST')await redis(['SET',storageKey,seal({id,profile,checkedAt},storageKey)]);
 return json({source:'egdata',connected:request.method==='POST',profile,checkedAt});
 }catch{return json({error:'profile_request_failed'},503)}
}};
