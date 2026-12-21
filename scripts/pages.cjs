const fs = require('node:fs')
const dir = 'build/cloudflare-pages/'
fs.rmSync(dir, {recursive:true, force:true})
fs.mkdirSync(dir+'_worker.js', {recursive:true})
const web = 'build/web/'
const assets = fs.readdirSync(web).filter(name=>name!=='index.html')
for(const name of assets) fs.copyFileSync(web+name,dir+name)
const home = fs.readFileSync(web+'index.html','utf8')
const entry = home.replaceAll('="./','="../')
const catalog = require('../ui/locales.json')
const release = require('../deploy/cloudflare/release.json')
const checksums = []
for(const platform of ['mac','win']){
  const name=release[platform]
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
  let page=fs.readFileSync('ui/wechat.html','utf8').replace('lang="zh-CN"','lang="'+code+'"')
  if(code!=='zh-CN') for(const key of Object.keys(catalog).sort((a,b)=>b.length-a.length)){
    if(page.includes(key))page=page.replaceAll(key,catalog[key][i===0?0:i-1])
  }
  return page
})
const templates={assets,home,entry,guides}
fs.writeFileSync(dir+'_worker.js/templates.mjs', Object.entries(templates)
  .map(([k,v])=>'export const '+k+' = '+JSON.stringify(v)).join('\n'))
fs.copyFileSync('deploy/cloudflare/worker.mjs',dir+'_worker.js/index.js')
