import {authorized,json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!r.ok)throw Error('cache');const d=await r.json();if(d.error)throw Error('cache');return d.result;
}
export default {async fetch(request){
 if(!authorized(request)&&!sessionValid(request))return json({error:'unauthorized'},401);
 if(request.method!=='GET')return json({error:'method_not_allowed'},405);
 const offset=Number(new URL(request.url).searchParams.get('offset')||0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>100000)return json({error:'invalid_offset'},400);
 try{
 const ids=await redis(['ZREVRANGE','xpa:owner:progress:index',offset,offset+19]);
 if(!Array.isArray(ids))throw Error('index');
 const keys=ids.filter(id=>/^(steam|ra):\d{1,12}$/.test(id)).map(id=>'xpa:owner:progress:'+id);
 const values=keys.length?await redis(['MGET',...keys]):[];
 return json({games:values.filter(Boolean).map(v=>JSON.parse(v)),nextOffset:ids.length===20?offset+20:null});
 }catch{return json({error:'cache_unavailable'},503)}
}};
