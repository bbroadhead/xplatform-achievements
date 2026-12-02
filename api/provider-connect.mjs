import {json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
import {saveCredentials,loadCredentials,deleteCredentials,withProviderLock} from '../lib/vault.mjs';
const redirect='https://embed.gog.com/on_login_success?origin=client';
const providers={
 epic:{url:'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token',id:'EPIC_CLIENT_ID',secret:'EPIC_CLIENT_SECRET'},
 gog:{url:'https://auth.gog.com/token',id:'GOG_CLIENT_ID',secret:'GOG_CLIENT_SECRET'}
};
export default {async fetch(request){
 if(!sessionValid(request))return json({error:'unauthorized'},401);
 const provider=new URL(request.url).searchParams.get('provider');
 if(!Object.hasOwn(providers,provider))return json({error:'invalid_provider'},400);
 const p=providers[provider],id=process.env[p.id],secret=process.env[p.secret];
 try{
 if(request.method==='GET'){
 const saved=await loadCredentials(provider);
 return json({configured:!!(id&&secret),loginUrl:id&&secret?(provider==='epic'?'https://www.epicgames.com/id/login?redirectUrl='+encodeURIComponent('https://www.epicgames.com/id/api/redirect?clientId='+encodeURIComponent(id)+'&responseType=code'):'https://auth.gog.com/auth?'+new URLSearchParams({client_id:id,redirect_uri:redirect,response_type:'code',layout:'client2'})):null,connected:!!saved,refreshNeeded:!!saved&&saved.expiresAt<=Date.now()+300000,profile:saved?.profile||null});
 }
 if(request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
 return await withProviderLock(provider,async()=>{
 if(request.method==='DELETE'){await deleteCredentials(provider);return json({connected:false})}
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 if(!id||!secret)return json({error:'provider_not_configured'},503);
 const body=await request.json(),code=body.code;
 const refreshing=body.action==='refresh';
 const previous=refreshing?await loadCredentials(provider):null;
 if(refreshing&&!previous)return json({error:'not_connected'},409);
 if(refreshing&&previous.expiresAt>Date.now()+300000)return json({connected:true,profile:previous.profile,renewed:false});
 if(!refreshing&&(typeof code!=='string'||!code.trim()||code.length>4096))return json({error:'invalid_code'},400);
 const form=new URLSearchParams(refreshing?{grant_type:'refresh_token',refresh_token:previous.refreshToken}:{grant_type:'authorization_code',code:code.trim()});
 let url=p.url,options={method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+Buffer.from(id+':'+secret).toString('base64')},body:form};
 if(provider==='gog'){form.set('client_id',id);form.set('client_secret',secret);form.set('redirect_uri',redirect);url+='?'+form.toString();options={method:'GET'}}
 else form.set('token_type','eg1');
 const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok){const failure=await response.json().catch(()=>({}));if(refreshing&&failure.error==='invalid_grant')return json({error:'reauthorization_required'},409);return json({error:'provider_authorization_failed'},502);}
 const t=await response.json();if(!t.access_token||!(t.refresh_token||previous?.refreshToken))return json({error:'provider_token_missing'},502);
 const profile={id:String(t.account_id||t.user_id||previous?.profile?.id||''),displayName:t.displayName||previous?.profile?.displayName||null};
 await saveCredentials(provider,{accessToken:t.access_token,refreshToken:t.refresh_token||previous?.refreshToken,expiresAt:Date.now()+Number(t.expires_in||0)*1000,profile});
 return json({connected:true,profile,renewed:refreshing});
 });
 }catch{return json({error:'connection_unavailable'},503)}
}};
