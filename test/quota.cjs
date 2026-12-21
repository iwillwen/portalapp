// Run after npm run build:pages. Use an isolated in-memory D1 database.
const {Miniflare,convertV4MiniflareOptions}=require('miniflare')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const hex=()=>require('node:crypto').randomBytes(32).toString('hex')
async function run(){
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'quota',modules:true,script:'export default {}',d1Databases:['PAIR_DB']}]}))
  try{
    const worker=(await import('../build/cloudflare-pages/_worker.js/index.js')).default
    const db=await mf.getD1Database('PAIR_DB')
    const schema=readFileSync('services/signaling/schema.sql','utf8').replace(/--.*/g,'')
    for(const sql of schema.split(';'))if(sql.trim())await db.prepare(sql).run()
    const owner=hex(),envelope=hex(),ip='192.0.2.1'
    async function send(op,id=hex(),source=ip,path='/pair'){
      const headers={'Content-Type':'application/json','CF-Connecting-IP':source,'X-Forwarded-For':hex()}
      const request=new Request('https://example.org'+path,{method:'POST',headers,
        body:JSON.stringify({op,id,owner,envelope})})
      return worker.fetch(request,{PAIR_DB:db})
    }
    const first=hex()
    assert.equal((await send('create',first)).status,200)
    assert.equal((await send('create',first)).status,409)
    assert.equal((await send('cancel',first)).status,200)
    const ids=Array.from({length:61},hex)
    const responses=await Promise.all(ids.map(id=>send('create',id)))
    assert.equal(responses.filter(r=>r.status===200).length,59)
    const active=ids[responses.findIndex(r=>r.status===200)]
    assert.equal((await send('get',active)).status,200)
    const limited=await send('reply',hex(),ip,'/store/'+hex().slice(0,32)+'/pair')
    assert.equal(limited.status,429)
    assert.ok(Number(limited.headers.get('Retry-After'))>0)
    assert.equal((await send('reply',hex(),'192.0.2.2')).status,200)
    for(const addr of ['2001:db8::1','2001:db8:0:0:abcd::9'])assert.equal((await send('create',hex(),addr)).status,200)
    assert.equal(await db.prepare('SELECT count(DISTINCT source) AS n FROM pair_issues').first('n'),3)
    await db.prepare('UPDATE pair_issues SET expires=unixepoch()-1').run()
    assert.equal((await send('create')).status,200)
    console.log('PASS concurrent quota, cancellation, scope, polling, IP isolation, IPv6 /64 and expiry')
  }finally{await mf.dispose()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
