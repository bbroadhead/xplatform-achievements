import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const html=readFileSync('index.html','utf8');
const norm=html.slice(html.indexOf('const normGuide='),html.indexOf('const guideAlias='));
const code=html.slice(html.indexOf('const INDEX_VERSION='),html.indexOf('function excerpts('));
const {buildIndex,INDEX_VERSION}=new Function(norm+code+'return {buildIndex,INDEX_VERSION}')();
const catalog=JSON.parse(readFileSync('guides/catalog.json','utf8'));
const files=[...new Set(Object.values(catalog).flatMap(v=>v.split('|')))];
const actual=readdirSync('guides').filter(n=>n.endsWith('.txt')).map(n=>n.slice(0,-4));
if(files.some(n=>!actual.includes(n))||actual.some(n=>!files.includes(n)))throw Error('Guide catalog mismatch');
mkdirSync('guides/indexes',{recursive:true});
for(const n of files){const t=readFileSync(join('guides',n+'.txt'),'utf8');let hash=2166136261;for(let i=0;i<t.length;i++)hash=Math.imul(hash^t.charCodeAt(i),16777619);writeFileSync(join('guides/indexes',n+'.json'),JSON.stringify({version:INDEX_VERSION,hash,length:t.length,index:buildIndex(t)}));}
console.log('Indexed '+files.length+' guides');
