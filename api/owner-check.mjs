import { sessionValid } from './session.mjs';
import { authorized, seal, unseal, json } from '../lib/security.mjs';
export default {
 async fetch(request){
  if(request.method!=='GET') return json({error:'method_not_allowed'},405);
  if(!authorized(request) && !sessionValid(request)) return json({error:'unauthorized'},401);
  try {
   const probe=seal({ready:true},'xpa:readiness');
   if(!unseal(probe,'xpa:readiness').ready) throw new Error();
   return json({authenticated:true,encryption:'ready'});
  } catch {return json({authenticated:true,encryption:'not_ready'},503)}
 }
};
