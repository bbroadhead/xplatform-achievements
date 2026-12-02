import test from 'node:test';
import assert from 'node:assert/strict';
import {authorized,seal,unseal} from '../lib/security.mjs';
import session,{sessionValid} from '../api/session.mjs';
process.env.XPA_OWNER_TOKEN='test-only-owner-token-'.repeat(3);
process.env.XPA_ENCRYPTION_KEY='ab'.repeat(32);
const origin='https://xplatform-achievements.vercel.app';
const req=(method='GET',headers={})=>new Request(origin+'/api/session',{method,headers});
const auth='Bearer '+process.env.XPA_OWNER_TOKEN;
test('owner authorization rejects missing and incorrect tokens',()=>{
 assert.equal(authorized(req()),false);
 assert.equal(authorized(req('GET',{authorization:'Bearer wrong'})),false);
 assert.equal(authorized(req('GET',{authorization:auth})),true);
});
test('encrypted credentials are randomized and context bound',()=>{
 const value={accessToken:'test-secret'};
 const a=seal(value,'epic'),b=seal(value,'epic');
 assert.notEqual(a,b);assert.deepEqual(unseal(a,'epic'),value);
 assert.throws(()=>unseal(a,'gog'));
 const parts=a.split('.');const tag=Buffer.from(parts[2],'base64url');tag[0]^=1;parts[2]=tag.toString('base64url');
 assert.throws(()=>unseal(parts.join('.'),'epic'));
});
test('login rejects cross-origin and invalid credentials',async()=>{
 assert.equal((await session.fetch(req('POST',{origin:'https://example.org',authorization:auth}))).status,403);
 assert.equal((await session.fetch(req('POST',{origin}))).status,401);
});
test('login issues secure cookie and logout expires it',async()=>{
 const response=await session.fetch(req('POST',{origin,authorization:auth}));
 assert.equal(response.status,200);
 const cookie=response.headers.get('set-cookie');
 for(const flag of ['Secure','HttpOnly','SameSite=Strict','Path=/'])assert.ok(cookie.includes(flag));
 assert.equal(sessionValid(req('GET',{cookie:cookie.split(';')[0]})),true);
 const logout=await session.fetch(req('DELETE',{origin}));
 assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
});
test('expired and malformed sessions are rejected',()=>{
 const expired=seal({owner:true,expires:Date.now()-1000},'xpa:session');
 assert.equal(sessionValid(req('GET',{cookie:'__Host-xpa-session='+expired})),false);
 assert.equal(sessionValid(req('GET',{cookie:'__Host-xpa-session=invalid'})),false);
});
