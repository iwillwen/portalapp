// Restore pinned binaries on a clean checkout without adding them to Git.
const fs=require('node:fs')
const crypto=require('node:crypto')
const {sha256}=require('../services/signaling/release.json')
async function restore(){
  fs.mkdirSync('dist',{recursive:true})
  for(const name of Object.keys(sha256)){
    if(fs.existsSync('dist/'+name))continue
    const r=await fetch('https://portalapp.pages.dev/'+name,{redirect:'error'})
    if(!r.ok) throw Error(name+' HTTP '+r.status)
    const file=Buffer.from(await r.arrayBuffer())
    if(crypto.createHash('sha256').update(file).digest('hex')!==sha256[name]) throw Error('Checksum mismatch for '+name)
    fs.writeFileSync('dist/'+name,file,{flag:'wx'})
  }
}
restore().catch(e=>{console.error(e.message);process.exitCode=1})
