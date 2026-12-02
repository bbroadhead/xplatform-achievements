import { createHash, timingSafeEqual, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
const digest=s=>createHash('sha256').update(s).digest();
export function authorized(request){
 const secret=process.env.XPA_OWNER_TOKEN;
 if(!secret || secret.length<32) return false;
 const header=request.headers.get('authorization')||'';
 return timingSafeEqual(digest(header),digest('Bearer '+secret));
}
function key(){
 const raw=process.env.XPA_ENCRYPTION_KEY||'';
 if(!/^[a-fA-F0-9]{64}$/.test(raw)) throw new Error('Encryption key unavailable');
 return Buffer.from(raw,'hex');
}
export function seal(value,context){
 const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key(),iv);
 cipher.setAAD(Buffer.from(context));
 const body=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
 return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),body.toString('base64url')].join('.');
}
export function unseal(value,context){
 const [version,iv,tag,body]=value.split('.');
 if(version!=='v1') throw new Error('Unsupported ciphertext');
 const decipher=createDecipheriv('aes-256-gcm',key(),Buffer.from(iv,'base64url'));
 decipher.setAAD(Buffer.from(context));decipher.setAuthTag(Buffer.from(tag,'base64url'));
 return JSON.parse(Buffer.concat([decipher.update(Buffer.from(body,'base64url')),decipher.final()]).toString('utf8'));
}
export function json(value,status=200){
 return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
