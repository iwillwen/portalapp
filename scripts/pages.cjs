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
// Older clients share one update feed. Announce only versions available on both platforms.
const versions = [release.mac, release.win].map(name => name.split('-')[1])
if (!versions.every(v => /^\d+\.\d+\.\d+$/.test(v))) throw Error('Invalid desktop version')
const version = versions.sort((a,b) => a.localeCompare(b,'en',{numeric:true}))[0]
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
assets.push('extension.css')
fs.copyFileSync('apps/web/templates/extension.css',dir+'extension.css')
const extensionPages = Object.fromEntries(['help','privacy'].map(name => [
  '/extension/'+name, fs.readFileSync('apps/web/templates/extension-'+name+'.html','utf8')
]))
const templates={assets,home,entry,guides,extensionPages}
fs.writeFileSync(dir+'_worker.js/templates.mjs', Object.entries(templates)
  .map(([k,v])=>'export const '+k+' = '+JSON.stringify(v)).join('\n'))
fs.copyFileSync('services/signaling/worker.mjs',dir+'_worker.js/index.js')
