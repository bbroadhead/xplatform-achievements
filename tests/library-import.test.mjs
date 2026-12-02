import test from 'node:test';
import assert from 'node:assert/strict';
import endpoint from '../api/library-import.mjs';
import {seal} from '../lib/security.mjs';
process.env.XPA_OWNER_TOKEN='test-owner-'.repeat(5);
process.env.XPA_ENCRYPTION_KEY='ab'.repeat(32);
process.env.KV_REST_API_URL='https://redis.example.test';
process.env.KV_REST_API_TOKEN='test';
const key='xpa:owner:library:epic',cred='xpa:owner:credentials:epic';
const req=()=>new Request('https://xplatform-achievements.vercel.app/api/library-import?provider=epic',{method:'POST',headers:{authorization:'Bearer '+process.env.XPA_OWNER_TOKEN},body:JSON.stringify({action:'cloud-import'})});
const record={namespace:'ns',catalogItemId:'item',appName:'game'};
const item={id:'item',title:'Test Game',categories:[{path:'games'}]};
function fixture({pages=[{records:[record],responseMetadata:{}}],catalog={item},previous,connected=true}={}){
 const store=new Map();let page=0,catalogCalls=0;
 if(connected)store.set(cred,seal({accessToken:'fake',expiresAt:Date.now()+60000},cred));
 if(previous)store.set(key,JSON.stringify(previous));
 const fetcher=async(url,options)=>{
 const u=new URL(url);
 if(u.hostname==='redis.example.test'){
 const [op,k,v,...args]=JSON.parse(options.body);let result;
 if(op==='GET')result=store.get(k)??null;
 else if(op==='SET'){if(args.includes('NX')&&store.has(k))result=null;else{store.set(k,v);result='OK'}}
 else if(op==='EVAL'){store.delete('xpa:owner:credentials:epic:lock');result=1}
 else throw Error('Unexpected Redis command');
 return Response.json({result});
 }
 if(u.hostname.startsWith('library-service'))return Response.json(pages[page++]);
 if(u.hostname.startsWith('catalog-public-service')){catalogCalls++;return Response.json(catalog)}
 throw Error('Unexpected upstream');
 };
 return {store,fetcher,catalogCalls:()=>catalogCalls};
}
test('cloud import preserves existing achievement progress',async t=>{
 const f=fixture({previous:{games:[{id:'game',total:5,unlocked:2,achievementCatalogPending:false}]}});t.mock.method(globalThis,'fetch',f.fetcher);
 assert.equal((await endpoint.fetch(req())).status,200);
 const s=JSON.parse(f.store.get(key));assert.equal(s.games[0].unlocked,2);assert.equal(s.games[0].total,5);assert.equal(s.pending,0);
});
test('DLC is excluded and exclusion is reused on next import',async t=>{
 const f=fixture({pages:[{records:[record],responseMetadata:{}},{records:[record],responseMetadata:{}}],catalog:{item:{...item,categories:[{path:'games/addons'}]}}});t.mock.method(globalThis,'fetch',f.fetcher);
 assert.equal((await endpoint.fetch(req())).status,200);assert.equal((await endpoint.fetch(req())).status,200);
 const s=JSON.parse(f.store.get(key));assert.equal(s.excluded,1);assert.equal(s.games.length,0);assert.equal(f.catalogCalls(),1);
});
test('repeated pagination cursor preserves prior snapshot',async t=>{
 const previous={games:[{id:'old'}]};const p={records:[record],responseMetadata:{nextCursor:'repeat'}};
 const f=fixture({previous,pages:[p,p]});t.mock.method(globalThis,'fetch',f.fetcher);
 const r=await endpoint.fetch(req());assert.equal(r.status,502);assert.equal((await r.json()).error,'incomplete_library');assert.deepEqual(JSON.parse(f.store.get(key)),previous);
});
test('unrecognized metadata retains retry state and prior snapshot',async t=>{
 const previous={games:[{id:'old'}]};const f=fixture({previous,catalog:{}});t.mock.method(globalThis,'fetch',f.fetcher);
 const r=await endpoint.fetch(req());assert.equal(r.status,502);assert.deepEqual(JSON.parse(f.store.get(key)),previous);
 assert.ok(JSON.parse(f.store.get(key+':catalog-state'))['ns:item'].attempted);
});
test('disconnected account cannot start cloud import',async t=>{
 const f=fixture({connected:false});t.mock.method(globalThis,'fetch',f.fetcher);
 assert.equal((await endpoint.fetch(req())).status,409);assert.equal(f.catalogCalls(),0);
});
