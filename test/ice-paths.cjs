const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { runInNewContext } = require('node:vm')
const result = buildSync({entryPoints:['packages/sdk/src/pair.ts'],format:'iife',globalName:'sdk',write:false})
const { Pair } = runInNewContext(result.outputFiles[0].text+';sdk',{TextEncoder,TextDecoder})
const fields = ['a=ice-ufrag:test','a=ice-pwd:'+'a'.repeat(22),'a=setup:actpass','a=fingerprint:sha-256 '+'F'.repeat(64)]
const candidate = (host,port,cost=10) => 'a=candidate:1 1 udp 100 '+host+' '+port+' typ host network-cost '+cost
function pack(lines){
  const token='web~'+Pair.pack([...fields,...lines].join('\r\n'),true)
  Pair.unpack(token,'offer')
  assert.ok(token.split('~').at(-1).length<=300)
  return token.split('~').at(-1).split(',')
}
const wifi=candidate('192.168.1.10',4567)
const mobile=Array.from({length:15},(_,i)=>candidate('10.0.0.1',5000+i,900))
const paths=pack([...mobile,wifi,wifi,candidate('8.8.8.8',1234)])
assert.equal(paths[0],'192.168.1.10:4567')
assert.equal(paths.length,16)
assert.equal(new Set(paths).size,16)
const mdns=mobile.map((_,i)=>candidate('a'.repeat(35)+i+'.local',6000+i))
assert.ok(pack(mdns).length>4)
assert.throws(()=>pack([candidate('8.8.8.8',80)]),/NO_LAN/)
console.log('PASS late Wi-Fi candidate, duplicate removal, mDNS budget, no public IP')
