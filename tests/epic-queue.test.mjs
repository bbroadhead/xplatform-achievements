import test from 'node:test';
import assert from 'node:assert/strict';
import {buildEpicQueue} from '../api/game-progress.mjs';
const now=200000;
const library={updated:'2026-01-01',source:'epic-cloud',pending:0,games:[{id:'a',namespace:'na'},{id:'b',namespace:'nb'},{id:'c',namespace:'nc'}]};
const queue=(done=[],tried=[],unsupported=[],activity=[],lib=library)=>buildEpicQueue(lib,new Map(done),new Map(tried),unsupported,new Map(activity),now);
test('initial import resumes only unfinished games',()=>{
 const q=queue([['a',now-10]]);
 assert.equal(q.initialComplete,false);assert.equal(q.completed,1);assert.deepEqual(q.gameIds,['b','c']);
});
test('failed attempts remain pending but respect retry cooldown',()=>{
 const q=queue([], [['a',now-20],['b',now-301]]);
 assert.equal(q.retryPending,2);assert.deepEqual(q.gameIds,['c','b']);
});
test('metadata pending prevents completion',()=>{
 const q=queue([['a',now],['b',now],['c',now]],[],[],[],{...library,pending:1});
 assert.equal(q.initialComplete,false);
});
test('confirmed empty catalogs count toward completion',()=>{
 const q=queue([['a',now],['b',now],['c',now]],[],['a']);
 assert.equal(q.initialComplete,true);assert.equal(q.noAchievements,1);assert.equal(q.eligible,0);
});
test('recent activity outranks daily reconciliation',()=>{
 const q=queue([['a',now-90000],['b',now-1000],['c',now]],[],[],[['nb',now-100]]);
 assert.deepEqual(q.gameIds,['b','a']);
});
test('queue batches are bounded to five',()=>{
 const q=queue([],[],[],[],{...library,games:Array.from({length:9},(_,i)=>({id:String(i),namespace:'n'+i}))});
 assert.equal(q.eligible,9);assert.equal(q.gameIds.length,5);
});
