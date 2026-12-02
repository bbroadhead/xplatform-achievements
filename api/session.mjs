import { authorized, seal, unseal, json } from '../lib/security.mjs';
const cookie='__Host-xpa-session';
const sessionSeconds=30*86400;
export function sessionValid(request){
 try {
 const value=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
 if(!value)return false;
 const session=unseal(value,'xpa:session');
 return session.owner===true && Number.isFinite(session.expires) && session.expires>Date.now();
 }catch{return false}
}
export default {async fetch(request){
 if(request.method==='GET')return json({authenticated:sessionValid(request)});
 if(!['POST','DELETE'].includes(request.method))return json({error:'method_not_allowed'},405);
 if(request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
 if(request.method==='POST'&&!authorized(request))return json({error:'unauthorized'},401);
 try{
 const login=request.method==='POST';
 const value=login?seal({owner:true,expires:Date.now()+sessionSeconds*1000},'xpa:session'):'';
 const response=json({authenticated:login});
 response.headers.set('Set-Cookie',cookie+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+(login?sessionSeconds:0));
 return response;
 }catch{return json({error:'session_unavailable'},503)}
}};
