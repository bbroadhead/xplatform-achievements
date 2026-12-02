import { sessionValid } from './session.mjs';
import { authorized, json } from '../lib/security.mjs';
export default {
 async fetch(request){
  if(request.method!=='GET') return json({error:'method_not_allowed'},405);
  if(!authorized(request) && !sessionValid(request)) return json({error:'unauthorized'},401);
  const key=process.env.ITCH_API_KEY;
  if(!key) return json({error:'itch_not_configured'},503);
  try {
   const response=await fetch('https://itch.io/api/1/'+encodeURIComponent(key)+'/me',{redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!response.ok) return json({error:'itch_request_failed'},502);
   const data=await response.json();
   if(!data.user || data.errors) return json({error:'itch_profile_unavailable'},502);
   const u=data.user;
   return json({platform:'itch.io',profile:{id:u.id,username:u.username,displayName:u.display_name||u.username,avatar:u.cover_url||null,url:u.url||null}});
  } catch {return json({error:'itch_request_failed'},502)}
 }
};
