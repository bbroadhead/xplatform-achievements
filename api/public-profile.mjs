import {json,authorized} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
const query=`query Profile($id: ID!, $page: Int!) {
 profile(id:$id) {
 accountId displayName
 highlights { level totalXP totalGames totalAchievements totalPlatinums }
 games(limit:100,page:$page) { total page limit elements { sandboxId title imageUrl unlocked total completionPercent earnedXP totalXP hasPlatinum } }
 recentActivity(limit:8) { type sandboxId gameTitle occurredAt }
 }
}`;
export default {async fetch(request){
 if(!authorized(request)&&!sessionValid(request))return json({error:'unauthorized'},401);
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 const id=new URL(request.url).searchParams.get('id')||process.env.EPIC_ACCOUNT_ID||'';
 if(!/^[a-f0-9]{32}$/i.test(id))return json({error:'invalid_account_id'},400);
 try{
 const page=Number(new URL(request.url).searchParams.get('page')||1);
 if(!Number.isInteger(page)||page<1||page>10000)return json({error:'invalid_page'},400);
 const r=await fetch('https://api.egdata.app/graphql',{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({query,variables:{id,page}}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)return json({error:'upstream_failed',status:r.status},502);
 const d=await r.json();
 if(d.errors?.length)return json({error:'upstream_graphql_error'},502);
 if(!d.data?.profile)return json({error:'profile_unavailable'},404);
 return json({source:'egdata',profile:d.data.profile});
 }catch{return json({error:'profile_request_failed'},503)}
}};
