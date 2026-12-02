import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyEpicCatalog} from '../api/game-progress.mjs';
test('explicit empty catalog means no achievements',()=>assert.equal(classifyEpicCatalog({totalAchievements:0,achievements:[]}),'none'));
test('complete nonempty catalog supports achievements',()=>assert.equal(classifyEpicCatalog({totalAchievements:1,achievements:[{achievement:{name:'a'}}]}),'supported'));
test('missing or incomplete catalogs never mean no achievements',()=>{
 for(const value of [null,{}, {totalAchievements:0,achievements:null},{totalAchievements:1,achievements:[]},{totalAchievements:-1,achievements:[]},{totalAchievements:'0',achievements:[]}])assert.throws(()=>classifyEpicCatalog(value));
});
test('duplicate or missing achievement IDs are rejected',()=>{
 for(const achievements of [[{}],[{achievement:{name:'a'}},{achievement:{name:'a'}}]])assert.throws(()=>classifyEpicCatalog({totalAchievements:achievements.length,achievements}));
});
