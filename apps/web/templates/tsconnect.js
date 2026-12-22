// Loaded only after a click. Keep the WASM client and its ephemeral keys in
// this frame. Only share the login URL and the minimum peer data with Portal.
const send = data => parent.postMessage(data, location.origin)
async function start() {
  const {createIPN} = await import('./tsconnect-sdk.js')
  const compressed = await fetch('./tsconnect.bin')
  if (!compressed.ok) throw Error()
  const body = compressed.body.pipeThrough(new DecompressionStream('gzip'))
  const url = URL.createObjectURL(new Blob([await new Response(body).arrayBuffer()], {type:'application/wasm'}))
  const fail = () => send({type:'failed'})
  const ipn = await createIPN({hostname:'portal-browser',wasmURL:url,panicHandler:fail})
  URL.revokeObjectURL(url)
  let started = false
  addEventListener('message', event => {
    if (event.origin === location.origin && event.source === parent && event.data === 'logout') ipn.logout()
  })
  ipn.run({
    notifyState(state) {
      if (state === 'NeedsLogin' && !started) {
        started = true
        setTimeout(() => ipn.login(), 0)
      } else if (state === 'Running') send({type:'running'})
      else if (state === 'NeedsMachineAuth') send({type:'approval'})
    },
    notifyNetMap(raw) {
      const map = JSON.parse(raw)
      if (map.lockedOut) return send({type:'approval'})
      send({type:'peers', peers:map.peers.filter(p=>p.online !== false).map(p=>({
        name:p.name, address:p.addresses.find(x=>x.startsWith('100.'))
      }))})
    },
    notifyBrowseToURL(url) { if(url) send({type:'auth',url}) },
    notifyPanicRecover:fail
  })
}
if (parent !== window) start().catch(()=>send({type:'failed'}))
