import {authorized,json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
import {loadCredentials,withProviderLock} from '../lib/vault.mjs';
const platforms=new Set(['epic','gog']);
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error();const d=await r.json();if(d.error)throw Error();return d.result;
}
export default {async fetch(request){
 const bearer=authorized(request);
 if(!bearer&&!sessionValid(request))return json({error:'unauthorized'},401);
 const platform=new URL(request.url).searchParams.get('provider');
 if(!platforms.has(platform))return json({error:'invalid_provider'},400);
 const key='xpa:owner:library:'+platform;
 try{
 if(request.method==='GET'){const v=await redis(['GET',key]);return json(v?JSON.parse(v):{games:[],updated:null})}
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 if(!bearer&&request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
 const raw=await request.text();if(raw.length>2000000)return json({error:'snapshot_too_large'},413);
 const body=JSON.parse(raw);
 if(platform==='gog'&&body.action==='cloud-import')return await withProviderLock('gog',async()=>{
 const credentials=await loadCredentials('gog');
 if(!credentials)return json({error:'not_connected'},409);
 if(credentials.expiresAt<=Date.now())return json({error:'renewal_required'},409);
 const games=new Map();let expected=null;
 const old=await redis(['GET',key]),previous=new Map((old?JSON.parse(old).games:[]).map(g=>[String(g.id),g]));
 for(let page=1;page<=20;page++){
 const url=new URL('https://embed.gog.com/account/getFilteredProducts');
 url.search=new URLSearchParams({mediaType:'1',page:String(page),sortBy:'title'}).toString();
 const response=await fetch(url,{headers:{Authorization:'Bearer '+credentials.accessToken,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(4000)});
 if(!response.ok)return json({error:'gog_library_unavailable'},502);
 const d=await response.json(),pages=Number(d.totalPages),count=Number(d.totalProducts);
 if(!Array.isArray(d.products)||Number(d.page)!==page||!Number.isInteger(pages)||pages<0||pages>20||!Number.isInteger(count)||count<0||d.totalProducts==null||d.totalPages==null)return json({error:'unexpected_library_response'},502);
 if(expected===null)expected=count;if(expected!==count)return json({error:'incomplete_library'},502);
 for(const product of d.products){
 const id=String(product.id??''),name=product.title;
 if(!/^\d{1,20}$/.test(id)||typeof name!=='string'||!name.trim()||name.length>500||games.has(id))return json({error:'unexpected_library_response'},502);
 let artwork;try{const u=new URL(String(product.image||'').replace(/^\/\//,'https://'));if(u.protocol==='https:'&&(u.hostname==='gog.com'||u.hostname.endsWith('.gog.com')))artwork=u.href}catch{}
 games.set(id,{total:null,unlocked:null,achievementCatalogPending:true,...previous.get(id),id,name,platform:'GOG',...(artwork?{artwork}:{})});
 }
 if(page>=pages)break;
 }
 if(games.size!==expected)return json({error:'incomplete_library'},502);
 const snapshot={games:[...games.values()],updated:new Date().toISOString(),source:'gog-cloud'};
 await redis(['SET',key,JSON.stringify(snapshot)]);
 return json({imported:games.size,total:games.size,updated:snapshot.updated});
 });
 if(platform==='epic'&&body.action==='cloud-import')return await withProviderLock('epic',async()=>{
 const credentials=await loadCredentials('epic');
 if(!credentials)return json({error:'not_connected'},409);
 if(credentials.expiresAt<=Date.now())return json({error:'renewal_required'},409);
 const records=[];let cursor='';const seen=new Set();
 for(let page=0;page<20;page++){
 const url=new URL('https://library-service.live.use1a.on.epicgames.com/library/api/public/items');
 url.searchParams.set('includeMetadata','true');if(cursor)url.searchParams.set('cursor',cursor);
 const response=await fetch(url,{headers:{Authorization:'Bearer '+credentials.accessToken,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok)return json({error:'epic_library_unavailable'},502);
 const data=await response.json();if(!Array.isArray(data.records)||!data.responseMetadata)return json({error:'unexpected_library_response'},502);
 records.push(...data.records);cursor=data.responseMetadata.nextCursor;
 if(!cursor)break;if(seen.has(cursor)||page===19)return json({error:'incomplete_library'},502);seen.add(cursor);
 }
 const old=await redis(['GET',key]),previous=old?JSON.parse(old):{games:[]};
 const games=new Map(previous.games.map(g=>[g.id,g]));let recognized=0,excluded=0,pending=0;
 const groups=new Map(),metadata=new Map();
 const stateKey=key+':catalog-state';const savedState=await redis(['GET',stateKey]);const state=new Map(Object.entries(savedState?JSON.parse(savedState):{}));const now=Date.now();const active=new Set();
 const valid=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(v);
 for(const rec of records){
 if(!valid(rec.namespace)||!valid(rec.catalogItemId)||!valid(rec.appName)||rec.namespace==='ue'||rec.sandboxType==='PRIVATE')continue;
 const k=rec.namespace+':'+rec.catalogItemId,oldGame=games.get(rec.appName);active.add(k);
 const prior=state.get(k);if(prior?.excluded&&now-prior.checked<7*86400000){metadata.set(k,{excluded:true});continue}
 if(oldGame?.catalogItemId===rec.catalogItemId&&Date.now()-Number(oldGame.catalogChecked)<7*86400000){metadata.set(k,{cached:oldGame});continue}
 if(!groups.has(rec.namespace))groups.set(rec.namespace,new Set());groups.get(rec.namespace).add(rec.catalogItemId);
 }
 const batches=[];for(const [ns,set] of groups){const ids=[...set];for(let i=0;i<ids.length;i+=20)batches.push([ns,ids.slice(i,i+20)])}
 // Bound each request; subsequent imports reuse checked metadata and process remaining batches.
 const age=([ns,ids])=>Math.min(...ids.map(id=>state.get(ns+':'+id)?.attempted||0));
 batches.sort((a,b)=>age(a)-age(b));const selected=batches.slice(0,24);
 for(const [ns,ids] of selected)for(const id of ids){const k=ns+':'+id;state.set(k,{...state.get(k),attempted:now})}
 for(let i=0;i<selected.length;i+=6)await Promise.all(selected.slice(i,i+6).map(async ([ns,ids])=>{
 try{
 const url=new URL('https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace/'+encodeURIComponent(ns)+'/bulk/items');
 for(const id of ids)url.searchParams.append('id',id);
 for(const [k,v] of Object.entries({includeDLCDetails:'true',includeMainGameDetails:'true',country:'US',locale:'en-US'}))url.searchParams.set(k,v);
 const res=await fetch(url,{headers:{Authorization:'Bearer '+credentials.accessToken,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(4000)});
 if(!res.ok)return;const data=await res.json();
 for(const id of ids)if(data[id]?.id===id)metadata.set(ns+':'+id,data[id]);
 }catch{}
 }));
 for(const record of records){
 const id=record.appName;if(!valid(id))continue;
 if(record.namespace==='ue'||record.sandboxType==='PRIVATE'){excluded++;continue}
 const item=metadata.get(record.namespace+':'+record.catalogItemId);
 if(item?.cached){recognized++;continue}
 if(item?.excluded){excluded++;continue}
 if(!item){pending++;continue}
 const categories=Array.isArray(item.categories)?item.categories.map(x=>String(x.path||'').toLowerCase()):[];
 if(item.mainGameItem?.id||(Array.isArray(item.mainGameItemList)&&item.mainGameItemList.length)||categories.some(x=>/^(dlc|addons|add-ons|games\/addons|games\/dlc)(\/|$)/.test(x))){
 state.set(record.namespace+':'+record.catalogItemId,{excluded:true,checked:now,attempted:now});excluded++;if(games.get(id)?.catalogItemId===record.catalogItemId&&games.get(id)?.achievementCatalogPending===true)games.delete(id);continue;
 }
 const name=item.title;if(typeof name!=='string'||!name.trim()||name.length>500){pending++;continue}
 if(!categories.includes('games')&&!categories.some(x=>x.startsWith('games/'))&&item.entitlementType!=='EXECUTABLE'){pending++;continue}
 const imgs=Array.isArray(item.keyImages)?item.keyImages:[];let artwork;
 for(const type of ['DieselGameBoxTall','DieselGameBox','Thumbnail']){const u=imgs.find(x=>x.type===type)?.url;try{const x=new URL(u);if(x.protocol==='https:'&&(x.hostname==='epicgames.com'||x.hostname.endsWith('.epicgames.com'))){artwork=u;break}}catch{}}
 recognized++;games.set(id,{total:null,unlocked:null,achievementCatalogPending:true,...games.get(id),id,name,platform:'Epic Games',namespace:record.namespace,catalogItemId:record.catalogItemId,catalogChecked:Date.now(),...(artwork?{artwork}:{})});
 }
 await redis(['SET',stateKey,JSON.stringify(Object.fromEntries([...state].filter(([k])=>active.has(k))))]);
 if(records.length&&!recognized&&pending)return json({error:'library_metadata_unrecognized',records:records.length,pending},502);
 const snapshot={games:[...games.values()],updated:new Date().toISOString(),source:'epic-cloud',records:records.length,recognized,excluded,pending};
 await redis(['SET',key,JSON.stringify(snapshot)]);return json({imported:recognized,updated:snapshot.updated,records:records.length,total:snapshot.games.length,excluded,pending});
 });
 if(!Array.isArray(body.games)||body.games.length>10000)return json({error:'invalid_snapshot'},400);
 const ids=new Set(),games=[];
 for(const g of body.games){
 if(!g||typeof g.id!=='string'||!g.id.trim()||g.id.length>200||typeof g.name!=='string'||!g.name.trim()||g.name.length>500||ids.has(g.id))return json({error:'invalid_game'},400);
 ids.add(g.id);games.push({id:g.id,name:g.name,platform:platform==='epic'?'Epic Games':'GOG',total:null,unlocked:null,achievementCatalogPending:true});
 }
 const snapshot={games,updated:new Date().toISOString()};await redis(['SET',key,JSON.stringify(snapshot)]);return json({imported:games.length,updated:snapshot.updated});
 }catch{return json({error:'import_unavailable'},503)}
}};
