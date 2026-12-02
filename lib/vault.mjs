import {randomUUID} from 'node:crypto';
import {seal,unseal} from './security.mjs';
const allowed=new Set(['epic','gog','psn']);
function key(provider){if(!allowed.has(provider))throw Error('Invalid provider');return 'xpa:owner:credentials:'+provider}
async function redis(command){
 const url=process.env.KV_REST_API_URL, token=process.env.KV_REST_API_TOKEN;
 if(!url||!token)throw Error('Storage unavailable');
 const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('Storage unavailable');const d=await r.json();if(d.error)throw Error('Storage unavailable');return d.result;
}
export async function saveCredentials(provider,value){const k=key(provider);await redis(['SET',k,seal(value,k)])}
export async function loadCredentials(provider){const k=key(provider),v=await redis(['GET',k]);return v?unseal(v,k):null}
export async function deleteCredentials(provider){await redis(['DEL',key(provider)])}

export async function withProviderLock(provider,fn){
 const k=key(provider)+':lock',owner=randomUUID();
 if(await redis(['SET',k,owner,'NX','EX',90])!=='OK')throw Error('Provider busy');
 try{return await fn()}finally{await redis(['EVAL',"if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,k,owner]).catch(()=>{})}
}
