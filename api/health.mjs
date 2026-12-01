// Public health check: never returns credentials, database contents or raw errors.
const headers = {'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'};
export default {
  async fetch(request) {
    if (request.method !== 'GET') return new Response(null,{status:405,headers:{...headers,Allow:'GET'}});
    const url=process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
    const token=process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
    let database='not_configured';
    if (url && token) {
      try {
        const endpoint=new URL(url);
        if(endpoint.protocol !== 'https:') throw new Error('Invalid endpoint');
        const response=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(['PING']),signal:AbortSignal.timeout(5000),redirect:'error'});
        const result=await response.json();
        database=response.ok && result.result==='PONG'?'connected':'unavailable';
      } catch {database='unavailable'}
    }
    return new Response(JSON.stringify({service:'xplatform-achievements',apiVersion:1,backend:'online',database}),{status:database==='connected'?200:503,headers});
  }
};
