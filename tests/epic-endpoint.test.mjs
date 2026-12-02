import test from 'node:test';
import assert from 'node:assert/strict';
import endpoint from '../api/game-progress.mjs';
import {seal} from '../lib/security.mjs';
process.env.XPA_OWNER_TOKEN='test-only-token-'.repeat(4);
process.env.XPA_ENCRYPTION_KEY='ab'.repeat(32);
process.env.KV_REST_API_URL='https://redis.example.test';
process.env.KV_REST_API_TOKEN='test';
const prefix='xpa:owner:';
const request=(id='a',authorized=true)=>new Request('https://xplatform-achievements.vercel.app/api/game-progress?provider=epic&id='+id,{method:'POST',headers:authorized?{authorization:'Bearer '+process.env.XPA_OWNER_TOKEN}:{}});
function fixture(schema){
 const store=new Map();
 store.set(prefix+'library:epic',JSON.stringify({games:[{id:'a',name:'Test Game',namespace:'na'}]}));
 const key=prefix+'credentials:epic';
 store.set(key,seal({accessToken:'fake',expiresAt:Date.now()+60000,profile:{id:'test'}},key));
 const commands=[];let upstream=0;
 const fetcher=async(url,options)=>{
 if(String(url)===process.env.KV_REST_API_URL){
 const cmd=JSON.parse(options.body);commands.push(cmd);let result;
 if(cmd[0]==='GET')result=store.get(cmd[1])??null;
 else if(cmd[0]==='SET'){if(cmd.includes('NX')&&store.has(cmd[1]))result=null;else{store.set(cmd[1],cmd[2]);result='OK'}}
 else if(cmd[0]==='ZADD'||cmd[0]==='EVAL')result=1;
 else throw Error('Unexpected Redis command '+cmd[0]);
 return Response.json({result});
 }
 if(String(url)==='https://launcher.store.epicgames.com/graphql'){
 upstream++;return Response.json({data:{Achievement:{productAchievementsRecordBySandbox:schema}}});
 }
 throw Error('Unexpected upstream');
 };
 return {store,commands,fetcher,upstream:()=>upstream};
}
test('unauthorized endpoint never calls upstream',async t=>{
 t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected network')});
 assert.equal((await endpoint.fetch(request('a',false))).status,401);
});
test('explicit empty catalog is persisted and completed',async t=>{
 const f=fixture({totalAchievements:0,achievements:[]});t.mock.method(globalThis,'fetch',f.fetcher);
 const response=await endpoint.fetch(request());assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.game.achievementSupport,'none');assert.equal(f.upstream(),1);
 assert.equal(JSON.parse(f.store.get(prefix+'progress:epic:a')).total,0);
 assert.ok(f.commands.some(c=>c[0]==='EVAL'&&c.includes(prefix+'epic:completed')&&c.includes('none')));
});
test('incomplete catalog records attempt but never completion',async t=>{
 const f=fixture({totalAchievements:1,achievements:[]});t.mock.method(globalThis,'fetch',f.fetcher);
 const response=await endpoint.fetch(request());assert.equal(response.status,502);
 assert.ok(f.commands.some(c=>c[0]==='ZADD'&&c[1]===prefix+'epic:attempts'));
 assert.equal(f.store.has(prefix+'progress:epic:a'),false);
 assert.equal(f.commands.some(c=>c[0]==='EVAL'&&c.includes(prefix+'epic:completed')),false);
});
