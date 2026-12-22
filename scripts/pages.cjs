const fs = require('node:fs')
const dir = 'build/cloudflare-pages/'
fs.rmSync(dir, {recursive:true, force:true})
fs.mkdirSync(dir+'_worker.js', {recursive:true})
const web = 'build/web/'
const assets = fs.readdirSync(web).filter(name=>name!=='index.html')
for(const name of assets) fs.copyFileSync(web+name,dir+name)
const home = fs.readFileSync(web+'index.html','utf8')
const entry = home.replaceAll('="./','="../')
const catalog = require('../apps/web/src/i18n/locales.json')
const release = require('../services/signaling/release.json')
const version = release.mac.split('-')[1]
if (!/^\d+\.\d+\.\d+$/.test(version) || version !== release.win.split('-')[1])
  throw Error('Desktop release versions must match')
assets.push('desktop-version.txt')
fs.writeFileSync(dir+'desktop-version.txt',version+'\n')
const checksums = []
for(const name of Object.keys(release.sha256)){
  const file=fs.readFileSync('dist/'+name)
  const hash=require('node:crypto').createHash('sha256').update(file).digest('hex')
  if(hash!==release.sha256[name]) throw Error('Unexpected release checksum for '+name)
  checksums.push(hash+'  '+name)
  assets.push(name)
  fs.writeFileSync(dir+name,file)
}
assets.push('SHA256SUMS.txt')
fs.writeFileSync(dir+'SHA256SUMS.txt',checksums.join('\n')+'\n')
const guides=['en','zh-CN','zh-TW','ja','ko','de','fr','ru'].map((code,i)=>{
  let page=fs.readFileSync('apps/web/templates/wechat.html','utf8').replace('lang="zh-CN"','lang="'+code+'"')
  if(code!=='zh-CN') for(const key of Object.keys(catalog).sort((a,b)=>b.length-a.length)){
    if(page.includes(key))page=page.replaceAll(key,catalog[key][i===0?0:i-1])
  }
  return page
})
// Keep the optional client out of desktop bundles and offline shell caches.
const tsRoot = require('node:path').dirname(require.resolve('@tailscale/connect'))
const tsAssets = {
  'tsconnect.js': fs.readFileSync('apps/web/templates/tsconnect.js'),
  'tsconnect-sdk.js': fs.readFileSync(tsRoot+'/pkg.js'),
  'tsconnect.bin': require('node:zlib').gzipSync(fs.readFileSync(tsRoot+'/main.wasm')),
}
for(const [name,body] of Object.entries(tsAssets)){
  assets.push(name)
  fs.writeFileSync(dir+name,body)
}
fs.appendFileSync(dir+'licenses.txt', '\n@tailscale/connect\n'+fs.readFileSync('apps/web/templates/tsconnect-license.txt','utf8'))
const templates={assets,home,entry,guides}
fs.writeFileSync(dir+'_worker.js/templates.mjs', Object.entries(templates)
  .map(([k,v])=>'export const '+k+' = '+JSON.stringify(v)).join('\n'))
fs.copyFileSync('services/signaling/worker.mjs',dir+'_worker.js/index.js')
