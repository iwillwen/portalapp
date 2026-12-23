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
const allowed=['100.64.0.1','100.127.255.254','fd7a:115c:a1e0::42','2001:db8::42','240e:1:2:3:4:5:6:7']
for(const host of allowed){
  const paths=pack([candidate(host,4321)])
  assert.equal(paths[0],host.includes(':')?'['+host+']:4321':host+':4321')
}
for(const host of ['100.63.255.255','100.128.0.1','100.064.0.1','::','::1','fe80::1','ff02::1','::ffff:7f00:1','2001::1::2','2001:db8::1%en0','fd00:1']){
  assert.throws(()=>pack([candidate(host,1234)]),/NO_LAN/)
}
const mixed=pack([...mdns,...allowed.map(host=>candidate(host,4567,999))])
for(const path of ['100.64.0.1:4567','[fd7a:115c:a1e0::42]:4567','[2001:db8::42]:4567'])assert.ok(mixed.includes(path))
console.log('PASS shared IPv4, ULA, global IPv6, mixed budget and excluded ranges')
const mapped=(ip,port)=>candidate(ip,port).replace('typ host','typ srflx raddr 0.0.0.0 rport 0')
const stunPaths=pack([...mdns,wifi,mapped('203.0.113.9',4567),mapped('2001:db8::5',4568)])
assert.ok(stunPaths.includes('s@203.0.113.9:4567')&&stunPaths.includes('s@[2001:db8::5]:4568'))
const offer='web~'+Pair.pack([...fields,mapped('203.0.113.9',4567)].join('\r\n'),true)
assert.match(Pair.unpack(offer,'offer').description.sdp,/203\.0\.113\.9 4567 typ srflx/)
for(const host of ['127.0.0.1','169.254.169.254','224.1.1.1','::1','bad.local','10.0.0.1'])
  assert.throws(()=>Pair.unpack(offer.replace('203.0.113.9',host),'offer'))
console.log('PASS STUN address round trip, budget and excluded targets')
const sharedPaths=pack([...mdns,mapped('203.0.113.9',4000),mapped('100.64.1.2',4001)])
assert.ok(sharedPaths.includes('s@100.64.1.2:4001')&&sharedPaths.includes('s@203.0.113.9:4000'))
assert.throws(()=>pack([mapped('100.100.100.100',3478)]),/NO_LAN/)
